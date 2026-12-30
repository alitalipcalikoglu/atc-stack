import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SERVICES } from '../src/manifest.js';
import { Stack } from '../src/stack.js';

// A workspace with one .env per service and nothing else: enough for up(), dev() and restore() to
// resolve hosts and ports. PM2 and the network are stubbed; the live stack on this machine is never touched.
const root = mkdtempSync(join(tmpdir(), 'atc-stack-ops-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const s of SERVICES) {
  mkdirSync(join(root, s.id), { recursive: true });
  writeFileSync(join(root, s.id, '.env'), `PORT=${s.port}\nHOST=0.0.0.0\n`);
  writeFileSync(join(root, s.id, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}', script: 'src/index.js', kill_timeout: 20000, node_args: [], max_memory_restart: '300M' }] };\n`);
}
const SPLIT = SERVICES.filter((s) => s.splitWorkers).map((s) => s.id);

/** @param {{ failStart?: string[], managed?: string[], ready?: (id: string) => boolean, busy?: number[] }} [o] */
function harness({ failStart = [], managed = [], ready = () => true, busy = [] } = {}) {
  /** @type {string[][]} */ const calls = [];
  /** @type {string[]} */ const lines = [];
  const stack = new Stack({
    root,
    log: (l) => lines.push(l),
    exec: async (cwd, argv) => {
      calls.push(argv);
      if (argv[1] === 'jlist') return { code: 0, out: `${JSON.stringify(managed.map((name) => ({ name })))}\n` };
      if (argv[1] === 'startOrRestart' && failStart.some((id) => cwd.endsWith(`/${id}`))) return { code: 1, out: 'pm2 broke' };
      return { code: 0, out: '' };
    },
    fetch: /** @type {typeof fetch} */ (/** @type {unknown} */ (async (/** @type {string} */ url) => {
      const port = Number(new URL(url).port);
      const id = SERVICES.find((s) => s.port === port)?.id ?? '';
      return new Response(null, { status: ready(id) ? 200 : 503 });
    })),
    probePort: async (_host, port) => busy.includes(port),
  });
  return { stack, calls, lines };
}

test('up: every service is attempted, failures are collected, and ok is false when PM2 could not start one', async () => {
  const { stack, calls } = harness({ failStart: ['atc-geo'] });
  const r = await stack.up({ readyTimeoutMs: 2_000 });
  assert.deepEqual(r.failed, ['atc-geo']);
  assert.equal(r.ok, false);
  assert.equal(calls.filter((a) => a[1] === 'startOrRestart').length, SERVICES.length, 'the loop continued after the failure');
  assert.equal(r.rows.length, SERVICES.length);
  assert.ok(r.rows.filter((row) => row.id !== 'atc-geo').every((row) => row.ok), 'the fake /ready answers 200 for everyone else');
});

test('up: ok is false and the row is marked when a service never becomes ready', async () => {
  const { stack } = harness({ ready: (id) => id !== 'atc-search' });
  const r = await stack.up({ readyTimeoutMs: 600 });
  assert.deepEqual(r.failed, []);
  assert.equal(r.ok, false);
  assert.deepEqual(r.rows.filter((row) => !row.ok).map((row) => row.id), ['atc-search']);
});

test('up: the other topology is deleted before anything starts, in both directions', async () => {
  const combined = harness();
  await combined.stack.up({ readyTimeoutMs: 0 });
  const deletes = combined.calls.filter((a) => a[1] === 'delete').map((a) => a[2]);
  assert.deepEqual(deletes.sort(), SPLIT.flatMap((id) => [`${id}-api`, `${id}-worker`]).sort(), 'combined start removes the split apps');
  const firstStart = combined.calls.findIndex((a) => a[1] === 'startOrRestart');
  const lastDelete = combined.calls.map((a) => a[1]).lastIndexOf('delete');
  assert.ok(lastDelete < firstStart, 'deletes happen before the first start');

  const split = harness();
  await split.stack.up({ splitWorkers: true, readyTimeoutMs: 0 });
  assert.deepEqual(split.calls.filter((a) => a[1] === 'delete').map((a) => a[2]).sort(), [...SPLIT].sort(), 'split start removes the combined apps');
});

test('up: a port held by a process PM2 does not manage is a failure and that service is not handed to PM2', async () => {
  const gateway = SERVICES.find((s) => s.id === 'atc-gateway');
  assert.ok(gateway);
  const foreign = harness({ busy: [gateway.port] });
  const r = await foreign.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(r.failed, ['atc-gateway']);
  assert.equal(foreign.calls.some((a) => a[1] === 'startOrRestart' && a.length && foreign.lines.some((l) => l.includes('atc-gateway: 127.0.0.1:3000 is already in use'))), true);
  assert.equal(foreign.calls.filter((a) => a[1] === 'startOrRestart').length, SERVICES.length - 1);

  const ours = harness({ busy: [gateway.port], managed: ['atc-gateway'] });
  const again = await ours.stack.up({ readyTimeoutMs: 0 });
  assert.deepEqual(again.failed, [], 'a port held by our own PM2 app is a restart, not a conflict');
  assert.equal(ours.calls.filter((a) => a[1] === 'startOrRestart').length, SERVICES.length);
});

test('dev: refuses to spawn anything while a service port is in use, and names the port', async () => {
  const { stack } = harness({ busy: [3003, 3010] });
  await assert.rejects(stack.dev(), /ports in use, nothing started: atc-media 127\.0\.0\.1:3003, atc-search 127\.0\.0\.1:3010/);
});

test('restore: refuses while an affected port is still open, restarts what it stopped, and changes nothing', async () => {
  const snapshot = join(root, 'backups', 'snap');
  const sha256 = createHash('sha256').update('no database').digest('hex');
  const entries = ['geo', 'notify'].map((n) => ({ service: `atc-${n}`, kind: 'db', path: `data/${n}.db`, sha256 }));
  for (const e of entries) { mkdirSync(join(snapshot, e.service, 'data'), { recursive: true }); writeFileSync(join(snapshot, e.service, e.path), 'no database'); }
  writeFileSync(join(snapshot, 'manifest.json'), JSON.stringify({ manifestVersion: 1, entries }));
  const running = ['atc-geo', 'atc-notify-api', 'atc-notify-worker'];
  const { stack, calls } = harness({ busy: [3012], managed: [...running, 'someone-elses-app'] });
  const origin = Stack.PORT_CLOSE_WAIT_MS;
  Stack.PORT_CLOSE_WAIT_MS = 300;
  try {
    await assert.rejects(stack.restore(snapshot), /restore refused, nothing was changed: atc-geo still listens on 127\.0\.0\.1:3012/);
  } finally {
    Stack.PORT_CLOSE_WAIT_MS = origin;
  }
  const stops = calls.filter((a) => a[1] === 'stop').map((a) => a[2]);
  assert.deepEqual(stops, running, 'the topology that runs is stopped');
  assert.deepEqual(calls.filter((a) => a[1] === 'start').map((a) => a[2]), stops, 'everything stopped is started again before the refusal is reported');

  // The same when the service's own code cannot open a database of the snapshot.
  const closed = harness({ managed: running });
  await assert.rejects(closed.stack.restore(snapshot), /restore refused, nothing was changed/);
  assert.deepEqual(closed.calls.filter((a) => a[1] === 'start').map((a) => a[2]), running);
});

/** A snapshot of routes.json alone: restoring it needs no service code. @param {string} name @param {object} [entry] */
function routesSnapshot(name, entry = {}) {
  const dir = join(root, 'backups', name);
  mkdirSync(join(dir, 'atc-gateway'), { recursive: true });
  writeFileSync(join(dir, 'atc-gateway', 'routes.json'), '{"restored":true}');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifestVersion: 1, entries: [{ service: 'atc-gateway', kind: 'file', path: 'routes.json', setting: 'ROUTES_FILE', packageVersion: '1.0.0', sha256: createHash('sha256').update('{"restored":true}').digest('hex'), ...entry }] }));
  return dir;
}

