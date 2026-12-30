import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ServiceRegistry } from '../../atc-console/src/services/registry.js';
import { Compose } from '../src/compose.js';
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
  for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.delete('TRUST_PROXY_HOPS'); e.set('TRUST_PROXY', values[s.id] ?? 'false'); });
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

  const after_ = texts(ws.root);
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), after_, 'a second up has nothing to write');
});

test('compose: the env files carry hop counts, never TRUST_PROXY, and an unknown count stops the generation', async () => {
  const ws = await oldInstall({ 'atc-auth': 'true' });
  for (const s of SERVICES) {
    writeFileSync(join(ws.root, s.id, 'Dockerfile'), 'FROM scratch\n');
    writeFileSync(join(ws.root, s.id, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}', kill_timeout: 20000 }] };\n`);
  }
  const compose = new Compose({ root: ws.root, stackDir: ws.stackDir });
  compose.generate();
  const made = (/** @type {string} */ id) => EnvFile.load(join(ws.stackDir, 'compose', 'env', `${id}.env`));
  for (const s of SERVICES) assert.equal(made(s.id).get('TRUST_PROXY'), undefined, s.id);
  assert.deepEqual(['atc-gateway', 'atc-auth', 'atc-media', 'atc-console'].map((id) => made(id).get('TRUST_PROXY_HOPS')), [undefined, '1', '1', undefined], 'absent means 0');
  assert.equal(env(ws.root, 'atc-auth').effective('TRUST_PROXY'), 'true', 'compose leaves the local files alone');

  edit(ws.root, 'atc-gateway', (e) => e.set('TRUST_PROXY', 'true'));
  assert.throws(() => compose.generate(), ProxyHopsError);
});
