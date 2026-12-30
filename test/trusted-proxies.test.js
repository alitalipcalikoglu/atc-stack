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
import { TrustedProxies, TrustedProxiesError } from '../src/trusted-proxies.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-proxies-'));
after(() => rmSync(base, { recursive: true, force: true }));
const password = 'a-long-enough-password-for-the-test';
/** The services the generated gateway routes send requests to. */
const BEHIND = ['atc-auth', 'atc-media', 'atc-content', 'atc-status', 'atc-payments'];
const OTHERS = SERVICES.map((s) => s.id).filter((id) => id !== 'atc-gateway' && !BEHIND.includes(id));
const env = (/** @type {string} */ root, /** @type {string} */ id) => EnvFile.load(join(root, id, '.env'));
const lists = (/** @type {string} */ root, /** @type {string[]} */ ids) => ids.map((id) => env(root, id).effective('TRUSTED_PROXIES'));
const texts = (/** @type {string} */ root) => SERVICES.map((s) => readFileSync(join(root, s.id, '.env'), 'utf8'));
const LOOPBACK = '127.0.0.1,::1';
const GATEWAY = BEHIND.map(() => LOOPBACK);

/** Rewrite one `.env`. */
function edit(/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) {
  const e = env(root, id);
  change(e);
  writeFileSync(join(root, id, '.env'), e.toString());
}

const mine = (/** @type {string} */ value) => (/** @type {EnvFile} */ e) => { e.lines = e.lines.filter((l) => !l.startsWith(TrustedProxies.MARK)); e.set('TRUSTED_PROXIES', value); };

/** A workspace after the first setup. */
async function install(/** @type {object} */ options = {}) {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: password, ...options });
  return ws;
}

/**
 * An install as an older release left it. `old` writes the old lines of one service; 1.46 marked its
 * own hop counts like the current release marks its lists.
 */
async function oldInstall(/** @type {(e: EnvFile, id: string) => void} */ old, /** @type {object} */ options = {}) {
  const ws = await install(options);
  for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.lines = e.lines.filter((l) => !l.startsWith(TrustedProxies.MARK)); e.delete('TRUSTED_PROXIES'); old(e, s.id); });
  return ws;
}
const flags = (/** @type {Record<string, string>} */ values) => (/** @type {EnvFile} */ e, /** @type {string} */ id) => { e.set('TRUST_PROXY', values[id] ?? 'false'); };
/** What setup of 1.46 wrote for a gateway behind `gateway` proxies; `own` are operator values. */
const hops = (/** @type {number} */ gateway, /** @type {Record<string, string>} */ own = {}) => (/** @type {EnvFile} */ e, /** @type {string} */ id) => {
  const value = own[id] ?? (id === 'atc-gateway' ? String(gateway) : BEHIND.includes(id) ? String(gateway + 1) : '0');
  if (id !== 'atc-gateway' && id !== 'atc-console' && !(id in own)) e.lines.push(`${TrustedProxies.MARK}TRUST_PROXY_HOPS=${value}`);
  e.set('TRUST_PROXY_HOPS', value);
};
const outdated = (/** @type {string} */ root) => SERVICES.filter((s) => TrustedProxies.outdated(env(root, s.id)) || /TRUST_PROXY/.test(readFileSync(join(root, s.id, '.env'), 'utf8'))).map((s) => s.id);

test('setup: services behind the gateway list the gateway, every other list is empty, the operator\'s lists stay', async () => {
  const ws = await install();
  assert.deepEqual(lists(ws.root, BEHIND), GATEWAY);
  assert.deepEqual(lists(ws.root, ['atc-gateway', ...OTHERS]), ['atc-gateway', ...OTHERS].map(() => ''));

  // A proxy in front of the gateway is the gateway's business: it passes on one address only.
  edit(ws.root, 'atc-gateway', (e) => e.set('TRUSTED_PROXIES', '203.0.113.7'));
  edit(ws.root, 'atc-console', mine(LOOPBACK));
  edit(ws.root, 'atc-content', mine(''));
  await ws.stack.setup();
  assert.deepEqual(lists(ws.root, ['atc-gateway', 'atc-auth', 'atc-console', 'atc-content']), ['203.0.113.7', LOOPBACK, LOOPBACK, '']);

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUSTED_PROXIES', 'proxy.internal'));
  const before = texts(ws.root);
  await assert.rejects(ws.stack.setup(), (err) => err instanceof TrustedProxiesError && /atc-gateway\/\.env.*proxy\.internal/.test(err.message));
  assert.deepEqual(texts(ws.root), before);
});

