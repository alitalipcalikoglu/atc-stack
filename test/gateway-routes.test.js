import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Doctor } from '../src/doctor.js';
import { EnvFile } from '../src/env-file.js';
import { SetupContext } from '../src/setup-context.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-routes-'));
after(() => rmSync(base, { recursive: true, force: true }));
const password = 'a-long-enough-password-for-the-test';
const SIGN_UP = '/api/auth/v1/users';
const env = (/** @type {string} */ root, /** @type {string} */ id) => EnvFile.load(join(root, id, '.env'));
const routesPath = (/** @type {string} */ root) => join(root, 'atc-gateway', 'routes.json');
const routes = (/** @type {string} */ root) => /** @type {any[]} */ (JSON.parse(readFileSync(routesPath(root), 'utf8')).routes);
const route = (/** @type {string} */ root, /** @type {string} */ id) => routes(root).find((r) => r.id === id);
const gatewayMediaKey = (/** @type {string} */ root) => /** @type {any} */ (SetupContext.keyEntries(env(root, 'atc-media').get('MEDIA_API_KEYS')).find((k) => k.holder === 'atc-gateway'));
/** @returns {string[]} */
const backups = (/** @type {string} */ root) => { try { return readdirSync(join(root, 'atc-gateway', 'data')).filter((f) => f.startsWith('routes-backup-')); } catch { return []; } };

/** Rewrite one `.env`. */
function edit(/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) {
  const e = env(root, id);
  change(e);
  writeFileSync(join(root, id, '.env'), e.toString());
}

/** Rewrite routes.json. */
function editRoutes(/** @type {string} */ root, /** @type {(routes: any[]) => any[]} */ change) {
  const doc = JSON.parse(readFileSync(routesPath(root), 'utf8'));
  writeFileSync(routesPath(root), JSON.stringify({ ...doc, routes: change(doc.routes) }, null, 2), { mode: 0o600 });
}

/** The auth route as releases before 1.46 wrote it. */
const oldAuth = (/** @type {any} */ r) => ({ id: 'auth-public', pathPrefix: '/api/auth/', stripPrefix: '/api/auth', upstreams: r.upstreams, methods: ['POST', 'OPTIONS'], injectApiKey: 'AUTH_API_KEY', cors: ['*'], rateLimit: 60, bodyLimit: 16384, policy: r.policy });
const toOld = (/** @type {any[]} */ list) => list.filter((r) => r.id !== 'auth-signup').map((r) => (r.id === 'auth-public' ? oldAuth(r) : r));

/** A set-up install with the routes, media key and quota of an older release. */
async function oldInstall({ local = true } = {}) {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password, ...(local ? {} : { host: '10.9.8.7', local: false }) });
  editRoutes(ws.root, toOld);
  edit(ws.root, 'atc-media', (e) => {
    const keys = SetupContext.keyEntries(e.get('MEDIA_API_KEYS')).map((k) => (k.holder === 'atc-gateway' ? { ...k, role: '', scopes: '' } : k));
    e.set('MEDIA_API_KEYS', keys.map(SetupContext.formatKey).join(',')).set('KEY_QUOTA_BYTES', '');
  });
  /** @type {string[]} */ const lines = [];
  ws.stack.log = (l) => { lines.push(l); };
  return { ...ws, lines };
}

const doctor = async (/** @type {string} */ root) => {
  const { checks } = await new Doctor({ root, stackDir: join(import.meta.dirname, '..'), exec: async () => ({ code: 0, out: '' }), probePort: async () => false, fetch: /** @type {any} */ (async () => new Response(null, { status: 200 })) }).run();
  return /** @type {{ status: string, detail: string }} */ (checks.find((c) => c.name === 'gateway routes'));
};

