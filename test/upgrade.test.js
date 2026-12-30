import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { TrustedProxiesError } from '../src/trusted-proxies.js';
import { Upgrade, UpgradeError } from '../src/upgrade.js';

const base = mkdtempSync(join(tmpdir(), 'atc-stack-upgrade-'));
after(() => rmSync(base, { recursive: true, force: true }));

const REPOS = [{ id: 'atc-service-core', remote: 'https://github.com/alitalipcalikoglu/atc-service-core.git' }, { id: 'atc-geo', remote: 'https://github.com/alitalipcalikoglu/atc-geo.git' }];
const MANIFEST = { schemaVersion: 1, release: '2.0.0', repositories: { 'atc-service-core': { tag: 'v2.0.0', commit: 'core-new' }, 'atc-geo': { tag: 'v2.0.0', commit: 'geo-new' } } };

/**
 * @param {string} name
 * @param {{ dirty?: string, heads?: Record<string, string>, notAncestor?: string, upOk?: boolean, manifestOnDisk?: boolean }} [o]
 */
function harness(name, { dirty, heads = {}, notAncestor, upOk = true, manifestOnDisk = false } = {}) {
  const root = join(base, name);
  const stackDir = join(root, 'atc-stack');
  mkdirSync(join(stackDir, 'installation-manifests'), { recursive: true });
  writeFileSync(join(stackDir, 'package.json'), '{}');
  if (manifestOnDisk) {
    writeFileSync(join(stackDir, 'installation-manifests', 'supported.json'), JSON.stringify({ schemaVersion: 1, release: '2.0.0' }));
    writeFileSync(join(stackDir, 'installation-manifests', 'v2.0.0.json'), JSON.stringify(MANIFEST));
  }
  for (const { id } of REPOS) { mkdirSync(join(root, id)); writeFileSync(join(root, id, 'package.json'), '{}'); }
  /** @type {string[]} */ const calls = [];
  /** @type {string[]} */ const lines = [];
  const id = (/** @type {string} */ cwd) => cwd.split('/').pop() ?? '';
  const exec = async (/** @type {string} */ cwd, /** @type {string[]} */ argv) => {
    calls.push(`${id(cwd)}: ${argv.join(' ')}`);
    const a = argv.join(' ');
    if (a === 'pm2 --version') return { code: 0, out: '5\n' };
    if (a === 'git rev-parse --abbrev-ref HEAD') return { code: 0, out: 'main\n' };
    if (a === 'git status --porcelain') return { code: 0, out: id(cwd) === dirty ? ' M src/x.js\n' : '' };
    if (a === 'git remote get-url origin') return { code: 0, out: `https://github.com/alitalipcalikoglu/${id(cwd)}.git\n` };
    if (a === 'git rev-parse HEAD') return { code: 0, out: `${heads[id(cwd)] ?? `${id(cwd)}-old`}\n` };
    if (a === 'git rev-parse origin/main') return { code: 0, out: `${id(cwd)}-main\n` };
    if (a === 'git rev-parse v2.0.0^{commit}') return { code: 0, out: 'stack-new\n' };
    if (a === 'git show origin/main:installation-manifests/supported.json') return { code: 0, out: JSON.stringify({ schemaVersion: 1, release: '2.0.0' }) };
    if (a === 'git show origin/main:installation-manifests/v2.0.0.json') return { code: 0, out: JSON.stringify(MANIFEST) };
    if (argv[1] === 'merge-base') return { code: id(cwd) === notAncestor ? 1 : 0, out: '' };
    return { code: 0, out: '' };
  };
  /** @type {string[][]} */ const reexecs = [];
  const stackCalls = /** @type {string[]} */ ([]);
  const stack = /** @type {any} */ ({
    backup: async () => { stackCalls.push('backup'); return { dir: join(root, 'backups', 'snap') }; },
    setup: async (/** @type {any} */ o) => { stackCalls.push(`setup ${JSON.stringify(o)}`); },
    up: async (/** @type {any} */ o) => { stackCalls.push(`up ${JSON.stringify(o)}`); return upOk ? { ok: true, failed: [], rows: [] } : { ok: false, failed: ['atc-geo'], rows: [{ id: 'atc-geo', url: '', ok: false }] }; },
    splitRunning: async () => false,
    matrix: async () => { stackCalls.push('matrix'); return []; },
  });
  const upgrade = new Upgrade({ root, stackDir, stack, exec, log: (l) => lines.push(l), repositories: REPOS, reexec: async (argv) => { reexecs.push(argv); return 0; } });
  return { upgrade, stack, calls, lines, reexecs, stackCalls, root };
}

