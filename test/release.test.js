import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Release, ReleaseError } from '../src/release.js';
import { REPOSITORIES } from '../src/repository-catalog.js';

const STACK = join(import.meta.dirname, '..');
const supported = JSON.parse(readFileSync(join(STACK, 'installation-manifests', 'supported.json'), 'utf8')).release;
const manifestText = readFileSync(join(STACK, 'installation-manifests', `v${supported}.json`), 'utf8');
const manifest = JSON.parse(manifestText);

test('manifest reproduces the committed descriptor byte for byte', () => {
  const commits = Object.fromEntries(Object.entries(manifest.repositories).map(([id, e]) => [id, /** @type {any} */ (e).commit]));
  const listed = Object.entries(manifest.repositories).map(([id, e]) => ({ id, remote: /** @type {any} */ (e).repository }));
  assert.equal(Release.manifest(manifest, supported, commits, listed), manifestText);
  const next = JSON.parse(Release.manifest(manifest, '9.9.9', commits, listed));
  assert.equal(next.release, '9.9.9');
  assert.ok(Object.values(next.repositories).every((e) => /** @type {any} */ (e).tag === 'v9.9.9'));
  assert.throws(() => Release.manifest(manifest, '9.9.9', {}, listed), ReleaseError);
});

test('manifest takes its entries from the repository catalog, so a new repository enters the next release', () => {
  const commits = Object.fromEntries(REPOSITORIES.map((r, i) => [r.id, String(i).padStart(40, 'a')]));
  const next = JSON.parse(Release.manifest(manifest, '9.9.9', commits));
  assert.deepEqual(Object.keys(next.repositories), REPOSITORIES.map((r) => r.id));
  const added = REPOSITORIES.find((r) => !(r.id in manifest.repositories));
  if (added) assert.deepEqual(next.repositories[added.id], { repository: added.remote, tag: 'v9.9.9', commit: commits[added.id] });
  assert.ok(REPOSITORIES.some((r) => r.id === 'atc-content') && REPOSITORIES.some((r) => r.id === 'atc-export') && REPOSITORIES.some((r) => r.id === 'atc-render'));
  assert.throws(() => Release.manifest(manifest, '9.9.9', { ...commits, 'atc-content': '' }), /no commit for atc-content/);
});

test('bumpJson changes only the top-level version and keeps formatting', () => {
  const text = '{\n  "name": "x",\n  "version": "1.2.3",\n  "dependencies": {\n    "y": "1.2.3"\n  }\n}\n';
  assert.equal(Release.bumpJson(text, '1.3.0'), text.replace('"version": "1.2.3"', '"version": "1.3.0"'));
  assert.throws(() => Release.bumpJson('{}', '1.0.0'), ReleaseError);
});

test('retag replaces whole version strings only', () => {
  assert.equal(Release.retag('at 1.15.0, not 11.15.0 or 1.15.01, `#v1.15.0`', '1.15.0', '1.16.0'), 'at 1.16.0, not 11.15.0 or 1.15.01, `#v1.16.0`');
  assert.equal(Release.retag('#v1.15.0 and v1.15.0', '#v1.15.0', '#v1.16.0'), '#v1.16.0 and v1.15.0');
  assert.equal(Release.retag('[`v1.15.0.json`](installation-manifests/v1.15.0.json) but 1.15.0.1 stays', '1.15.0', '1.16.0'), '[`v1.16.0.json`](installation-manifests/v1.16.0.json) but 1.15.0.1 stays');
});

test('passed reads node:test summaries and rejects failures', () => {
  assert.equal(Release.passed('ok 1\n# pass 12\n# fail 0\n'), 12);
  assert.throws(() => Release.passed('# pass 11\n# fail 1\n'), /1 test\(s\) failed/);
  assert.throws(() => Release.passed('no summary'), ReleaseError);
});

test('projectState rewrite is idempotent and moves every release reference', () => {
  const text = readFileSync(join(STACK, 'PROJECT_STATE.md'), 'utf8');
  const [, date = '', recorded = ''] = /Last source verification: (\d{4}-\d{2}-\d{2}) \(v([\d.]+)\)/.exec(text) ?? [];
  /** @type {Record<string, { commit: string }>} */
  const tags = {};
  for (const [, id, commit] of text.matchAll(/^\| (atc-[a-z-]+) \| [^|]+ \| `[0-9a-f]{40}` \| `v[\d.]+` → `([0-9a-f]{40})` \|/gm)) tags[id] = { commit };
  assert.equal(Object.keys(tags).length, 22);
  const once = Release.projectState(text, recorded, tags, date);
  assert.equal(Release.projectState(once, recorded, tags, date), once);
  assert.doesNotMatch(once, /Unreleased changes on main/, 'a release leaves no row claiming unreleased changes');
  const moved = Release.projectState(text, '9.9.9', tags, '2030-01-01');
  assert.equal((moved.match(/`v9\.9\.9`/g) ?? []).length, 22 + 3);
  assert.match(moved, /Last source verification: 2030-01-01 \(v9\.9\.9\)\./);
  assert.doesNotMatch(moved, new RegExp(`v${recorded.replaceAll('.', '\\.')}`));
});

