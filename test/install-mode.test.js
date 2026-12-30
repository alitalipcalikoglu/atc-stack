import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { Cli } from '../bin/stack.js';
import { EnvFile } from '../src/env-file.js';
import { InstallMode, InstallModeError } from '../src/install-mode.js';
import { SERVICES } from '../src/manifest.js';
import { SecretFile } from '../src/secret-file.js';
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
  assert.equal(env(ws.root, 'atc-scheduler').get('TARGET_ALLOW_HTTP'), 'false', 'nobody can tell who turned it on');
});

const [LOOP, NET] = ['127.0.0.1', '10.9.8.7'];
const was = /** @type {const} */ (['none', 'local', 'public', 'undecided']);
/**
 * Every transition: what the installation was, what was typed, and the result, or the refusal.
 * `mixed`: one service listens on another address than loopback.
 * @type {[was: string, hosts: string, typed: { local?: boolean, host?: string }, result: string][]}
 */
const TRANSITIONS = [
  // Not installed: local on loopback unless it is said to be a server.
  ['none', '-', {}, 'local loopback'],
  ['none', '-', { host: LOOP }, 'local loopback'],
  ['none', '-', { host: NET }, 'refused'],
  ['none', '-', { local: true }, 'local loopback'],
  ['none', '-', { local: true, host: LOOP }, 'local loopback'],
  ['none', '-', { local: true, host: NET }, 'refused'],
  ['none', '-', { local: false }, 'public loopback'],
  ['none', '-', { local: false, host: LOOP }, 'public loopback'],
  ['none', '-', { local: false, host: NET }, 'public other'],
  // Recorded as local.
  ['local', 'loopback', {}, 'local loopback'],
  ['local', 'loopback', { host: LOOP }, 'local loopback'],
  ['local', 'loopback', { host: NET }, 'refused'],
  ['local', 'loopback', { local: true }, 'local loopback'],
  ['local', 'loopback', { local: true, host: LOOP }, 'local loopback'],
  ['local', 'loopback', { local: true, host: NET }, 'refused'],
  ['local', 'loopback', { local: false }, 'public loopback'],
  ['local', 'loopback', { local: false, host: LOOP }, 'public loopback'],
  ['local', 'loopback', { local: false, host: NET }, 'public other'],
  ['local', 'mixed', {}, 'refused'],
  ['local', 'mixed', { host: LOOP }, 'local loopback'],
  ['local', 'mixed', { host: NET }, 'refused'],
  ['local', 'mixed', { local: true }, 'refused'],
  ['local', 'mixed', { local: true, host: LOOP }, 'local loopback'],
  ['local', 'mixed', { local: true, host: NET }, 'refused'],
  ['local', 'mixed', { local: false }, 'public mixed'],
  ['local', 'mixed', { local: false, host: LOOP }, 'public loopback'],
  ['local', 'mixed', { local: false, host: NET }, 'public other'],
  // Recorded as public: what the operator turned on stays, unless it is made local.
  ['public', 'loopback', {}, 'public loopback, untouched'],
  ['public', 'loopback', { host: LOOP }, 'public loopback, untouched'],
  ['public', 'loopback', { host: NET }, 'public other, untouched'],
  ['public', 'loopback', { local: true }, 'local loopback'],
  ['public', 'loopback', { local: true, host: LOOP }, 'local loopback'],
  ['public', 'loopback', { local: true, host: NET }, 'refused'],
  ['public', 'loopback', { local: false }, 'public loopback, untouched'],
  ['public', 'loopback', { local: false, host: LOOP }, 'public loopback, untouched'],
  ['public', 'loopback', { local: false, host: NET }, 'public other, untouched'],
  ['public', 'mixed', {}, 'public mixed, untouched'],
  ['public', 'mixed', { host: LOOP }, 'public loopback, untouched'],
  ['public', 'mixed', { host: NET }, 'public other, untouched'],
  ['public', 'mixed', { local: true }, 'refused'],
  ['public', 'mixed', { local: true, host: LOOP }, 'local loopback'],
  ['public', 'mixed', { local: true, host: NET }, 'refused'],
  ['public', 'mixed', { local: false }, 'public mixed, untouched'],
  ['public', 'mixed', { local: false, host: LOOP }, 'public loopback, untouched'],
  ['public', 'mixed', { local: false, host: NET }, 'public other, untouched'],
  // The files disagree and nothing is recorded: only a typed kind decides, and public closes everything.
  ['undecided', 'loopback', {}, 'refused'],
  ['undecided', 'loopback', { host: LOOP }, 'refused'],
  ['undecided', 'loopback', { host: NET }, 'refused'],
  ['undecided', 'loopback', { local: true }, 'local loopback'],
  ['undecided', 'loopback', { local: true, host: LOOP }, 'local loopback'],
  ['undecided', 'loopback', { local: true, host: NET }, 'refused'],
  ['undecided', 'loopback', { local: false }, 'public loopback'],
  ['undecided', 'loopback', { local: false, host: LOOP }, 'public loopback'],
  ['undecided', 'loopback', { local: false, host: NET }, 'public other'],
  ['undecided', 'mixed', {}, 'refused'],
  ['undecided', 'mixed', { host: LOOP }, 'refused'],
  ['undecided', 'mixed', { host: NET }, 'refused'],
  ['undecided', 'mixed', { local: true }, 'refused'],
  ['undecided', 'mixed', { local: true, host: LOOP }, 'local loopback'],
  ['undecided', 'mixed', { local: true, host: NET }, 'refused'],
  ['undecided', 'mixed', { local: false }, 'public mixed'],
  ['undecided', 'mixed', { local: false, host: LOOP }, 'public loopback'],
  ['undecided', 'mixed', { local: false, host: NET }, 'public other'],
];