test('restore: starts exactly what ran, in its topology, and fails when a service does not come back', async () => {
  const dir = routesSnapshot('routes');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  // Two more services, as directories of the same snapshot.
  for (const [id, path] of [['atc-notify', 'templates'], ['atc-geo', 'extra']]) {
    mkdirSync(join(dir, id), { recursive: true });
    writeFileSync(join(dir, id, path), 'x');
    manifest.entries.push({ service: id, kind: 'file', path, sha256: createHash('sha256').update('x').digest('hex') });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  const managed = ['atc-gateway', 'atc-notify-api', 'atc-notify-worker'];
  const starts = (/** @type {string[][]} */ calls) => calls.filter((a) => a[1] === 'start').map((a) => a[2]);

  const split = harness({ managed });
  await split.stack.restore(dir);
  assert.deepEqual(starts(split.calls), managed);
  assert.ok(split.lines.some((l) => /not started, because PM2 was not running them: atc-geo/.test(l)));

  const slow = harness({ managed, ready: (id) => id !== 'atc-notify' });
  const wait = Stack.READY_TIMEOUT_MS;
  Stack.READY_TIMEOUT_MS = 300;
  try {
    await assert.rejects(slow.stack.restore(dir), /the data is restored from .*, but not ready: atc-notify/);
  } finally { Stack.READY_TIMEOUT_MS = wait; }

  const exec = split.stack.exec;
  split.calls.length = 0;
  split.stack.exec = async (cwd, argv, o) => (argv[1] === 'start' && argv[2] === 'atc-notify-worker' ? { code: 1, out: '' } : exec(cwd, argv, o));
  await assert.rejects(split.stack.restore(dir), /PM2 could not start atc-notify-worker/);
  split.stack.exec = async (cwd, argv, o) => (argv[1] === 'jlist' ? { code: 0, out: 'PM2 is broken' } : exec(cwd, argv, o));
  split.calls.length = 0;
  await assert.rejects(split.stack.restore(dir), /nothing was changed: PM2 does not say/);
  assert.ok(!split.calls.some((a) => a[1] === 'stop'));
  split.stack.exec = async (cwd, argv, o) => (argv[1] === 'jlist' ? { code: 0, out: JSON.stringify([{ name: 'atc-gateway', pm2_env: { status: 'stopped' } }, { name: 'atc-geo', pm2_env: { status: 'online' } }]) } : exec(cwd, argv, o));
  split.calls.length = 0;
  await split.stack.restore(dir);
  assert.deepEqual(starts(split.calls), ['atc-geo'], 'what the operator had stopped stays stopped');
});

test('restore: a snapshot the validation refuses leaves the services running, and one of another release names rollback', async () => {
  const { stack, calls, lines } = harness({ managed: ['atc-gateway'] });
  await assert.rejects(stack.restore(routesSnapshot('damaged', { sha256: '00' })), /restore refused, nothing was changed: .*checksum mismatch/);
  assert.deepEqual(calls.filter((a) => ['stop', 'start'].includes(a[1])), []);
  mkdirSync(join(root, 'atc-gateway'), { recursive: true });
  writeFileSync(join(root, 'atc-gateway', 'package.json'), '{"version":"2.0.0"}');
  try { await stack.restore(routesSnapshot('older')); } finally { rmSync(join(root, 'atc-gateway', 'package.json')); }
  assert.ok(lines.some((l) => /another release \(1\.0\.0\).*npm run rollback/.test(l)));
});

test('restore: routes closed since the snapshot stay closed, unless the old ones are asked for', async () => {
  const { stack, lines } = harness({ managed: [] });
  const dir = join(root, 'atc-gateway');
  const file = join(dir, 'routes.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"version":"1.0.0"}');
  try {
    writeFileSync(file, 'wide');
    const { dir: snapshot } = await stack.backup({ dir: join(root, 'backups', 'rules') });
    writeFileSync(file, 'narrow');
    await stack.restore(snapshot);
    assert.equal(readFileSync(file, 'utf8'), 'narrow');
    assert.ok(lines.some((l) => /atc-gateway\/routes\.json: changed since the snapshot and stays/.test(l)));
    await stack.restore(snapshot, { credentials: 'keep' });
    assert.equal(readFileSync(file, 'utf8'), 'narrow');
    await stack.restore(snapshot, { credentials: 'old' });
    assert.equal(readFileSync(file, 'utf8'), 'wide');
    rmSync(file);
    await stack.restore(snapshot);
    assert.equal(readFileSync(file, 'utf8'), 'wide', 'a lost file comes back');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('restore: signing keys replaced since the snapshot do not come back unasked', async () => {
  const { stack, calls, lines } = harness({ managed: [] });
  const pair = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const [k1, k2] = [pair(), pair()];
  const jwt = join(root, 'atc-auth', 'keys', 'jwt-private.pem');
  const [anchor, previous] = ['anchor-private.pem', 'anchor-previous.pem'].map((f) => join(root, 'atc-audit', 'keys', f));
  const audit = (/** @type {string} */ env) => writeFileSync(join(root, 'atc-audit', '.env'), env);
  for (const id of ['atc-auth', 'atc-audit']) { mkdirSync(join(root, id, 'keys'), { recursive: true }); writeFileSync(join(root, id, 'package.json'), '{"version":"1.0.0"}'); }
  try {
    writeFileSync(jwt, 'jwt one');
    writeFileSync(anchor, k1.privateKey);
    audit('ANCHOR_PRIVATE_KEY_PATH=./keys/anchor-private.pem\n');
    const { dir } = await stack.backup({ dir: join(root, 'backups', 'keys') });
    // No .env is in a snapshot: rights narrowed since stay as they are on both sides.
    const auth = join(root, 'atc-auth', '.env');
    writeFileSync(auth, `AUTH_API_KEYS=atc-gateway:${'a'.repeat(64)}:read`);
    await stack.restore(dir); // the same keys: nothing to ask
    writeFileSync(jwt, 'jwt two');
    writeFileSync(anchor, k2.privateKey);
    calls.length = 0;
    await assert.rejects(stack.restore(dir), /nothing was changed: .*atc-auth\/keys; atc-audit\/keys\/anchor-private\.pem .*--keep-credentials.*--old-credentials/);
    assert.equal(calls.filter((c) => c[1] === 'stop').length, 0);
    assert.equal(readFileSync(jwt, 'utf8'), 'jwt two');

    // The current anchor key cannot verify the restored anchors: it goes back with them.
    await stack.restore(dir, { credentials: 'keep' });
    assert.deepEqual([readFileSync(jwt, 'utf8'), readFileSync(anchor, 'utf8')], ['jwt two', k1.privateKey]);
    assert.ok(lines.some((l) => /anchor-private\.pem: goes back with the database/.test(l)));
    // It can, through the configured previous key: it stays.
    writeFileSync(anchor, k2.privateKey);
    writeFileSync(previous, k1.publicKey);
    audit('ANCHOR_PRIVATE_KEY_PATH=./keys/anchor-private.pem\nANCHOR_PREVIOUS_PUBLIC_KEY_PATH=./keys/anchor-previous.pem\n');
    await stack.restore(dir, { credentials: 'keep' });
    assert.equal(readFileSync(anchor, 'utf8'), k2.privateKey);

    await stack.restore(dir, { credentials: 'old' });
    assert.deepEqual([readFileSync(jwt, 'utf8'), readFileSync(anchor, 'utf8')], ['jwt one', k1.privateKey]);
    assert.match(readFileSync(auth, 'utf8'), /:read$/);
    // A lost key is no choice: it comes back.
    rmSync(join(root, 'atc-auth', 'keys'), { recursive: true });
    await stack.restore(dir, { credentials: 'keep' });
    assert.equal(readFileSync(jwt, 'utf8'), 'jwt one');
  } finally {
    for (const id of ['atc-auth', 'atc-audit']) rmSync(join(root, id), { recursive: true, force: true });
  }
});

test('portOpen: a listening socket is open, a closed port is not', async () => {
  const { createServer } = await import('node:net');
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try {
    assert.equal(await Stack.portOpen('127.0.0.1', port), true);
  } finally {
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
  assert.equal(await Stack.portOpen('127.0.0.1', port), false);
});

test('backup --keep prunes only the oldest timestamped snapshots under <root>/backups and never an explicit --dir', async () => {
  const { stack } = harness();
  const base = join(root, 'backups');
  rmSync(base, { recursive: true, force: true });
  for (const name of ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z', 'keep-me']) {
    mkdirSync(join(base, name), { recursive: true });
    writeFileSync(join(base, name, 'manifest.json'), '{}');
  }
  const first = await stack.backup({ keep: 2 });
  assert.deepEqual(first.pruned, [join(base, '2026-01-01T00-00-00-000Z')], 'three timestamped snapshots exist after the new one; the oldest goes');
  assert.ok(existsSync(join(base, 'keep-me')), 'directories the stack did not name are not touched');
  const explicit = await stack.backup({ dir: join(base, 'named'), keep: 1 });
  assert.deepEqual(explicit.pruned, [], 'an explicit --dir disables pruning');
  await assert.rejects(stack.backup({ keep: 0 }), /--keep must be a whole number/);
});

test('up: a key the .env.example lists and the .env lacks is written before PM2 starts, nothing else in any .env changes', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'atc-stack-sync-'));
  try {
    for (const s of SERVICES) {
      mkdirSync(join(ws, s.id), { recursive: true });
      writeFileSync(join(ws, s.id, '.env'), `PORT=${s.port}\nHOST=0.0.0.0\n`);
      writeFileSync(join(ws, s.id, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}' }] };\n`);
    }
    writeFileSync(join(ws, 'atc-console', 'server.mjs'), '');
    writeFileSync(join(ws, 'atc-geo', '.env.example'), '# comment\nPORT=3012\nHOST=0.0.0.0\nNEW_KNOB=42\n# COMMENTED=1\n');
    writeFileSync(join(ws, 'atc-geo', '.env'), 'PORT=3012\nHOST=0.0.0.0\nCUSTOM=mine\n');
    /** @type {string[][]} */ const calls = [];
    /** @type {string[]} */ const lines = [];
    const stack = new Stack({ root: ws, log: (l) => lines.push(l), exec: async (_cwd, argv) => { calls.push(argv); return { code: 0, out: argv[1] === 'jlist' ? '[]' : '' }; },
      fetch: /** @type {typeof fetch} */ (/** @type {unknown} */ (async () => new Response(null, { status: 200 }))), probePort: async () => false });
    assert.deepEqual([...stack.missingEnvKeys()], [['atc-geo', ['NEW_KNOB']]]);
    await stack.up({ readyTimeoutMs: 0 });
    const env = readFileSync(join(ws, 'atc-geo', '.env'), 'utf8');
    assert.match(env, /^CUSTOM=mine$/m, 'an existing key is untouched');
    assert.match(env, /^NEW_KNOB=42$/m, 'the missing key arrives with the .env.example value');
    assert.doesNotMatch(env, /COMMENTED/);
    assert.ok(lines.some((l) => l.includes('atc-geo: .env gained NEW_KNOB')));
    assert.deepEqual([...stack.missingEnvKeys()], [], 'a second up has nothing to write');
    assert.ok(calls.some((a) => a[1] === 'startOrRestart'), 'PM2 still starts the services');
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});