test('setup: only sign-up and /v1/auth/ are public on atc-auth, and only the gateway\'s media key acts for end users, with a quota', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  const signIn = route(ws.root, 'auth-public');
  const signUp = route(ws.root, 'auth-signup');
  assert.deepEqual([signIn.pathPrefix, signIn.exact], ['/api/auth/v1/auth/', undefined]);
  assert.deepEqual([signUp.pathPrefix, signUp.exact], [SIGN_UP, true]);
  for (const r of [signIn, signUp]) assert.deepEqual([r.stripPrefix, r.methods, r.injectApiKey, r.rateLimit, r.bodyLimit, r.policy.name], ['/api/auth', ['POST', 'OPTIONS'], 'AUTH_API_KEY', 60, 16384, 'auth-public']);
  assert.deepEqual([gatewayMediaKey(ws.root).role, gatewayMediaKey(ws.root).scopes], ['readwrite', 'enduser']);
  assert.equal(env(ws.root, 'atc-media').get('KEY_QUOTA_BYTES'), 'atc-gateway:209715200');
  const flagged = SetupContext.keyEntries(env(ws.root, 'atc-media').get('MEDIA_API_KEYS')).filter((k) => k.scopes.includes('enduser')).map((k) => k.holder);
  assert.deepEqual(flagged, ['atc-gateway']);
  assert.deepEqual(backups(ws.root), [], 'nothing was rewritten');
  assert.equal((await doctor(ws.root)).status, 'ok');
});

for (const [name, run, local] of /** @type {[string, (s: import('../src/stack.js').Stack) => Promise<unknown>, boolean][]} */ ([
  ['up', (s) => s.up({ readyTimeoutMs: 0 }), true],
  ['up on a --public install', (s) => s.up({ readyTimeoutMs: 0 }), false],
  ['setup --public', (s) => s.setup({ host: '10.9.8.7', local: false }), false],
  ['setup', (s) => s.setup(), true],
])) {
  test(`${name}: the old default auth route is replaced, the media key gains role, flag and quota and keeps its secret, routes.json is backed up once`, async () => {
    const ws = await oldInstall({ local });
    const before = readFileSync(routesPath(ws.root), 'utf8');
    const secret = gatewayMediaKey(ws.root).secret;
    await run(ws.stack);
    assert.deepEqual([route(ws.root, 'auth-public').pathPrefix, route(ws.root, 'auth-signup').pathPrefix, route(ws.root, 'auth-signup').exact], ['/api/auth/v1/auth/', SIGN_UP, true]);
    assert.equal(routes(ws.root).filter((r) => r.pathPrefix === '/api/auth/').length, 0);
    assert.deepEqual(gatewayMediaKey(ws.root), { holder: 'atc-gateway', secret, role: 'readwrite', scopes: 'enduser', expires: null });
    assert.equal(env(ws.root, 'atc-gateway').get('MEDIA_API_KEY'), secret);
    assert.equal(env(ws.root, 'atc-media').get('KEY_QUOTA_BYTES'), 'atc-gateway:209715200');
    const kept = backups(ws.root);
    assert.equal(kept.length, 1);
    const path = join(ws.root, 'atc-gateway', 'data', kept[0]);
    assert.equal(readFileSync(path, 'utf8'), before);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(routesPath(ws.root)).mode & 0o777, 0o600);
    await run(ws.stack);
    assert.equal(backups(ws.root).length, 1, 'an unchanged routes.json is not backed up again');
  });
}

for (const [name, run] of /** @type {[string, (s: import('../src/stack.js').Stack) => Promise<unknown>][]} */ ([
  ['up', (s) => s.up({ readyTimeoutMs: 0 })],
  ['setup --public', (s) => s.setup({ host: '10.9.8.7', local: false })],
])) {
  test(`${name}: a customised auth route that still opens user management is left alone, named, and fails doctor`, async () => {
    const ws = await oldInstall({ local: false });
    editRoutes(ws.root, (list) => list.map((r) => (r.id === 'auth-public' ? { ...r, rateLimit: 30 } : r)));
    await run(ws.stack);
    assert.equal(route(ws.root, 'auth-public').pathPrefix, '/api/auth/');
    assert.equal(route(ws.root, 'auth-public').rateLimit, 30);
    assert.equal(route(ws.root, 'auth-signup'), undefined, 'no second route next to the operator\'s own');
    assert.ok(ws.lines.some((l) => /WARNING.*"auth-public".*anonymous/.test(l)), ws.lines.join('\n'));
    const check = await doctor(ws.root);
    assert.equal(check.status, 'fail');
    assert.match(check.detail, /"auth-public"/);
  });
}

