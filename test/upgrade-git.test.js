import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { InstallMode } from '../src/install-mode.js';
import { SERVICES } from '../src/manifest.js';
import { GitWorkspace } from './fixtures/git-workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-upgrade-git-'));
after(() => rmSync(base, { recursive: true, force: true }));
const PUBLIC = { host: '10.9.8.7', local: false };

const edit = (/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) => {
  const path = join(root, id, '.env');
  const e = EnvFile.load(path);
  change(e);
  writeFileSync(path, e.toString());
};

/** The keys whose value differs, per service. @param {Record<string, string>} before @param {Record<string, string>} after_ */
const changedKeys = (before, after_) => SERVICES.flatMap(({ id }) => {
  const [a, b] = [before[id], after_[id]].map((text) => EnvFile.parse(text).toObject());
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => `${id} ${k}`);
});

for (const [name, argv] of /** @type {const} */ ([
  ['upgrade without flags', []],
  // A stack up to 1.46 starts the updated checkout with the defaults of its own command line.
  ['the second half, started by a stack of 1.46', ['--continue', '--host', '127.0.0.1']],
])) {
  test(`${name} keeps a --public installation as it is: only the intended keys change`, async () => {
    const ws = await GitWorkspace.create(base, { setup: PUBLIC });
    edit(ws.root, 'atc-search', (e) => e.set('HOST', '127.0.0.1'));
    await ws.stack.setup();
    // As 1.46 left it: no record of the mode, hop counts, a default this release moved, a knob it adds.
    edit(ws.root, 'atc-console', (e) => { e.lines = e.lines.filter((l) => !l.startsWith(InstallMode.MARK)); });
    for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); e.delete('TRUSTED_PROXIES').set('TRUST_PROXY_HOPS', '0'); });
    edit(ws.root, 'atc-notify', (e) => e.set('MAX_ATTEMPTS', '8').delete('SOFT_BOUNCE_WINDOW_DAYS'));
    if (argv.length) { ws.git('atc-stack', 'fetch', '-q', 'origin', 'main', '--tags'); ws.git('atc-stack', 'merge', '-q', '--ff-only', 'v1.1.0'); ws.ids.filter((id) => id !== 'atc-stack').forEach((id) => ws.git(id, 'fetch', '-q', 'origin', 'main', '--tags')); }
    const before = ws.envs();
    assert.equal(await ws.upgrade([...argv]), 0);
    assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
    assert.deepEqual(changedKeys(before, ws.envs()).sort(), [
      ...SERVICES.flatMap((s) => [`${s.id} TRUSTED_PROXIES`, `${s.id} TRUST_PROXY_HOPS`]),
      'atc-notify MAX_ATTEMPTS', 'atc-notify SOFT_BOUNCE_WINDOW_DAYS',
    ].sort());
    for (const next of ws.reexecs) for (const flag of ['--host', '--public', '--local']) assert.ok(!next.includes(flag), `${flag} was not typed`);
  });
}

test('upgrade passes on the mode the operator typed, through both processes', async () => {
  const ws = await GitWorkspace.create(base);
  await ws.upgrade(['--public', '--host', '10.9.8.7']);
  assert.deepEqual(InstallMode.read(ws.root), { ...PUBLIC, installed: true });
  const loopback = await GitWorkspace.create(base, { setup: PUBLIC });
  await loopback.upgrade(['--host', '127.0.0.1']);
  assert.deepEqual(InstallMode.read(loopback.root), { host: '127.0.0.1', local: false, installed: true }, 'typed, unlike the default 1.46 adds');
});

