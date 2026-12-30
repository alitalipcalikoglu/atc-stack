import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ServiceRegistry } from '../../atc-console/src/services/registry.js';
import { Compose } from '../src/compose.js';
import { Doctor } from '../src/doctor.js';
import { EnvFile } from '../src/env-file.js';
import { SERVICES } from '../src/manifest.js';
import { ProxyHopsError } from '../src/proxy-hops.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-hops-'));
after(() => rmSync(base, { recursive: true, force: true }));
const password = 'a-long-enough-password-for-the-test';
/** The services the generated gateway routes send requests to. */
const BEHIND = ['atc-auth', 'atc-media', 'atc-content', 'atc-status', 'atc-payments'];
const OTHERS = SERVICES.map((s) => s.id).filter((id) => id !== 'atc-gateway' && !BEHIND.includes(id));
const env = (/** @type {string} */ root, /** @type {string} */ id) => EnvFile.load(join(root, id, '.env'));
const hops = (/** @type {string} */ root, /** @type {string[]} */ ids) => ids.map((id) => env(root, id).get('TRUST_PROXY_HOPS'));
const texts = (/** @type {string} */ root) => SERVICES.map((s) => readFileSync(join(root, s.id, '.env'), 'utf8'));

/** Rewrite one `.env`. */
function edit(/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) {
  const e = env(root, id);
  change(e);
  writeFileSync(join(root, id, '.env'), e.toString());
}

/** A set-up install as an older release left it: the boolean instead of the hop count. */
async function oldInstall(/** @type {Record<string, string>} */ values = {}) {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.delete('TRUST_PROXY_HOPS'); e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); e.set('TRUST_PROXY', values[s.id] ?? 'false'); });
  return ws;
}

test('setup: services behind the gateway take its hops plus one, everyone else stays 0 or the operator\'s number', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  assert.deepEqual(hops(ws.root, ['atc-gateway', ...BEHIND]), ['0', '1', '1', '1', '1', '1']);
  assert.deepEqual(hops(ws.root, OTHERS), OTHERS.map(() => '0'), 'the console and the other services are not behind the gateway');

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY_HOPS', '2'));
  edit(ws.root, 'atc-console', (e) => e.set('TRUST_PROXY_HOPS', '1'));
  await ws.stack.setup();
  assert.deepEqual(hops(ws.root, ['atc-gateway', ...BEHIND, 'atc-console']), ['2', '3', '3', '3', '3', '3', '1']);

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY_HOPS', '10'));
  await assert.rejects(ws.stack.setup(), ProxyHopsError);
});

test('setup: TRUST_PROXY=false is removed and the gateway routes still get their hop', async () => {
  const ws = await oldInstall();
  await ws.stack.setup();
  for (const s of SERVICES) assert.equal(env(ws.root, s.id).effective('TRUST_PROXY'), undefined, s.id);
  assert.deepEqual(hops(ws.root, ['atc-gateway', 'atc-auth', 'atc-console']), ['0', '1', '0']);
});

test('setup: TRUST_PROXY=true behind the gateway becomes the derived count', async () => {
  const ws = await oldInstall({ 'atc-auth': 'true', 'atc-media': '"true"' });
  await ws.stack.setup();
  assert.deepEqual(hops(ws.root, ['atc-auth', 'atc-media']), ['1', '1']);
  assert.equal(env(ws.root, 'atc-auth').effective('TRUST_PROXY'), undefined);
});