test('setup --public: a route an operator already narrowed stays, without warning and without a sign-up route added back', async () => {
  const ws = await oldInstall({ local: false });
  editRoutes(ws.root, (list) => list.map((r) => (r.id === 'auth-public' ? { ...r, pathPrefix: '/api/auth/v1/auth/' } : r)));
  await ws.stack.setup({ host: '10.9.8.7', local: false });
  assert.equal(route(ws.root, 'auth-signup'), undefined);
  assert.equal(route(ws.root, 'auth-public').pathPrefix, '/api/auth/v1/auth/');
  assert.equal(ws.lines.some((l) => l.includes('WARNING')), false, ws.lines.join('\n'));
  assert.equal((await doctor(ws.root)).status, 'ok');
});

test('doctor fails on any anonymous route that sends the auth key past sign-up and /v1/auth/', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  const [signIn, signUp] = [route(ws.root, 'auth-public'), route(ws.root, 'auth-signup')];
  const original = readFileSync(routesPath(ws.root), 'utf8');
  const broad = [
    { ...signUp, id: 'x', exact: undefined }, // the prefix form reaches /v1/users/:id
    { ...signUp, id: 'x', methods: ['GET', 'POST'] }, // GET lists users
    { ...signUp, id: 'x', methods: undefined },
    { ...signIn, id: 'x', pathPrefix: '/api/auth/v1/' },
    { ...signIn, id: 'x', pathPrefix: '/', stripPrefix: undefined },
    { ...signIn, id: 'x', pathPrefix: '/admin/', stripPrefix: '/admin' },
  ];
  for (const extra of broad) {
    writeFileSync(routesPath(ws.root), original);
    editRoutes(ws.root, (list) => [...list, JSON.parse(JSON.stringify(extra))]);
    assert.equal((await doctor(ws.root)).status, 'fail', JSON.stringify(extra));
  }
});

test('a route with auth "user" that injects the key of a service without end users is named by setup, up and doctor', async () => {
  const ws = await oldInstall({ local: false });
  editRoutes(ws.root, (list) => [...list, { id: 'shop', pathPrefix: '/api/flags/', upstreams: ['http://10.9.8.7:3007'], auth: 'user', injectApiKey: 'FLAGS_API_KEY' }]);
  for (const run of [() => ws.stack.up({ readyTimeoutMs: 0 }), () => ws.stack.setup({ host: '10.9.8.7', local: false })]) {
    ws.lines.length = 0;
    await run();
    assert.ok(ws.lines.some((l) => /WARNING.*"shop".*end user/.test(l)), ws.lines.join('\n'));
    assert.equal(ws.lines.some((l) => /WARNING.*"media-user"/.test(l)), false);
  }
  const check = await doctor(ws.root);
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /"shop"/);
});

test('setup keeps the operator\'s media quotas', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  const quota = () => env(ws.root, 'atc-media').get('KEY_QUOTA_BYTES');
  edit(ws.root, 'atc-media', (e) => e.set('KEY_QUOTA_BYTES', 'atc-gateway:5000,atc-export:7000'));
  await ws.stack.setup();
  assert.equal(quota(), 'atc-gateway:5000,atc-export:7000');
  edit(ws.root, 'atc-media', (e) => e.set('KEY_QUOTA_BYTES', 'atc-export:7000'));
  await ws.stack.setup();
  assert.equal(quota(), 'atc-export:7000,atc-gateway:209715200');
  edit(ws.root, 'atc-media', (e) => e.set('KEY_QUOTA_BYTES', '').set('DEFAULT_QUOTA_BYTES', '1000'));
  await ws.stack.setup();
  assert.equal(quota(), '', 'the operator\'s default already limits each end user');
});