test('setup --public --host: the gateway connects from the address the services are reached on', async () => {
  const ws = await install({ host: '10.9.8.7', local: false });
  assert.deepEqual(lists(ws.root, BEHIND), BEHIND.map(() => '10.9.8.7'));
  assert.deepEqual(ws.stack.proxyNotices(), []);

  const named = await install({ host: 'stack.internal.test', local: false });
  assert.deepEqual(lists(named.root, BEHIND), BEHIND.map(() => ''), 'a name tells no address');
  assert.deepEqual(named.stack.proxyNotices().map((l) => l.split(':')[0]), BEHIND);
  edit(named.root, 'atc-auth', mine('10.9.8.7'));
  assert.ok(!named.stack.proxyNotices().some((l) => l.startsWith('atc-auth')));
});

for (const [name, old] of /** @type {const} */ ([
  ['TRUST_PROXY=false everywhere', flags({})],
  ['TRUST_PROXY=true behind the gateway', flags({ 'atc-auth': 'true', 'atc-media': '"true"' })],
  ['the hop counts 1.46 wrote', hops(0)],
  ['the hop counts an operator wrote for the same chain', hops(0, Object.fromEntries(BEHIND.map((id) => [id, '1'])))],
])) {
  for (const command of /** @type {const} */ (['setup', 'up'])) {
    test(`${command}: ${name}: the old variables leave every .env and the gateway is listed`, async () => {
      const ws = await oldInstall(old);
      await (command === 'setup' ? ws.stack.setup() : ws.stack.up({ readyTimeoutMs: 0 }));
      assert.deepEqual(outdated(ws.root), []);
      assert.deepEqual(lists(ws.root, BEHIND), GATEWAY);
      assert.deepEqual(lists(ws.root, ['atc-gateway', ...OTHERS]), ['atc-gateway', ...OTHERS].map(() => ''));
      const after_ = texts(ws.root);
      await ws.stack.up({ readyTimeoutMs: 0 });
      assert.deepEqual(texts(ws.root), after_, 'nothing left to write');
    });
  }
}

test('an operator\'s TRUST_PROXY_HOPS=0 behind the gateway stays "no proxy"', async () => {
  const ws = await oldInstall(hops(0, { 'atc-content': '0' }));
  await ws.stack.setup();
  await ws.stack.setup();
  assert.deepEqual(lists(ws.root, ['atc-content', 'atc-auth']), ['', LOOPBACK]);
});

for (const command of /** @type {const} */ (['setup', 'up'])) {
  test(`${command}: an old value whose proxies are unknown stops, names every file and changes nothing; the lists the operator then writes stay`, async () => {
    const ws = await oldInstall((e, id) => {
      if (id === 'atc-shortlink') e.lines.push('export TRUST_PROXY=true');
      else hops(1, { 'atc-console': '2', 'atc-media': '4', 'atc-audit': 'many' })(e, id);
    });
    // Copied from .env.example by hand: an empty list next to the old variable decides nothing.
    edit(ws.root, 'atc-console', (e) => e.set('TRUSTED_PROXIES', ''));
    const before = texts(ws.root);
    ws.calls.length = 0;
    const run = () => (command === 'setup' ? ws.stack.setup() : ws.stack.up({ readyTimeoutMs: 0 }));
    const unknown = ['atc-gateway', 'atc-console', 'atc-media', 'atc-audit', 'atc-shortlink'];
    await assert.rejects(run(), (/** @type {Error} */ err) => {
      assert.ok(err instanceof TrustedProxiesError);
      for (const id of unknown) assert.match(err.message, new RegExp(`${id}/\\.env`));
      assert.doesNotMatch(err.message, /atc-auth/, 'the count 1.46 derived needs no answer');
      return true;
    });
    assert.deepEqual(texts(ws.root), before);
    assert.ok(!ws.calls.some((a) => a[1] === 'startOrRestart' || a[1] === 'delete'));

    for (const id of unknown) edit(ws.root, id, (e) => e.set('TRUSTED_PROXIES', '203.0.113.7'));
    await run();
    assert.deepEqual(outdated(ws.root), []);
    assert.deepEqual(lists(ws.root, [...unknown, 'atc-auth']), [...unknown.map(() => '203.0.113.7'), LOOPBACK]);
  });
}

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

test('up on a --public install follows the routes.json on disk, not the generated one', async () => {
  const ws = await install({ host: '10.9.8.7', local: false });
  // The operator serves no status page through the gateway and reaches media over loopback.
  const path = join(ws.root, 'atc-gateway', 'routes.json');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...doc, routes: doc.routes.filter((/** @type {any} */ r) => r.id !== 'status-page') }).replaceAll('10.9.8.7:3003', '127.0.0.1:3003'));
  edit(ws.root, 'atc-media', (e) => e.set('HOST', '127.0.0.1'));
  const written = readFileSync(path, 'utf8');
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(lists(ws.root, ['atc-media', 'atc-content', 'atc-status']), [LOOPBACK, '10.9.8.7', '']);
  assert.equal(readFileSync(path, 'utf8'), written);
  const before = texts(ws.root);
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), before, 'nothing left to derive');
});