test('setup: TRUST_PROXY=true whose count cannot be derived stops with every such file named and writes nothing', async () => {
  const ws = await oldInstall({ 'atc-gateway': 'true', 'atc-console': 'true', 'atc-audit': 'true' });
  edit(ws.root, 'atc-audit', (e) => e.set('TRUST_PROXY_HOPS', '0'));
  const path = join(ws.root, 'atc-shortlink', '.env');
  writeFileSync(path, `${readFileSync(path, 'utf8').replace(/^TRUST_PROXY=.*\n/m, '')}export TRUST_PROXY=true\n`);
  const before = texts(ws.root);
  await assert.rejects(ws.stack.setup(), (/** @type {Error} */ err) => {
    assert.ok(err instanceof ProxyHopsError);
    for (const id of ['atc-gateway', 'atc-console', 'atc-audit', 'atc-shortlink']) assert.match(err.message, new RegExp(`${id}/\\.env`));
    return true;
  });
  assert.deepEqual(texts(ws.root), before);

  for (const [id, n] of [['atc-gateway', '1'], ['atc-console', '2'], ['atc-audit', '1'], ['atc-shortlink', '1']]) edit(ws.root, id, (e) => e.set('TRUST_PROXY_HOPS', n));
  await ws.stack.setup();
  assert.deepEqual(hops(ws.root, ['atc-gateway', 'atc-auth', 'atc-console', 'atc-audit', 'atc-shortlink']), ['1', '2', '2', '1', '1']);
  for (const id of ['atc-gateway', 'atc-console', 'atc-audit', 'atc-shortlink']) assert.equal(env(ws.root, id).effective('TRUST_PROXY'), undefined, id);
});

test('up: removes TRUST_PROXY from an existing install and changes nothing else', async () => {
  const ws = await oldInstall({ 'atc-auth': 'true' });
  // Every key the examples list is present, so only the old variable makes up write.
  for (const s of SERVICES) edit(ws.root, s.id, (e) => e.set('TRUST_PROXY_HOPS', BEHIND.includes(s.id) ? '1' : '0'));
  assert.deepEqual([...ws.stack.missingEnvKeys()], []);
  const before = texts(ws.root);
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), before.map((t) => t.replace(/^TRUST_PROXY=.*\n/m, '')));
});

test('up: a count that cannot be derived stops before PM2 starts anything', async () => {
  const ws = await oldInstall({ 'atc-gateway': 'true' });
  const before = texts(ws.root);
  ws.calls.length = 0;
  await assert.rejects(ws.stack.up({ readyTimeoutMs: 0 }), /atc-gateway\/\.env set TRUST_PROXY_HOPS/);
  assert.deepEqual(texts(ws.root), before);
  assert.ok(!ws.calls.some((a) => a[1] === 'startOrRestart' || a[1] === 'delete'));
});

test('up: an existing install gets the actor signing secrets, services.json and the console\'s auth role', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  const signed = ['atc-content', 'atc-export', 'atc-render'];
  const variable = (/** @type {string} */ id) => `${id.slice(4).toUpperCase()}_ACTOR_SIGNING_KEY`;
  // As the previous release left it: the variables exist (copied from the examples) but hold nothing.
  for (const id of signed) edit(ws.root, id, (e) => e.set('ACTOR_SIGNING_KEY', ''));
  edit(ws.root, 'atc-console', (e) => { for (const id of signed) e.set(variable(id), ''); });
  edit(ws.root, 'atc-auth', (e) => e.set('AUTH_API_KEYS', String(e.get('AUTH_API_KEYS')).replace(/(atc-console:[0-9a-f]{64}):admin/, '$1')));
  const servicesPath = join(ws.root, 'atc-console', 'services.json');
  const doc = JSON.parse(readFileSync(servicesPath, 'utf8'));
  for (const s of doc.services) if (signed.includes(s.id)) delete s.actorSigningKeyEnv;
  doc.services[0].label = 'Mine';
  writeFileSync(servicesPath, JSON.stringify(doc));
  edit(ws.root, 'atc-auth', (e) => e.set('AUTH_API_KEYS', String(e.get('AUTH_API_KEYS')).replace(/(atc-gateway:[0-9a-f]{64}):readwrite:proxy/, '$1')));
  assert.deepEqual([...ws.stack.missingEnvKeys()], []);

  await ws.stack.up({ readyTimeoutMs: 0 });
  const consoleEnv = env(ws.root, 'atc-console').toObject();
  const written = JSON.parse(readFileSync(servicesPath, 'utf8'));
  for (const id of signed) {
    assert.match(env(ws.root, id).get('ACTOR_SIGNING_KEY') ?? '', /^[0-9a-f]{64}$/, id);
    assert.equal(consoleEnv[variable(id)], env(ws.root, id).get('ACTOR_SIGNING_KEY'), id);
  }
  assert.equal(written.services[0].label, 'Mine', 'the rest of services.json stays');
  assert.equal(ServiceRegistry.parse(written, consoleEnv).byId.get('atc-render')?.actorSigningKey, consoleEnv.RENDER_ACTOR_SIGNING_KEY);
  assert.match(env(ws.root, 'atc-auth').get('AUTH_API_KEYS') ?? '', /atc-console:[0-9a-f]{64}:admin/);
  assert.match(env(ws.root, 'atc-auth').get('AUTH_API_KEYS') ?? '', /atc-gateway:[0-9a-f]{64}:readwrite:proxy/, 'the gateway may name the client');

  const after_ = texts(ws.root);
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), after_, 'a second up has nothing to write');
});