test('the transition table has every combination once', () => {
  const typed = [undefined, true, false].flatMap((local) => [undefined, LOOP, NET].map((host) => ({ ...(local === undefined ? {} : { local }), ...(host === undefined ? {} : { host }) })));
  const key = (/** @type {unknown[]} */ row) => JSON.stringify(row);
  const wanted = was.flatMap((w) => (w === 'none' ? ['-'] : ['loopback', 'mixed']).flatMap((hosts) => typed.map((t) => key([w, hosts, t]))));
  assert.deepEqual(TRANSITIONS.map((r) => key(r.slice(0, 3))).sort(), wanted.sort());
});

for (const [before, hosts, typed, expected] of TRANSITIONS) {
  test(`${before} (${hosts}) and ${JSON.stringify(typed)}: ${expected}`, async () => {
    const { root, stack } = before === 'none' ? WorkspaceFixture.create(base) : await install({ local: before === 'local' });
    /** @type {string[]} */ const lines = [];
    stack.log = (/** @type {string} */ l) => lines.push(l);
    if (before !== 'none') {
      edit(root, 'atc-webhook-out', (e) => e.set('TARGET_ALLOWED_HOSTS', 'hooks.shop.test').set('TARGET_ALLOW_HTTP', 'true').set('TARGET_ALLOW_PRIVATE', 'true'));
      // 10.1.1.1 is an address this installation had once; nothing tells it from a receiver.
      if (before !== 'public') edit(root, 'atc-scheduler', (e) => e.set('TARGET_ALLOWED_HOSTS', '10.1.1.1,127.0.0.1,localhost').set('TARGET_ALLOW_HTTP', 'true').set('TARGET_ALLOW_PRIVATE', 'true'));
      if (before === 'undecided') forget(root);
      if (hosts === 'mixed') edit(root, 'atc-scheduler', (e) => e.set('HOST', '0.0.0.0'));
    }
    const files = before === 'none' ? null : texts(root);
    const run = () => stack.setup({ adminPassword, ...typed });
    if (expected === 'refused') {
      await assert.rejects(run(), InstallModeError);
      if (files) assert.deepEqual(texts(root), files);
      else for (const s of SERVICES) assert.equal(existsSync(join(root, s.id, '.env')), false);
      return;
    }
    await run();
    const [kind, where] = /** @type {string[]} */ (/^(\w+) (\w+)/.exec(expected)).slice(1);
    assert.equal(InstallMode.read(root).local, kind === 'local');
    for (const s of SERVICES) assert.equal(env(root, s.id).get('HOST'), where === 'other' ? NET : where === 'mixed' && s.id === 'atc-scheduler' ? '0.0.0.0' : LOOP, s.id);
    const relaxed = Object.fromEntries(['atc-scheduler', 'atc-webhook-out'].map((id) => [id, ['TARGET_ALLOW_HTTP', 'TARGET_ALLOW_PRIVATE'].map((k) => env(root, id).get(k))]));
    assert.equal(env(root, 'atc-console').get('COOKIE_SECURE'), String(kind === 'public'));
    const [on, off] = [['true', 'true'], ['false', 'false']];
    if (kind === 'local') assert.deepEqual(relaxed, { 'atc-scheduler': on, 'atc-webhook-out': on });
    else assert.deepEqual(relaxed, { 'atc-scheduler': off, 'atc-webhook-out': expected.endsWith('untouched') ? on : off });
    if (kind === 'public' && before !== 'none') {
      assert.equal(env(root, 'atc-webhook-out').get('TARGET_ALLOWED_HOSTS'), 'hooks.shop.test', 'the list keeps the operator\'s host');
      assert.equal(lines.some((l) => /atc-webhook-out.*TARGET_ALLOW_HTTP and TARGET_ALLOW_PRIVATE turned off.*hooks\.shop\.test/.test(l)), !expected.endsWith('untouched'), 'said when, and only when, it happened');
      // Turned on again on purpose, it stays.
      edit(root, 'atc-webhook-out', (e) => e.set('TARGET_ALLOW_HTTP', 'true'));
      await stack.setup();
      await stack.setup({ local: false });
      assert.equal(env(root, 'atc-webhook-out').get('TARGET_ALLOW_HTTP'), 'true');
    }
    if (!expected.endsWith('untouched')) assert.deepEqual(InstallMode.exposed(root).filter((l) => !/webhook-out/.test(l)), []);
  });
}

