import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Cli } from '../bin/stack.js';
import { EnvFile } from '../src/env-file.js';
import { InstallMode, InstallModeError } from '../src/install-mode.js';
import { SERVICES } from '../src/manifest.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-mode-'));
after(() => rmSync(base, { recursive: true, force: true }));
const adminPassword = 'a-long-enough-password-for-the-test';
const PUBLIC = { host: '10.9.8.7', local: false };
const env = (/** @type {string} */ root, /** @type {string} */ id) => EnvFile.load(join(root, id, '.env'));
const edit = (/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) => {
  const e = env(root, id);
  change(e);
  writeFileSync(join(root, id, '.env'), e.toString());
};
const texts = (/** @type {string} */ root) => [...SERVICES.map((s) => readFileSync(join(root, s.id, '.env'), 'utf8')), readFileSync(join(root, 'atc-gateway', 'routes.json'), 'utf8')];
/** As a release before 1.47 left it: nothing recorded. */
const forget = (/** @type {string} */ root) => edit(root, 'atc-console', (e) => { e.lines = e.lines.filter((l) => !l.startsWith(InstallMode.MARK)); });

async function install(/** @type {object} */ options = {}) {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword, ...options });
  return ws;
}

test('setup without flags changes nothing on a --public install, recorded or from an older release', async () => {
  const ws = await install(PUBLIC);
  // What the operator made of it since.
  edit(ws.root, 'atc-auth', (e) => e.set('JWT_ISSUER', 'https://api.shop.test'));
  edit(ws.root, 'atc-search', (e) => e.set('HOST', '127.0.0.1'));
  await ws.stack.setup();
  const before = texts(ws.root);
  assert.equal(env(ws.root, 'atc-auth').get('JWT_ISSUER'), 'https://api.shop.test');
  assert.equal(env(ws.root, 'atc-search').get('HOST'), '127.0.0.1');
  assert.equal(env(ws.root, 'atc-notify').get('HOST'), '10.9.8.7');
  assert.equal(env(ws.root, 'atc-console').get('COOKIE_SECURE'), 'true');
  assert.match(JSON.stringify(JSON.parse(readFileSync(join(ws.root, 'atc-console', 'services.json'), 'utf8'))), /http:\/\/127\.0\.0\.1:3010/, 'the console follows the one service that moved');
  await ws.stack.setup();
  assert.deepEqual(texts(ws.root), before);
  forget(ws.root);
  edit(ws.root, 'atc-auth', (e) => e.set('JWT_ISSUER', 'http://10.9.8.7:3000'));
  const old = env(ws.root, 'atc-notify').toString();
  await ws.stack.setup();
  assert.equal(env(ws.root, 'atc-notify').toString(), old);
  assert.deepEqual(InstallMode.read(ws.root), { host: '10.9.8.7', local: false, installed: true });
});

test('up on a --public install computes missing keys for the addresses the services use', async () => {
  const ws = await install(PUBLIC);
  forget(ws.root);
  edit(ws.root, 'atc-scheduler', (e) => e.delete('AUDIT_URL').delete('TARGET_ALLOW_PRIVATE'));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.equal(env(ws.root, 'atc-scheduler').get('AUDIT_URL'), 'http://10.9.8.7:3005');
  assert.notEqual(env(ws.root, 'atc-scheduler').get('TARGET_ALLOW_PRIVATE'), 'true', 'a server does not open private targets');
});

test('mcp:config writes the addresses of the installation', async () => {
  const ws = await install(PUBLIC);
  ws.stack.mcpConfig();
  assert.match(readFileSync(join(ws.stackDir, 'mcp.env'), 'utf8'), /AUTH_BASE_URL=http:\/\/10\.9\.8\.7:3002/);
});

test('a local stack behind a TLS proxy keeps its public addresses and secure cookies', async () => {
  const ws = await install();
  edit(ws.root, 'atc-media', (e) => e.set('PUBLIC_BASE_URL', 'https://media.shop.test'));
  edit(ws.root, 'atc-auth', (e) => e.set('JWT_ISSUER', 'https://api.shop.test'));
  edit(ws.root, 'atc-console', (e) => e.set('COOKIE_SECURE', 'true'));
  await ws.stack.setup();
  assert.equal(env(ws.root, 'atc-media').get('PUBLIC_BASE_URL'), 'https://media.shop.test');
  assert.equal(env(ws.root, 'atc-console').get('COOKIE_SECURE'), 'true');
  assert.equal(JSON.parse(readFileSync(join(ws.root, 'atc-gateway', 'routes.json'), 'utf8')).jwt.issuer, 'https://api.shop.test');
  await ws.stack.setup({ local: true });
  assert.equal(env(ws.root, 'atc-console').get('COOKIE_SECURE'), 'false', 'asked for');
});

test('the mode is changed by saying so, and what is left out stays', async () => {
  const ws = await install();
  assert.equal(InstallMode.read(ws.root).local, true);
  await ws.stack.setup({ local: false });
  assert.deepEqual(InstallMode.read(ws.root), { host: '127.0.0.1', local: false, installed: true });
  await ws.stack.setup({ host: '10.9.8.7' });
  assert.deepEqual(InstallMode.read(ws.root), { ...PUBLIC, installed: true });
  for (const s of SERVICES) assert.equal(env(ws.root, s.id).get('HOST'), '10.9.8.7', s.id);
  assert.equal(env(ws.root, 'atc-auth').get('JWT_ISSUER'), 'http://10.9.8.7:3000');
});