/** Where a --public install keeps its services, and what an operator made of routes.json. */
async function publicInstall(/** @type {(routes: any[]) => any[]} */ customise = (r) => r) {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ host: '10.9.8.7', local: false, adminPassword: password });
  const path = join(ws.root, 'atc-gateway', 'routes.json');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...doc, routes: customise(doc.routes) }));
  return ws;
}

test('setup --public: a service reachable without the gateway gets 0, is named, and an operator\'s own value stays', async () => {
  const ws = WorkspaceFixture.create(base);
  /** @type {string[]} */ const lines = [];
  ws.stack.log = (l) => lines.push(l);
  await ws.stack.setup({ host: '10.9.8.7', local: false, adminPassword: password });
  assert.deepEqual(hops(ws.root, BEHIND), BEHIND.map(() => '0'));
  for (const id of ['atc-media', 'atc-content', 'atc-status', 'atc-payments']) assert.ok(lines.some((l) => l.startsWith(`${id}: reachable without atc-gateway`)), id);
  assert.ok(!lines.some((l) => l.startsWith('atc-auth:')), 'auth is told the address by the gateway');
  assert.match(env(ws.root, 'atc-auth').get('AUTH_API_KEYS') ?? '', /atc-gateway:[0-9a-f]{64}:readwrite:proxy/);
  assert.equal(ws.stack.proxyNotices().length, 4);

  // The operator closes media's port and writes the count; accepts content's 0 by dropping the stack's line.
  edit(ws.root, 'atc-media', (e) => e.set('TRUST_PROXY_HOPS', '1'));
  edit(ws.root, 'atc-content', (e) => { e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); });
  await ws.stack.setup({ host: '10.9.8.7', local: false });
  assert.deepEqual(hops(ws.root, ['atc-media', 'atc-content', 'atc-status']), ['1', '0', '0']);
  assert.deepEqual(ws.stack.proxyNotices().map((l) => l.split(':')[0]), ['atc-status', 'atc-payments']);
});

test('setup: an explicit 0 behind the gateway is never overwritten', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  edit(ws.root, 'atc-content', (e) => { e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); e.set('TRUST_PROXY_HOPS', '0'); });
  await ws.stack.setup();
  assert.equal(env(ws.root, 'atc-content').get('TRUST_PROXY_HOPS'), '0');
});

test('doctor names the services that take the gateway\'s address for the client\'s', async () => {
  const ws = await publicInstall();
  const { checks } = await new Doctor({ root: ws.root, stackDir: join(import.meta.dirname, '..'), exec: async () => ({ code: 0, out: '' }), probePort: async () => false, fetch: /** @type {any} */ (async () => new Response(null, { status: 200 })) }).run();
  const check = checks.find((c) => c.name === 'client addresses');
  assert.equal(check?.status, 'warn');
  assert.match(check?.detail ?? '', /atc-payments: reachable without atc-gateway/);
});