test('phase 1: verifies, plans, backs up, fast-forwards only the stack checkout and re-executes the new code', async () => {
  const h = harness('phase1');
  const r = await h.upgrade.run({ splitWorkers: true, host: '10.0.0.5', local: false });
  assert.equal(r.code, 0);
  assert.deepEqual(r.plan, [{ id: 'atc-stack', from: 'atc-stack-old', to: 'stack-new' }, { id: 'atc-service-core', from: 'atc-service-core-old', to: 'core-new' }, { id: 'atc-geo', from: 'atc-geo-old', to: 'geo-new' }]);
  assert.deepEqual(h.stackCalls, ['backup'], 'phase 1 touches no service: setup and up belong to the new code');
  const merges = h.calls.filter((c) => c.includes('git merge '));
  assert.deepEqual(merges, ['atc-stack: git merge -q --ff-only stack-new'], 'only the stack moves in phase 1');
  assert.ok(h.calls.indexOf('atc-stack: git merge -q --ff-only stack-new') > h.calls.findIndex((c) => c.includes('git fetch')), 'fetch before merge');
  assert.ok(h.calls.some((c) => c === 'atc-stack: npm ci --no-audit --no-fund'));
  assert.deepEqual(h.reexecs, [['upgrade', '--continue', '--as-given', '--root', h.root, '--host', '10.0.0.5', '--public', '--split-workers', '--backup-dir', join(h.root, 'backups', 'snap')]]);
  const backupAt = h.lines.findIndex((l) => l.startsWith('snapshot before the upgrade'));
  assert.ok(backupAt >= 0 && h.lines.slice(0, backupAt).every((l) => !l.includes('fast-forward')), 'the snapshot is taken before anything moves');
});

test('phase 1 refuses a dirty repository before fetching, backing up or moving anything', async () => {
  const h = harness('dirty', { dirty: 'atc-geo' });
  await assert.rejects(h.upgrade.run(), (e) => e instanceof UpgradeError && /atc-geo has uncommitted changes: M src\/x\.js/.test(e.message));
  assert.deepEqual(h.stackCalls, []);
  assert.equal(h.calls.some((c) => /git (fetch|merge)|npm ci/.test(c)), false);
  assert.deepEqual(h.reexecs, []);
});

test('phase 1 refuses a repository that is ahead of or diverged from the target, after the plan and before the backup', async () => {
  const h = harness('ahead', { notAncestor: 'atc-geo' });
  await assert.rejects(h.upgrade.run(), /atc-geo is at atc-geo-old, which is not an ancestor of the target geo-new/);
  assert.deepEqual(h.stackCalls, [], 'no backup, nothing moved');
  assert.equal(h.calls.some((c) => c.includes('git merge ')), false);
});

test('dry run prints the plan and changes nothing; an up-to-date workspace does nothing either', async () => {
  const h = harness('dry');
  const r = await h.upgrade.run({ dryRun: true });
  assert.equal(r.plan.length, 3);
  assert.deepEqual(h.stackCalls, []);
  assert.equal(h.calls.some((c) => /git merge|npm ci/.test(c)), false);
  assert.deepEqual(h.reexecs, []);
  const same = harness('same', { heads: { 'atc-stack': 'stack-new', 'atc-service-core': 'core-new', 'atc-geo': 'geo-new' } });
  await same.upgrade.run();
  assert.deepEqual(same.stackCalls, []);
  assert.ok(same.lines.some((l) => l.startsWith('nothing to do')));
});

test('--ref main targets origin/main everywhere and forwards the ref to phase 2', async () => {
  const h = harness('dev');
  const r = await h.upgrade.run({ ref: 'main' });
  assert.deepEqual(r.plan.map((p) => p.to), ['atc-stack-main', 'atc-service-core-main', 'atc-geo-main']);
  assert.ok(h.reexecs[0].includes('--ref') && h.reexecs[0].includes('main'));
  await assert.rejects(h.upgrade.run({ ref: 'v1.0.0' }), /only the explicit development ref "main"/);
});

test('phase 2: reads the manifest the new checkout ships, fast-forwards every repository, then setup, up and matrix', async () => {
  const h = harness('phase2', { manifestOnDisk: true });
  const r = await h.upgrade.run({ continue: true, host: '10.0.0.5', local: false, splitWorkers: true, backupDir: '/b/snap' });
  assert.equal(r.phase, 2);
  assert.deepEqual(h.calls.filter((c) => c.includes('git merge ')), ['atc-service-core: git merge -q --ff-only core-new', 'atc-geo: git merge -q --ff-only geo-new']);
  assert.deepEqual(h.calls.filter((c) => c.includes('npm ci')).map((c) => c.split(':')[0]), ['atc-service-core', 'atc-geo']);
  assert.deepEqual(h.stackCalls, ['setup {"host":"10.0.0.5","local":false,"install":false}', 'up {"splitWorkers":true}', 'matrix']);
  assert.equal(h.reexecs.length, 0);
});

test('phase 2 stops when up reports a service down and names the snapshot to restore', async () => {
  const h = harness('phase2-down', { manifestOnDisk: true, upOk: false });
  await assert.rejects(h.upgrade.run({ continue: true, backupDir: '/b/snap' }), /upgrade stopped: not started: atc-geo.*npm run rollback -- \/b\/snap/);
  assert.equal(h.stackCalls.includes('matrix'), false);
});

test('phase 2: a proxy list setup cannot derive stops the upgrade and says how to finish it', async () => {
  const h = harness('phase2-hops', { manifestOnDisk: true });
  h.stack.setup = async () => { throw new TrustedProxiesError('In atc-gateway/.env set TRUSTED_PROXIES.'); };
  await assert.rejects(h.upgrade.run({ continue: true, host: '10.0.0.5', local: false, backupDir: '/b/snap' }),
    /atc-gateway\/\.env.*npm run upgrade -- --host 10\.0\.0\.5 --public.*npm run rollback -- \/b\/snap/s);
});
