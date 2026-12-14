import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  mkdirSync(snapshot, { recursive: true });
  writeFileSync(join(snapshot, 'manifest.json'), JSON.stringify({ manifestVersion: 1, entries: [{ service: 'atc-geo', kind: 'db', path: 'data/geo.db' }, { service: 'atc-notify', kind: 'db', path: 'data/notify.db' }] }));
  const { stack, calls } = harness({ busy: [3012] });
  const origin = Stack.PORT_CLOSE_WAIT_MS;
  Stack.PORT_CLOSE_WAIT_MS = 300;
  try {
    await assert.rejects(stack.restore(snapshot), /restore refused, nothing was changed: atc-geo still listens on 127\.0\.0\.1:3012/);
  } finally {
    Stack.PORT_CLOSE_WAIT_MS = origin;
  }
  const stops = calls.filter((a) => a[1] === 'stop').map((a) => a[2]);
  assert.deepEqual(stops, ['atc-geo', 'atc-notify', 'atc-notify-api', 'atc-notify-worker'], 'both topologies of a split-capable service are stopped');
  assert.deepEqual(calls.filter((a) => a[1] === 'start').map((a) => a[2]), stops, 'everything stopped is started again before the refusal is reported');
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