test('up on a --public install follows the routes.json on disk, not the generated one', async () => {
  // The operator serves no status page through the gateway and sends payments webhooks elsewhere.
  const ws = await publicInstall((routes) => routes.filter((r) => !['status-page', 'payments-webhooks'].includes(r.id)));
  for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); e.delete('TRUST_PROXY_HOPS'); });
  // media and content bind loopback behind the gateway; the others stay where setup put them.
  for (const id of ['atc-media', 'atc-status']) edit(ws.root, id, (e) => e.set('HOST', '127.0.0.1'));
  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY_HOPS', '0'));
  const routes = join(ws.root, 'atc-gateway', 'routes.json');
  writeFileSync(routes, readFileSync(routes, 'utf8').replaceAll('10.9.8.7:3003', '127.0.0.1:3003'));
  edit(ws.root, 'atc-media', (e) => e.set('TRUST_PROXY', 'true'));
  const written = readFileSync(routes, 'utf8');
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.equal(env(ws.root, 'atc-media').get('TRUST_PROXY_HOPS'), '1', 'loopback and routed');
  assert.equal(env(ws.root, 'atc-content').get('TRUST_PROXY_HOPS'), '0', 'routed, reachable directly');
  assert.notEqual(env(ws.root, 'atc-status').get('TRUST_PROXY_HOPS'), '1', 'no route reaches it');
  assert.equal(readFileSync(routes, 'utf8'), written);

  edit(ws.root, 'atc-status', (e) => e.set('TRUST_PROXY', 'true'));
  const before = texts(ws.root);
  await assert.rejects(ws.stack.up({ readyTimeoutMs: 0 }), /atc-status\/\.env set TRUST_PROXY_HOPS/);
  assert.deepEqual(texts(ws.root), before);
});

test('up derives the stack\'s own counts again when HOST, routes.json or the gateway\'s count changed', async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password });
  assert.deepEqual([...ws.stack.missingEnvKeys()], []);
  const count = (/** @type {string} */ id) => env(ws.root, id).get('TRUST_PROXY_HOPS');

  edit(ws.root, 'atc-media', (e) => e.set('HOST', '0.0.0.0'));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(['atc-media', 'atc-auth'].map(count), ['0', '1'], 'media became reachable directly');

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY_HOPS', '2'));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(['atc-auth', 'atc-content'].map(count), ['3', '3']);

  const path = join(ws.root, 'atc-gateway', 'routes.json');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...doc, routes: doc.routes.filter((/** @type {any} */ r) => r.id !== 'status-page') }));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.equal(count('atc-status'), '0', 'no route reaches it any more');

  const before = texts(ws.root);
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), before, 'nothing left to derive');
});

test('doctor warns for any reachable service that trusts a proxy header, the operator\'s values included', async () => {
  const ws = await publicInstall();
  edit(ws.root, 'atc-auth', (e) => e.set('TRUST_PROXY_HOPS', '2'));
  edit(ws.root, 'atc-audit', (e) => e.set('TRUST_PROXY_HOPS', '1'));
  const before = texts(ws.root);
  const { checks } = await new Doctor({ root: ws.root, stackDir: join(import.meta.dirname, '..'), exec: async () => ({ code: 0, out: '' }), probePort: async () => false, fetch: /** @type {any} */ (async () => new Response(null, { status: 200 })) }).run();
  const check = checks.find((c) => c.name === 'client addresses');
  assert.equal(check?.status, 'warn');
  for (const id of ['atc-auth', 'atc-audit']) assert.match(check?.detail ?? '', new RegExp(`${id}: reachable over the network and TRUST_PROXY_HOPS=`), id);
  assert.deepEqual(texts(ws.root), before);
});

test('compose: the env files carry hop counts, never TRUST_PROXY, and an unknown count stops the generation', async () => {
  const ws = await oldInstall({ 'atc-auth': 'true' });
  for (const s of SERVICES) {
    writeFileSync(join(ws.root, s.id, 'Dockerfile'), 'FROM scratch\n');
    writeFileSync(join(ws.root, s.id, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}', kill_timeout: 20000 }] };\n`);
  }
  const compose = new Compose({ root: ws.root, stackDir: ws.stackDir });
  const { notices } = compose.generate();
  assert.deepEqual(notices.map((l) => l.split(':')[0]), ['atc-media']);
  const made = (/** @type {string} */ id) => EnvFile.load(join(ws.stackDir, 'compose', 'env', `${id}.env`));
  for (const s of SERVICES) assert.equal(made(s.id).get('TRUST_PROXY'), undefined, s.id);
  assert.deepEqual(['atc-auth', 'atc-content', 'atc-media', 'atc-console'].map((id) => made(id).get('TRUST_PROXY_HOPS')), ['1', '1', '0', '0'], 'media publishes a port');
  assert.equal(env(ws.root, 'atc-auth').effective('TRUST_PROXY'), 'true', 'compose leaves the local files alone');

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY', 'true'));
  assert.throws(() => compose.generate(), ProxyHopsError);
});