for (const before of ['local', 'undecided']) {
  for (const typed of [{ local: false }, { local: false, host: '10.9.8.7' }]) {
    test(`${before} to ${JSON.stringify(typed)}, interrupted after any write, is finished by the next setup without flags`, async () => {
      for (let writes = 0, interrupted = true; interrupted; writes += 1) {
        const ws = await install();
        edit(ws.root, 'atc-webhook-out', (e) => e.set('TARGET_ALLOWED_HOSTS', '127.0.0.1,localhost,hooks.shop.test'));
        if (before === 'undecided') {
          forget(ws.root);
          // One more kind of evidence away from looking public: only webhook-out would still tell.
          edit(ws.root, 'atc-scheduler', (e) => e.set('TARGET_ALLOW_HTTP', 'false'));
        }
        const [real, files] = [SecretFile.write, texts(ws.root)];
        let done = 0;
        const fault = mock.method(SecretFile, 'write', (/** @type {string} */ path, /** @type {string} */ text) => {
          if (done === writes) throw new Error('injected');
          done += 1;
          real(path, text);
        });
        try { await ws.stack.setup(typed); interrupted = false; } catch (err) { assert.match(String(err), /injected/); } finally { fault.mock.restore(); }
        if (writes === 0) { assert.deepEqual(texts(ws.root), files); continue; }
        const closed = InstallMode.read(ws.root).unfinished === undefined;
        const loose = () => ['atc-scheduler', 'atc-webhook-out'].flatMap((id) => ['TARGET_ALLOW_HTTP', 'TARGET_ALLOW_PRIVATE'].filter((k) => env(ws.root, id).get(k) !== 'false').map((k) => `${id} ${k}`));
        if (closed) assert.deepEqual(loose(), [], `after ${writes} writes it says public`);
        await ws.stack.setup();
        assert.deepEqual(loose(), [], `after ${writes} writes`);
        assert.deepEqual(InstallMode.read(ws.root), { host: typed.host ?? '127.0.0.1', local: false, installed: true });
        for (const s of SERVICES) assert.equal(env(ws.root, s.id).get('HOST'), typed.host ?? '127.0.0.1', s.id);
        assert.equal(env(ws.root, 'atc-console').get('COOKIE_SECURE'), 'true');
        assert.equal(env(ws.root, 'atc-webhook-out').get('TARGET_ALLOWED_HOSTS'), 'hooks.shop.test');
      }
    });
  }
}