test('an older install whose files disagree about the mode stops setup before a change; up still works as on a server', async () => {
  const ws = await install(PUBLIC);
  forget(ws.root);
  edit(ws.root, 'atc-scheduler', (e) => e.set('TARGET_ALLOW_HTTP', 'true'));
  const before = texts(ws.root);
  await assert.rejects(ws.stack.setup(), (err) => err instanceof InstallModeError && /--public.*--local/.test(err.message));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(texts(ws.root), before);
  await ws.stack.setup({ local: false });
  assert.equal(InstallMode.read(ws.root).local, false);
  assert.equal(env(ws.root, 'atc-scheduler').get('TARGET_ALLOW_HTTP'), 'true', 'the operator\'s value stays');
});

test('--local on an installation with a service off loopback is refused until an address is given, before a change', async () => {
  const everywhere = await install(PUBLIC);
  const single = await install({ local: false });
  edit(single.root, 'atc-scheduler', (e) => e.set('HOST', '0.0.0.0'));
  for (const [ws, named] of /** @type {const} */ ([[everywhere, /atc-gateway \(HOST=10\.9\.8\.7\)/], [single, /elsewhere: atc-scheduler \(HOST=0\.0\.0\.0\)\./]])) {
    const before = texts(ws.root);
    await assert.rejects(ws.stack.setup({ local: true }), (err) => err instanceof InstallModeError && named.test(err.message) && /--host 127\.0\.0\.1/.test(err.message));
    assert.deepEqual(texts(ws.root), before);
    await ws.stack.setup({ local: true, host: '127.0.0.1' });
    for (const s of SERVICES) assert.equal(env(ws.root, s.id).get('HOST'), '127.0.0.1', s.id);
    assert.equal(env(ws.root, 'atc-scheduler').get('TARGET_ALLOW_PRIVATE'), 'true');
    assert.deepEqual(InstallMode.exposed(ws.root), []);
  }
});

test('RELAXED names every value a local setup loosens, and each is found on a service that is not on loopback', async () => {
  const server = await install({ local: false });
  const values = () => new Map(SERVICES.map(({ id }) => [id, env(server.root, id).toObject()]));
  const strict = values();
  await server.stack.setup({ local: true });
  const loose = values();
  const loosened = new Set(SERVICES.flatMap(({ id }) => Object.entries(loose.get(id) ?? {}).filter(([k, v]) => strict.get(id)?.[k] !== v).map(([k]) => k)));
  assert.deepEqual([...loosened].sort(), [...Object.keys(InstallMode.RELAXED), 'TARGET_ALLOWED_HOSTS'].sort());
  assert.deepEqual(InstallMode.exposed(server.root), []);

  edit(server.root, 'atc-webhook-out', (e) => e.set('TARGET_ALLOWED_HOSTS', '127.0.0.1,localhost,hooks.shop.test'));
  await server.stack.setup({ local: false });
  strict.set('atc-webhook-out', { ...strict.get('atc-webhook-out'), TARGET_ALLOW_HTTP: 'true', TARGET_ALLOW_PRIVATE: 'true', TARGET_ALLOWED_HOSTS: 'hooks.shop.test' });
  assert.deepEqual(values(), strict, 'back to a public installation: all of it ends, except where the operator allowed a receiver');

  edit(server.root, 'atc-webhook-out', (e) => e.set('TARGET_ALLOW_HTTP', 'false').set('TARGET_ALLOW_PRIVATE', 'false'));
  edit(server.root, 'atc-console', (e) => e.set('COOKIE_SECURE', '').set('HOST', '0.0.0.0'));
  assert.deepEqual(InstallMode.exposed(server.root), [], 'empty means the strict default');
  edit(server.root, 'atc-console', (e) => e.set('HOST', '127.0.0.1'));
  /** @type {string[]} */ const lines = [];
  server.stack.log = (l) => lines.push(l);
  for (const [id, name, value] of [['atc-console', 'COOKIE_SECURE', 'false'], ['atc-status', 'TARGET_ALLOW_HTTP', 'true'], ['atc-audit', 'TARGET_ALLOW_PRIVATE', '1']]) {
    edit(server.root, id, (e) => e.set(name, value));
    assert.deepEqual(InstallMode.exposed(server.root), []);
    edit(server.root, id, (e) => e.set('HOST', '10.9.8.7'));
    assert.deepEqual(InstallMode.exposed(server.root), [`${id} (HOST=10.9.8.7): ${name}=${value}`]);
    if (id === 'atc-status') { await server.stack.setup(); assert.ok(lines.some((l) => l.startsWith('WARNING') && l.includes('atc-status (HOST=10.9.8.7)'))); }
    edit(server.root, id, (e) => e.set('HOST', '127.0.0.1'));
  }
});

test('the command line passes on only what was typed', () => {
  assert.deepEqual(Cli.mode({}), { host: undefined, local: undefined });
  assert.deepEqual(Cli.mode({ public: true, host: '10.0.0.1' }), { host: '10.0.0.1', local: false });
  assert.deepEqual(Cli.mode({ local: true }), { host: undefined, local: true });
  assert.throws(() => Cli.mode({ public: true, local: true }), /exclude/);
  assert.throws(() => Cli.mode({ host: true }), /address/);
});