const doctor = async (/** @type {string} */ root) => {
  const { checks } = await new Doctor({ root, stackDir: join(import.meta.dirname, '..'), exec: async () => ({ code: 0, out: '' }), probePort: async () => false, fetch: /** @type {any} */ (async () => new Response(null, { status: 200 })) }).run();
  return checks.find((c) => c.name === 'client addresses');
};

test('doctor reports a list that holds a container bridge or a wide range, in the gateway\'s and the console\'s lists too', async () => {
  const ws = await install();
  assert.equal((await doctor(ws.root))?.status, 'ok');
  edit(ws.root, 'atc-gateway', (e) => e.set('TRUSTED_PROXIES', '10.0.0.0/8'));
  edit(ws.root, 'atc-console', mine('172.17.0.1'));
  edit(ws.root, 'atc-audit', mine('172.17.0.0/24'));
  const before = texts(ws.root);
  const check = await doctor(ws.root);
  assert.equal(check?.status, 'warn');
  assert.match(check?.detail ?? '', /atc-gateway: TRUSTED_PROXIES entry 10\.0\.0\.0\/8 is a wide range/);
  for (const id of ['atc-console', 'atc-audit']) assert.match(check?.detail ?? '', new RegExp(`${id}: TRUSTED_PROXIES entry 172\\.17\\.0\\.\\d(/24)? holds the container bridge`));
  assert.deepEqual(texts(ws.root), before);
  edit(ws.root, 'atc-audit', mine('nginx'));
  assert.equal((await doctor(ws.root))?.status, 'fail');
});

test('compose: the gateway has a fixed address outside the dynamic range, and the services behind it list exactly that one', async () => {
  const ws = await oldInstall(flags({ 'atc-auth': 'true' }));
  for (const s of SERVICES) {
    writeFileSync(join(ws.root, s.id, 'Dockerfile'), 'FROM scratch\n');
    writeFileSync(join(ws.root, s.id, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}', kill_timeout: 20000 }] };\n`);
  }
  const compose = new Compose({ root: ws.root, stackDir: ws.stackDir });
  compose.generate();
  const made = (/** @type {string} */ id) => EnvFile.load(join(ws.stackDir, 'compose', 'env', `${id}.env`));
  for (const s of SERVICES) for (const old of TrustedProxies.OLD) assert.equal(made(s.id).get(old), undefined, s.id);
  assert.deepEqual(BEHIND.map((id) => made(id).get('TRUSTED_PROXIES')), BEHIND.map(() => '172.30.0.10'));
  assert.deepEqual(['atc-gateway', ...OTHERS].map((id) => made(id).get('TRUSTED_PROXIES')), ['atc-gateway', ...OTHERS].map(() => ''));
  const yaml = readFileSync(join(ws.stackDir, 'compose', 'docker-compose.yml'), 'utf8');
  assert.match(yaml, /^networks:\n {2}default:\n {4}ipam:\n {6}config:\n {8}- subnet: "172\.30\.0\.0\/24"\n {10}ip_range: "172\.30\.0\.128\/25"\n {10}gateway: "172\.30\.0\.1"$/m);
  assert.equal(yaml.match(/ipv4_address/g)?.length, 1);
  assert.match(yaml, / {2}atc-gateway:\n(?: {4}.*\n)*? {4}networks:\n {6}default:\n {8}ipv4_address: "172\.30\.0\.10"/);
  assert.equal(env(ws.root, 'atc-auth').effective('TRUST_PROXY'), 'true', 'compose leaves the local files alone');

  const moved = new Compose({ root: ws.root, stackDir: ws.stackDir, subnet: '10.77.5.0/24' });
  moved.generate();
  assert.equal(made('atc-auth').get('TRUSTED_PROXIES'), '10.77.5.10');
  for (const subnet of ['8.8.8.0/24', '10.0.0.0/8', '10.0.0.5/24', '10.300.0.0/24', 'x']) assert.throws(() => new Compose({ root: ws.root, stackDir: ws.stackDir, subnet }), /private \/24/);

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY', 'true'));
  assert.throws(() => compose.generate(), TrustedProxiesError);
  edit(ws.root, 'atc-gateway', (e) => e.set('TRUSTED_PROXIES', LOOPBACK));
  assert.match(compose.generate().notices.join(), /atc-gateway: .*172\.30\.0\.1/);
});