test('evidence carries the matrix, tests and install results', () => {
  const tags = { 'atc-stack': { tagObject: 'a', commit: 'b' }, 'atc-service-core': { tagObject: 'c', commit: 'd' } };
  const state = { version: '9.9.9', previous: '9.9.8', tests: { 'atc-stack': 1 }, gated: {}, steps: { docker: 20, candidateInstall: { readiness: '20/20' }, defaultInstall: { readiness: '20/20' } } };
  const evidence = Release.evidence(state, tags, '2030-01-01');
  assert.deepEqual(evidence.releaseMatrix.map((e) => e.repo), ['atc-service-core', 'atc-stack']);
  assert.equal(evidence.publication.stackTagCommit, 'b');
  assert.equal(evidence.supersedes, '9.9.8');
  assert.match(evidence.tests.docker, /^20\/20 /);
});

test('prepare refuses to start without release notes or on a dirty workspace, and never pushes then', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atc-release-'));
  try {
    const stackDir = join(root, 'atc-stack');
    mkdirSync(join(stackDir, 'installation-manifests'), { recursive: true });
    mkdirSync(join(stackDir, 'releases'));
    writeFileSync(join(stackDir, 'installation-manifests', 'supported.json'), JSON.stringify({ schemaVersion: 1, release: '1.0.0' }));
    /** @type {string[][]} */
    const calls = [];
    const exec = async (/** @type {string} */ cwd, /** @type {string[]} */ argv) => {
      calls.push(argv);
      if (argv[1] === 'rev-parse') return { code: 0, out: 'main\n' };
      if (argv[1] === 'rev-list') return { code: 0, out: '0\n' };
      if (argv[1] === 'status') return { code: 0, out: cwd.endsWith('atc-gateway') ? ' M package.json\n' : '' };
      return { code: 0, out: '' };
    };
    const release = new Release({ root, stackDir, version: '1.1.0', exec, log: () => {} });
    await assert.rejects(release.prepare(), /write the release notes first/);
    writeFileSync(join(stackDir, 'releases', 'v1.1.0.md'), '# notes\n');
    for (const id of ['atc-service-core', 'atc-gateway']) mkdirSync(join(root, id));
    await assert.rejects(release.prepare(), /atc-gateway has uncommitted changes: M package.json/);
    assert.equal(calls.some((argv) => argv.includes('push') || argv.includes('tag')), false);
    assert.throws(() => new Release({ root, stackDir, version: 'v1.1', exec }), ReleaseError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('greater orders semantic versions numerically, not as text', () => {
  assert.equal(Release.greater('1.35.0', '1.34.0'), true);
  assert.equal(Release.greater('1.9.0', '1.34.0'), false);
  assert.equal(Release.greater('2.0.0', '1.34.0'), true);
  assert.equal(Release.greater('1.34.0', '1.34.0'), false);
});

test('busyPorts names every listening service port, not just the console', async () => {
  assert.deepEqual(await Release.busyPorts(async (_h, port) => port === 3000 || port === 3012), ['3000 (atc-gateway)', '3012 (atc-geo)']);
  assert.deepEqual(await Release.busyPorts(async () => false), []);
});

/**
 * A fake workspace for `prepare`: every catalog repository plus the stack with a package.json at
 * 1.0.0, the docs `prepare` retags, the 1.0.0 manifest and the 1.1.0 release notes. `exec` answers
 * git and npm from a table; `failTests` names repositories whose n-th `npm test` fails.
 * `diffs`: what `git diff --name-only HEAD` prints per repository after the bump (default: the two
 * files the bump writes); `subjects`/`heads`: last commit subject and HEAD sha per repository;
 * `history`: the previous manifest is gone from the working tree and only `git show` has it.
 * @param {{ failTests?: Record<string, number>, diffs?: Record<string, string>, subjects?: Record<string, string>, heads?: Record<string, string>, history?: boolean, remoteTag?: string }} [o]
 */
function prepareHarness({ failTests = {}, diffs = {}, subjects = {}, heads = {}, history = false, remoteTag = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'atc-release-prepare-'));
  const stackDir = join(root, 'atc-stack');
  mkdirSync(join(stackDir, 'installation-manifests'), { recursive: true });
  mkdirSync(join(stackDir, 'releases'));
  mkdirSync(join(stackDir, 'docs'));
  writeFileSync(join(stackDir, 'package.json'), '{\n  "version": "1.0.0"\n}\n');
  writeFileSync(join(stackDir, 'README.md'), 'supported release 1.0.0\n');
  writeFileSync(join(stackDir, 'installation-manifests', 'supported.json'), JSON.stringify({ schemaVersion: 1, release: '1.0.0' }));
  const previous = { schemaVersion: 1, channel: 'release', release: '1.0.0', repositories: Object.fromEntries(REPOSITORIES.map((r) => [r.id, { repository: r.remote, tag: 'v1.0.0', commit: 'c'.repeat(40) }])) };
  const previousText = `${JSON.stringify(previous, null, 2)}\n`;
  if (!history) writeFileSync(join(stackDir, 'installation-manifests', 'v1.0.0.json'), previousText);
  writeFileSync(join(stackDir, 'releases', 'v1.1.0.md'), '# notes\n');
  for (const { id } of REPOSITORIES) {
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, 'package.json'), `{\n  "version": "1.0.0"${id === 'atc-service-core' ? '' : ',\n  "dependencies": { "@atc-web/atc-service-core": "github:alitalipcalikoglu/atc-service-core#v1.0.0" }'}\n}\n`);
    if (id === 'atc-service-core') { writeFileSync(join(root, id, 'README.md'), 'pin #v1.0.0\n'); writeFileSync(join(root, id, 'VERSIONING.md'), '#v1.0.0\n'); }
  }
  /** @type {{ cwd: string, argv: string[] }[]} */
  const calls = [];
  /** @type {Record<string, number>} */
  const testRuns = {};
  /** Repositories whose tag was pushed. @type {Set<string>} */
  const pushed = new Set();
  const exec = async (/** @type {string} */ cwd, /** @type {string[]} */ argv) => {
    calls.push({ cwd, argv });
    const id = cwd.split('/').pop() ?? '';
    const a = argv.join(' ');
    if (a === 'git rev-parse --abbrev-ref HEAD') return { code: 0, out: 'main\n' };
    if (a === 'git status --porcelain') return { code: 0, out: '' };
    if (a === 'git log -1 --format=%s') return { code: 0, out: `${subjects[id] ?? 'something else'}\n` };
    if (a === 'git rev-parse HEAD') return { code: 0, out: `${heads[id] ?? 'd'.repeat(40)}\n` };
    if (a === 'git diff --name-only HEAD') return { code: 0, out: diffs[id] ?? 'package.json\npackage-lock.json\n' };
    if (a === 'git rev-list -n 1 HEAD -- installation-manifests/v1.0.0.json') return { code: 0, out: 'abc123\n' };
    if (a === 'git show abc123:installation-manifests/v1.0.0.json') return { code: 128, out: 'fatal: path does not exist' };
    if (a === 'git show abc123^:installation-manifests/v1.0.0.json') return { code: 0, out: previousText };
    if (a === 'git rev-list --count HEAD..origin/main') return { code: 0, out: '0\n' };
    if (argv[1] === 'ls-remote' && argv[3].startsWith('refs/tags/')) {
      const tagged = pushed.has(id) ? heads[id] ?? 'd'.repeat(40) : id === 'atc-service-core' ? remoteTag : '';
      return { code: 0, out: tagged ? `${tagged}\trefs/tags/v1.1.0^{}\n` : '' };
    }
    if (argv[1] === 'push' && argv.includes('refs/tags/v1.1.0')) pushed.add(id);
    if (a === 'npm test') {
      testRuns[id] = (testRuns[id] ?? 0) + 1;
      if (failTests[id] === testRuns[id]) return { code: 1, out: '# pass 3\n# fail 1\n' };
      return { code: 0, out: '# pass 7\n# fail 0\n' };
    }
    return { code: 0, out: '' };
  };
  const release = new Release({ root, stackDir, version: '1.1.0', exec, log: () => {} });
  const irreversible = () => calls.filter((c) => c.argv[0] === 'git' && ['push', 'tag', 'commit'].includes(c.argv[1]));
  return { root, stackDir, release, calls, irreversible, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('prepare refuses a version that is not newer than the supported release', async () => {
  const h = prepareHarness();
  try {
    const older = new Release({ root: h.root, stackDir: h.stackDir, version: '0.9.0', exec: async () => ({ code: 0, out: '' }), log: () => {} });
    writeFileSync(join(h.stackDir, 'releases', 'v0.9.0.md'), '# notes\n');
    await assert.rejects(older.prepare(), /0\.9\.0 is not newer than the supported release 1\.0\.0/);
  } finally {
    h.cleanup();
  }
});

test('prepare gates every repository before the first commit, tag or push; a failing gate leaves nothing bumped and nothing pushed', async () => {
  const h = prepareHarness({ failTests: { 'atc-geo': 1 } });
  try {
    await assert.rejects(h.release.prepare(), /npm test failed in .*atc-geo/);
    assert.deepEqual(h.irreversible(), [], 'no commit, tag or push before every gate passed');
    for (const { id } of REPOSITORIES) assert.match(readFileSync(join(h.root, id, 'package.json'), 'utf8'), /"version": "1\.0\.0"/, `${id} is not bumped`);
    assert.match(readFileSync(join(h.stackDir, 'package.json'), 'utf8'), /"version": "1\.0\.0"/);
    const npmInstalls = h.calls.filter((c) => c.argv[0] === 'npm' && c.argv[1] === 'install');
    assert.deepEqual(npmInstalls, [], 'no lockfile or pin changes before the gates');
  } finally {
    h.cleanup();
  }
});

test('prepare: with every gate green, the core tag is the first irreversible step and it comes after the last pre-gate test run, the stack suite runs with STACK_INTEGRATION=1 and is audited', async () => {
  const h = prepareHarness();
  try {
    const state = await h.release.prepare();
    assert.deepEqual(Object.keys(state.gated).sort(), [...REPOSITORIES.map((r) => r.id), 'atc-stack'].sort(), 'every repository has a recorded gate sha');
    assert.equal(state.steps.prepared, true);
    const firstIrreversible = h.calls.findIndex((c) => c.argv[0] === 'git' && ['push', 'tag', 'commit'].includes(c.argv[1]));
    assert.ok(firstIrreversible > 0);
    const pregateTests = h.calls.map((c, i) => ({ c, i })).filter(({ c }) => c.argv.join(' ') === 'npm test').slice(0, REPOSITORIES.length + 1);
    assert.equal(pregateTests.length, REPOSITORIES.length + 1, 'every repository and the stack are tested before anything irreversible');
    assert.ok(pregateTests.every(({ i }) => i < firstIrreversible), 'all pre-gate test runs precede the first commit');
    assert.equal(new Set(pregateTests.map(({ c }) => c.cwd)).size, REPOSITORIES.length + 1);
    const first = h.calls[firstIrreversible];
    assert.ok(first.cwd.endsWith('atc-service-core') && first.argv[1] === 'commit', `the first irreversible step is the core commit, got ${first.argv.join(' ')} in ${first.cwd}`);
    const stackAudits = h.calls.filter((c) => c.cwd === h.stackDir && c.argv.join(' ') === 'npm audit --omit=dev');
    assert.equal(stackAudits.length, 1, 'the stack is audited once, in the pre-gate');
    for (const { id } of REPOSITORIES) assert.match(readFileSync(join(h.root, id, 'package.json'), 'utf8'), /"version": "1\.1\.0"/, `${id} bumped`);
    assert.ok(existsSync(join(h.stackDir, 'installation-manifests', 'v1.1.0.json')));
  } finally {
    h.cleanup();
  }
});

test('prepare: a gate that fails after the bump resets that repository so the step can be run again', async () => {
  const h = prepareHarness({ failTests: { 'atc-geo': 2 }, diffs: { 'atc-geo': 'package.json\nsrc/changed-by-bump.js\n' } });
  try {
    await assert.rejects(h.release.prepare(), /npm test failed in .*atc-geo/);
    const geo = join(h.root, 'atc-geo');
    const resets = h.calls.filter((c) => c.cwd === geo && c.argv.join(' ') === 'git reset -q --hard HEAD');
    assert.equal(resets.length, 1, 'the failed repository is reset to HEAD');
    assert.equal(h.calls.some((c) => c.cwd === geo && c.argv[1] === 'commit'), false, 'the failed repository is not committed');
    assert.ok(h.calls.some((c) => c.cwd.endsWith('atc-service-core') && c.argv[1] === 'tag'), 'the core tag is already out: that is the one step the service pins force before the service gates');
  } finally {
    h.cleanup();
  }
});

test('prepare: the post-bump gate is skipped when the bump touched only package.json and the lockfile, and runs when anything else changed', async () => {
  const h = prepareHarness({ diffs: { 'atc-geo': 'package.json\nsrc/x.js\n' } });
  try {
    await h.release.prepare();
    const tests = (/** @type {string} */ id) => h.calls.filter((c) => c.cwd.endsWith(`/${id}`) && c.argv.join(' ') === 'npm test').length;
    assert.equal(tests('atc-geo'), 2, 'pre-gate plus the post-bump gate for the repository the bump changed beyond the two files');
    assert.equal(tests('atc-notify'), 1, 'one gate per repository when only the version and pin changed');
    assert.equal(tests('atc-service-core'), 1);
    assert.equal(tests('atc-stack'), 2, 'the stack gates again after the candidate files are written');
  } finally {
    h.cleanup();
  }
});

test('prepare: a rerun gates only the repositories whose HEAD moved since their recorded gate', async () => {
  const h = prepareHarness();
  try {
    const first = await h.release.prepare();
    h.calls.length = 0;
    // atc-geo got a fix commit after the first run; everything else is still at its gated sha.
    const fixed = 'e'.repeat(40);
    const again = new Release({ root: h.root, stackDir: h.stackDir, version: '1.1.0', exec: async (cwd, argv) => {
      h.calls.push({ cwd, argv });
      const a = argv.join(' ');
      if (a === 'git rev-parse HEAD') return { code: 0, out: `${cwd.endsWith('/atc-geo') ? fixed : 'd'.repeat(40)}\n` };
      if (a === 'git log -1 --format=%s') return { code: 0, out: `${cwd.endsWith('/atc-geo') ? 'fix: late' : cwd === h.stackDir ? 'release: v1.1.0 candidate' : 'release: v1.1.0'}\n` };
      if (a === 'git rev-parse --abbrev-ref HEAD') return { code: 0, out: 'main\n' };
      if (a === 'git rev-list --count HEAD..origin/main') return { code: 0, out: '0\n' };
      if (a === 'npm test') return { code: 0, out: '# pass 1\n# fail 0\n' };
      return { code: 0, out: '' };
    }, log: () => {} });
    // The first run bumped the fake package.json files; the first state file says everything is gated.
    const state = JSON.parse(readFileSync(join(h.stackDir, '.release', 'v1.1.0.json'), 'utf8'));
    assert.deepEqual(Object.keys(state.gated).length, REPOSITORIES.length + 1);
    await again.prepare().catch(() => null);
    const tested = h.calls.filter((c) => c.argv.join(' ') === 'npm test').map((c) => c.cwd.split('/').pop());
    assert.deepEqual(tested.filter((id) => id !== 'atc-geo' && id !== 'atc-stack'), [], 'unchanged repositories are not gated again');
    assert.ok(tested.includes('atc-geo'), 'the repository with a fix is gated again');
    assert.equal(first.steps.prepared, true);
  } finally {
    h.cleanup();
  }
});

test('prepare: a service already at the version whose last commit is a fix gets a new release commit, empty if need be', async () => {
  const h = prepareHarness({ subjects: { 'atc-geo': 'fix: late' } });
  try {
    for (const { id } of REPOSITORIES) writeFileSync(join(h.root, id, 'package.json'), readFileSync(join(h.root, id, 'package.json'), 'utf8').replace('1.0.0"', '1.1.0"'));
    await h.release.prepare();
    const commits = h.calls.filter((c) => c.cwd.endsWith('/atc-geo') && c.argv[1] === 'commit');
    assert.equal(commits.length, 1);
    assert.deepEqual(commits[0].argv, ['git', 'commit', '-q', '--allow-empty', '-m', 'release: v1.1.0']);
  } finally {
    h.cleanup();
  }
});

test('prepare: the previous manifest is read from git history when the working tree no longer has it', async () => {
  const h = prepareHarness({ history: true });
  try {
    await h.release.prepare();
    const next = JSON.parse(readFileSync(join(h.stackDir, 'installation-manifests', 'v1.1.0.json'), 'utf8'));
    assert.equal(next.release, '1.1.0');
    assert.equal(next.channel, 'release', 'the shape comes from the manifest recovered out of history');
    assert.ok(h.calls.some((c) => c.argv.join(' ') === 'git show abc123^:installation-manifests/v1.0.0.json'));
  } finally {
    h.cleanup();
  }
});

test('prepare: a fix on service-core after its tag is refused because tags never move', async () => {
  const h = prepareHarness({ remoteTag: 'a'.repeat(40) });
  try {
    await assert.rejects(h.release.prepare(), /already tagged on a{40} and HEAD has moved/);
    assert.deepEqual(h.irreversible(), []);
  } finally {
    h.cleanup();
  }
});