test('a mode check, the proxy list and a key rotation go by the assignment the service reads', async () => {
  const ws = await install();
  const append = (/** @type {string} */ id, /** @type {string} */ text) => writeFileSync(join(ws.root, id, '.env'), `${readFileSync(join(ws.root, id, '.env'), 'utf8')}${text}\n`);
  append('atc-geo', 'export HOST = "0.0.0.0" # LAN');
  await assert.rejects(ws.stack.setup(), /atc-geo \(HOST=0\.0\.0\.0\)/);
  append('atc-geo', 'HOST=127.0.0.1');
  append('atc-notify', 'export TRUSTED_PROXIES = "10.0.0.2" # ours');
  append('atc-search', `export SEARCH_API_KEYS="${env(ws.root, 'atc-search').get('SEARCH_API_KEYS')}"`);
  await ws.stack.setup();
  assert.equal(env(ws.root, 'atc-notify').get('TRUSTED_PROXIES'), '10.0.0.2');
  const old = env(ws.root, 'atc-search').get('SEARCH_API_KEYS') ?? '';
  append('atc-search', `SEARCH_API_KEYS = ${old}`);
  await ws.stack.rotateKey({ issuer: 'atc-search', holder: 'atc-console' });
  const text = readFileSync(join(ws.root, 'atc-search', '.env'), 'utf8');
  const secret = (/** @type {string} */ list) => /atc-console:([0-9a-f]{64})/.exec(list)?.[1] ?? '';
  assert.ok(secret(old) && !text.includes(secret(old)), 'the old secret is nowhere in the file');
  assert.equal(env(ws.root, 'atc-console').get('SEARCH_API_KEY'), secret(env(ws.root, 'atc-search').get('SEARCH_API_KEYS') ?? ''));
});

for (const [title, first, second] of /** @type {const} */ ([
  ['a change to local, taken back,', { local: false }, { local: true }],
])) {
  test(`${title} interrupted between two files leaves nothing loosened that a later run takes for the operator's`, async () => {
    const ws = await install(first);
    const locked = join(ws.root, 'atc-webhook-out');
    chmodSync(locked, 0o500);
    try { await assert.rejects(ws.stack.setup(second), /EACCES/); } finally { chmodSync(locked, 0o700); }
    await ws.stack.setup({ local: false });
    for (const id of ['atc-scheduler', 'atc-webhook-out']) for (const k of ['TARGET_ALLOW_HTTP', 'TARGET_ALLOW_PRIVATE']) assert.equal(env(ws.root, id).get(k), 'false', `${id} ${k}`);
    assert.equal(env(ws.root, 'atc-console').get('COOKIE_SECURE'), 'true');
  });
}

test('a local installation with a missing HOST is given loopback, and ::1 is an address like any other', async () => {
  const ws = await install();
  edit(ws.root, 'atc-geo', (e) => e.delete('HOST'));
  await ws.stack.setup();
  assert.equal(env(ws.root, 'atc-geo').get('HOST'), '127.0.0.1');
  await ws.stack.setup({ host: '::1' });
  assert.equal(env(ws.root, 'atc-scheduler').get('AUDIT_URL'), 'http://[::1]:3005');
});

test('up loosens nothing on a local installation with a service off loopback', async () => {
  const ws = await install();
  edit(ws.root, 'atc-search', (e) => e.set('HOST', '0.0.0.0'));
  edit(ws.root, 'atc-scheduler', (e) => e.delete('TARGET_ALLOW_PRIVATE'));
  await ws.stack.up({ readyTimeoutMs: 0 });
  assert.notEqual(env(ws.root, 'atc-scheduler').get('TARGET_ALLOW_PRIVATE'), 'true');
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
  strict.set('atc-webhook-out', { ...strict.get('atc-webhook-out'), TARGET_ALLOWED_HOSTS: 'hooks.shop.test' });
  assert.deepEqual(values(), strict, 'back to a public installation: all of it ends, only the host the operator listed stays');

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