test('upgrade moves an installation made by install:all: detached release commits stay detached, at the new release', async () => {
  const ws = await GitWorkspace.create(base, { detached: true });
  assert.equal(await ws.upgrade(), 0);
  assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
  for (const id of ws.ids) assert.equal(ws.git(id, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', id);
  assert.equal(await ws.upgrade(), 0);
  assert.ok(ws.lines.some((l) => l.startsWith('nothing to do')));
});

test('upgrade fast-forwards main, and refuses what it would have to rewind or leave behind, before a change', async () => {
  const ws = await GitWorkspace.create(base);
  const refused = async (/** @type {RegExp} */ message, /** @type {string[]} */ argv = []) => {
    const [heads, envs] = [ws.heads(), ws.envs()];
    ws.calls.length = 0;
    await assert.rejects(ws.upgrade(argv), message);
    assert.deepEqual([ws.heads(), ws.envs()], [heads, envs]);
    assert.ok(!ws.calls.some((c) => c[0] === 'npm'));
    assert.equal(existsSync(join(ws.root, 'backups')), false);
  };
  writeFileSync(join(ws.dir('atc-geo'), 'CHANGES'), 'mine\n');
  await refused(/atc-geo has uncommitted changes/);
  ws.git('atc-geo', 'commit', '-qam', 'mine');
  await refused(/atc-geo is at .* not an ancestor of the target/);
  ws.git('atc-geo', 'checkout', '-q', '--detach');
  await refused(/atc-geo is at .* not an ancestor of the target/);
  await refused(/atc-geo is on a release commit, not on main/, ['--ref', 'main']);
  ws.git('atc-geo', 'checkout', '-q', '-b', 'feature', 'v1.0.0');
  await refused(/atc-geo is on branch feature/);
  ws.git('atc-geo', 'checkout', '-q', '-B', 'main', 'v1.0.0');
  assert.equal(await ws.upgrade(), 0);
  assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
  assert.equal(ws.git('atc-geo', 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

for (const [where, fails] of /** @type {const} */ ([['the stack checkout', 'atc-stack'], ['a service', 'atc-search']])) {
  for (const detached of [false, true]) {
    test(`an upgrade interrupted while ${where} installs dependencies continues with its first snapshot (${detached ? 'detached' : 'main'})`, async () => {
      const ws = await GitWorkspace.create(base, { detached });
      const real = ws.exec;
      let broken = true;
      ws.stack.splitRunning = async () => true;
      const ups = /** @type {any[]} */ ([]);
      ws.stack.up = async (o) => { ups.push(o); return { rows: [], failed: [], ok: true }; };
      ws.exec = async (cwd, argv, o) => (broken && argv[0] === 'npm' && cwd === ws.dir(fails) ? { code: 1, out: 'disk full' } : real(cwd, argv, o));
      await assert.rejects(ws.upgrade(), /disk full/);
      const snapshots = readdirSync(join(ws.root, 'backups'));
      assert.equal(snapshots.length, 1);
      assert.deepEqual(ups, []);

      broken = false;
      ws.stack.splitRunning = async () => false; // PM2 may have been emptied since
      /** @type {string[]} */ const installed = [];
      ws.exec = async (cwd, argv, o) => { if (argv[0] === 'npm') installed.push(basename(cwd)); return real(cwd, argv, o); };
      assert.equal(await ws.upgrade(), 0);
      assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
      assert.ok(installed.includes(fails), 'the failed installation is repeated');
      assert.ok(!installed.includes('atc-service-core') || fails === 'atc-stack', 'finished ones are not');
      assert.deepEqual(readdirSync(join(ws.root, 'backups')), snapshots, 'the state before the upgrade stays the one to go back to');
      assert.deepEqual(ups, [{ splitWorkers: true }], 'in the topology it had');
      assert.equal(await ws.upgrade(), 0);
      assert.ok(ws.lines.some((l) => l.startsWith('nothing to do')));
    });
  }
}

test('a trusted proxy the stack cannot translate stops the upgrade before a service moves; running it again finishes it', async () => {
  const ws = await GitWorkspace.create(base);
  edit(ws.root, 'atc-gateway', (e) => e.delete('TRUSTED_PROXIES').set('TRUST_PROXY_HOPS', '1'));
  const before = ws.envs();
  await assert.rejects(ws.upgrade(), /atc-gateway\/\.env.*npm run upgrade/s);
  assert.deepEqual(ws.envs(), before);
  assert.deepEqual({ ...ws.heads(), 'atc-stack': '' }, { ...ws.commits['1.0.0'], 'atc-stack': '' });
  edit(ws.root, 'atc-gateway', (e) => e.set('TRUSTED_PROXIES', '127.0.0.1'));
  assert.equal(await ws.upgrade(), 0);
  assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
});

test('an installation set up as local on another address is refused until its kind is said', async () => {
  const ws = await GitWorkspace.create(base);
  for (const s of SERVICES) edit(ws.root, s.id, (e) => e.set('HOST', '10.9.8.7'));
  await assert.rejects(ws.upgrade(), /upgrade refused; no service was changed.*--public/s);
  assert.deepEqual(ws.heads(), ws.commits['1.0.0']);
  assert.equal(await ws.upgrade(['--public']), 0);
  assert.deepEqual(InstallMode.exposed(ws.root), []);
});

test('the kept configuration is private to the owner', async () => {
  const ws = await GitWorkspace.create(base);
  const before = ws.envs();
  await ws.upgrade();
  const dir = join(ws.root, '.atc-upgrade');
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const s of SERVICES) {
    const path = join(dir, 'config', s.id, '.env');
    assert.equal(readFileSync(path, 'utf8'), before[s.id]);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  }
});
