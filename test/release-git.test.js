import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { SERVICES } from '../src/manifest.js';
import { Release } from '../src/release.js';

const base = mkdtempSync(join(tmpdir(), 'atc-release-git-'));
after(() => rmSync(base, { recursive: true, force: true }));

const CORE = 'atc-service-core';
const IDS = [CORE, 'atc-gateway'];
const REPOSITORIES = IDS.map((id) => ({ id, remote: `https://github.com/alitalipcalikoglu/${id}.git` }));

/**
 * Service-core, one service and the stack as checkouts of local bare remotes, at release 1.0.0. Git is real;
 * npm, docker and the install are not. After every push the remotes are checked: no `main` names a
 * tag that is not there.
 */
class ReleaseWorkspace {
  static #n = 0;

  root = join(base, `w${ReleaseWorkspace.#n += 1}`);

  /** @param {ReleaseWorkspace} [from] take over the state of another one instead of building it */
  constructor(from) {
    this.remotes = join(this.root, '.remotes');
    this.stackDir = join(this.root, 'atc-stack');
    this.ids = [...IDS, 'atc-stack'];
    /** Commands that changed something. @type {string[]} */ this.changes = [];
    /** @type {string[]} */ this.lines = [];
    /** Kill the run at this change, before or after it. @type {{ at: number, when: 'before'|'after' }|null} */ this.kill = null;
    mkdirSync(this.remotes, { recursive: true });
    if (from) {
      cpSync(from.root, this.root, { recursive: true });
      for (const id of this.ids) this.git(id, 'remote', 'set-url', 'origin', this.remote(id));
      return;
    }
    /** @type {Record<string, string>} */ const commits = {};
    for (const id of this.ids) {
      const dir = this.dir(id);
      mkdirSync(dir);
      this.#write(id, 'package.json', `${JSON.stringify({ name: id, version: '1.0.0', ...(id === CORE || id === 'atc-stack' ? {} : { dependencies: { '@atc-web/atc-service-core': `github:alitalipcalikoglu/atc-service-core#v1.0.0` } }) }, null, 2)}\n`);
      this.#write(id, 'package-lock.json', '{}\n');
      this.#write(id, '.gitignore', '.release/\n.env\nroutes.json\nservices.json\n');
      if (id === CORE) for (const f of ['README.md', 'VERSIONING.md']) this.#write(id, f, 'pin #v1.0.0\n');
      if (id === 'atc-stack') {
        this.#write(id, 'README.md', 'Supported release 1.0.0\n');
        this.#write(id, 'PROJECT_STATE.md', 'state\n');
        this.#write(id, 'installation-manifests/supported.json', JSON.stringify({ schemaVersion: 1, release: '1.0.0' }));
        this.#write(id, 'installation-manifests/v1.0.0.json', Release.manifest({ schemaVersion: 1, channel: 'release' }, '1.0.0', commits, REPOSITORIES));
        this.#write(id, 'releases/v1.0.0.md', 'old notes\n');
      }
      this.git(id, 'init', '-q', '-b', 'main');
      for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.test'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) this.git(id, 'config', k, v);
      this.git(id, 'add', '-A');
      this.git(id, 'commit', '-q', '-m', 'release: v1.0.0');
      this.git(id, 'tag', '-a', 'v1.0.0', '-m', 'Release v1.0.0');
      this.git(id, 'clone', '-q', '--bare', '.', this.remote(id));
      this.git(id, 'remote', 'add', 'origin', this.remote(id));
      commits[id] = this.git(id, 'rev-parse', 'HEAD');
    }
    for (const s of SERVICES) if (!IDS.includes(s.id)) mkdirSync(this.dir(s.id));
    for (const s of SERVICES) writeFileSync(join(this.dir(s.id), '.env'), `PORT=${s.port}\n`);
    this.#write('atc-stack', 'releases/v1.1.0.md', 'new notes\n');
    this.check();
  }

  /** @param {string} id */
  dir(id) { return join(this.root, id); }
  /** @param {string} id */
  remote(id) { return join(this.remotes, `${id}.git`); }

  /** @param {string} id @param {string} rel @param {string} text */
  #write(id, rel, text) {
    mkdirSync(join(this.dir(id), rel, '..'), { recursive: true });
    writeFileSync(join(this.dir(id), rel), text);
  }

  /** @param {string} id @param {...string} args */
  git(id, ...args) { return ReleaseWorkspace.#git(this.dir(id), args); }
  /** @param {string} id @param {...string} args */
  on(id, ...args) { return ReleaseWorkspace.#git(this.remote(id), args); }
  /** @param {string} cwd @param {string[]} args */
  static #git(cwd, args) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }

  /** @param {string} id @param {string} text */
  fix(id, text) {
    appendFileSync(join(this.dir(id), 'fix.js'), `${text}\n`);
    this.git(id, 'add', 'fix.js');
    this.git(id, 'commit', '-q', '-m', `fix: ${text}`);
  }

  /** What every `main` on the remotes names exists there. */
  check() {
    const tag = (/** @type {string} */ id, /** @type {string} */ name) => {
      try { return this.on(id, 'rev-parse', '-q', '--verify', `refs/tags/${name}^{commit}`); } catch { return null; }
    };
    const show = (/** @type {string} */ id, /** @type {string} */ path) => this.on(id, 'show', `main:${path}`);
    const pin = (/** @type {string} */ text) => /#(v[\d.]+\d)/.exec(text)?.[1] ?? '';
    assert.ok(tag(CORE, pin(show(CORE, 'README.md'))), `main of ${CORE} names ${pin(show(CORE, 'README.md'))}`);
    for (const id of IDS.slice(1)) assert.ok(tag(CORE, pin(show(id, 'package.json'))), `main of ${id} pins ${pin(show(id, 'package.json'))}`);
    const { release } = JSON.parse(show('atc-stack', 'installation-manifests/supported.json'));
    assert.ok(tag('atc-stack', `v${release}`), `main of atc-stack supports ${release}, which has no tag`);
    for (const [id, e] of Object.entries(JSON.parse(show('atc-stack', `installation-manifests/v${release}.json`)).repositories)) assert.equal(tag(id, e.tag), e.commit, `main of atc-stack names ${id} ${e.tag}`);
  }

  /** @type {import('../src/release.js').Exec} */
  exec = async (cwd, argv, opts) => {
    const change = argv[0] === 'git' && ['commit', 'push', 'tag', 'checkout', 'merge', 'branch'].includes(argv[1]) && !argv.includes('--list');
    const mine = change || (argv[0] === 'npm' && argv[1] === 'install');
    if (mine) this.changes.push(`${basename(cwd)}: ${argv.slice(0, 3).join(' ')}`);
    // Killed: nothing runs any more, no clean-up either.
    if (mine && this.kill?.at === this.changes.length && this.kill.when === 'before') return this.#die();
    const r = this.#run(cwd, argv, opts);
    if (argv[1] === 'push') this.check();
    if (mine && this.kill?.at === this.changes.length) return this.#die();
    return r;
  };

  /** @returns {Promise<never>} */
  #die() {
    this.died?.();
    return new Promise(() => {});
  }

  /** @param {string} cwd @param {string[]} argv @param {any} opts */
  #run(cwd, argv, opts) {
    const a = argv.join(' ');
    if (argv[0] === 'git') {
      const args = argv.slice(1).map((x) => { const m = /^https:\/\/github\.com\/alitalipcalikoglu\/(.*)\.git$/.exec(x); return m ? this.remote(m[1]) : x; });
      if (args[0] === 'clone') this.cloned = args.join(' ');
      try { return { code: 0, out: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (err) {
        const e = /** @type {any} */ (err);
        return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
      }
    }
    if (argv[0] === 'npm' && argv[1] === 'install') {
      const p = join(cwd, 'package.json');
      const pkg = JSON.parse(readFileSync(p, 'utf8'));
      if (argv[2].startsWith('@atc-web/')) pkg.dependencies['@atc-web/atc-service-core'] = argv[2].slice('@atc-web/atc-service-core@'.length);
      writeFileSync(p, `${JSON.stringify(pkg, null, 2)}\n`);
      writeFileSync(join(cwd, 'package-lock.json'), `${JSON.stringify({ version: pkg.version })}\n`);
    }
    if (a === 'npm test' || a.includes('clients:smoke') || a.includes('mcp:e2e')) return { code: 0, out: '# pass 7\n# fail 0\n' };
    if (argv[0] === 'docker' && argv[1] === 'inspect') return { code: 0, out: argv[3].includes('ExitCode') ? '0' : 'healthy/node' };
    if (argv[2] === 'install:all') return this.#installAll(cwd, argv.includes('--ref'));
    void opts;
    return { code: 0, out: '' };
  }

  /** What `install:all` does with the repositories: their `main` with `--ref main`, else the release the stack names. @param {string} stack @param {boolean} main */
  #installAll(stack, main) {
    const { release } = JSON.parse(readFileSync(join(stack, 'installation-manifests', 'supported.json'), 'utf8'));
    const again = existsSync(join(stack, '..', CORE));
    for (const id of again ? [] : IDS) {
      ReleaseWorkspace.#git(join(stack, '..'), ['clone', '-q', this.remote(id)]);
      if (!main) ReleaseWorkspace.#git(join(stack, '..', id), ['checkout', '-q', `v${release}`]);
    }
    return { code: 0, out: `repositories: ${again ? 0 : IDS.length} clone, ${again ? IDS.length : 0} reuse\nready:  20/20\n` };
  }

  release() {
    return new Release({ root: this.root, stackDir: this.stackDir, version: '1.1.0', exec: this.exec, log: (l) => this.lines.push(l), probePort: async () => false, repositories: REPOSITORIES });
  }

  /** Run a step that is killed at a change. @param {'prepare'|'publish'} step @param {{ at: number, when: 'before'|'after' }} kill @returns {Promise<boolean>} whether it was */
  async killed(step, kill) {
    this.changes.length = 0;
    this.kill = kill;
    const died = new Promise((resolve) => { this.died = () => resolve(true); });
    const r = await Promise.race([died, this.release()[step]().then(() => false)]);
    this.kill = null;
    return Boolean(r);
  }

  /** Every repository tagged, the stack's `main` on the evidence commit above its tag, no release branch left. */
  assertPublished() {
    this.check();
    for (const id of this.ids) assert.ok(this.on(id, 'rev-parse', 'v1.1.0^{commit}'));
    assert.equal(JSON.parse(this.on('atc-stack', 'show', 'main:installation-manifests/supported.json')).release, '1.1.0');
    assert.equal(this.on('atc-stack', 'log', '-2', '--format=%s', 'main'), 'docs: record v1.1.0 release evidence\nrelease: v1.1.0 candidate');
    assert.equal(this.on('atc-stack', 'rev-parse', 'v1.1.0^{commit}'), this.on('atc-stack', 'rev-parse', 'main~1'));
    assert.equal(this.on('atc-stack', 'branch', '--list', 'release/*'), '');
    for (const id of this.ids) {
      assert.equal(this.git(id, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
      assert.equal(this.git(id, 'rev-parse', 'HEAD'), this.on(id, 'rev-parse', 'main'), id);
      assert.equal(this.git(id, 'status', '--porcelain'), '');
    }
  }
}

test('prepare, verify, publish: main of every repository names only tags that exist, at any moment', async () => {
  const ws = new ReleaseWorkspace();
  const before = ws.on('atc-stack', 'rev-parse', 'main');
  await ws.release().prepare();
  assert.equal(ws.on('atc-stack', 'rev-parse', 'main'), before, 'the candidate is not on main');
  assert.equal(ws.on('atc-stack', 'rev-parse', 'release/v1.1.0'), ws.git('atc-stack', 'rev-parse', 'HEAD'));
  assert.equal(ws.on('atc-stack', 'tag'), 'v1.0.0');
  await ws.release().verify();
  assert.match(ws.cloned ?? '', /--branch release\/v1\.1\.0 .*atc-stack\.git/, 'the candidate is what gets installed');
  await ws.release().publish();
  assert.match(ws.cloned ?? '', /--branch main .*atc-stack\.git/);
  ws.assertPublished();
});

/**
 * Kill a step at each of its changes and run it again. Every change is killed when it is done but
 * nothing is recorded yet; those of the stack, whose `main` names every tag, also before they begin.
 * @param {ReleaseWorkspace} start @param {'prepare'|'publish'} step @param {(ws: ReleaseWorkspace, where: string) => void} verify
 */
async function killedEverywhere(start, step, verify) {
  const plain = new ReleaseWorkspace(start);
  await plain.release()[step]();
  const changes = [...plain.changes];
  assert.ok(changes.length >= 8, String(changes));
  for (const [i, change] of changes.entries()) {
    for (const when of /** @type {('before'|'after')[]} */ (change.startsWith('atc-stack') ? ['before', 'after'] : ['after'])) {
      const ws = new ReleaseWorkspace(start);
      const where = `${when} ${change} (${i + 1})`;
      assert.ok(await ws.killed(step, { at: i + 1, when }), where);
      ws.check();
      await ws.release()[step]().catch((err) => { throw new Error(`killed ${where}: ${err.message}`); });
      verify(ws, where);
      rmSync(ws.root, { recursive: true, force: true });
    }
  }
}

test('prepare can be killed at any change and is simply run again', async () => {
  await killedEverywhere(new ReleaseWorkspace(), 'prepare', (ws, where) => {
    assert.equal(ws.on('atc-stack', 'rev-parse', 'release/v1.1.0'), ws.git('atc-stack', 'rev-parse', 'HEAD'), where);
    const manifest = JSON.parse(ws.on('atc-stack', 'show', 'release/v1.1.0:installation-manifests/v1.1.0.json'));
    for (const id of IDS) assert.equal(ws.on(id, 'rev-parse', 'main'), manifest.repositories[id].commit, `${where}: ${id}`);
  });
});

test('publish can be killed at any change and is simply run again', async () => {
  const start = new ReleaseWorkspace();
  await start.release().prepare();
  const path = join(start.stackDir, '.release', 'v1.1.0.json');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  const verified = Object.fromEntries(start.ids.map((id) => [id, start.git(id, 'rev-parse', 'HEAD')]));
  writeFileSync(path, JSON.stringify({ ...state, steps: { ...state.steps, candidateInstall: {}, verified } }));
  await killedEverywhere(start, 'publish', (ws) => ws.assertPublished());
});

test('publish takes only the commits that were verified', async () => {
  const start = new ReleaseWorkspace();
  await start.release().prepare();
  await start.release().verify();
  // A fix in the stack; the new candidate is committed, then prepare is killed.
  start.fix('atc-stack', 'after verify');
  const plain = new ReleaseWorkspace(start);
  await plain.release().prepare();
  const at = plain.changes.findIndex((c) => /^atc-stack: git commit/.test(c)) + 1;
  assert.ok(at > 0, String(plain.changes));
  assert.ok(await start.killed('prepare', { at, when: 'after' }));
  await assert.rejects(start.release().publish(), /run release:verify 1\.1\.0 first/);
  start.check();

  // A record of another commit does not count, whatever else it says.
  await start.release().prepare();
  await start.release().verify();
  const path = join(start.stackDir, '.release', 'v1.1.0.json');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...state, steps: { ...state.steps, verified: { ...state.steps.verified, 'atc-gateway': '0'.repeat(40) } } }));
  await assert.rejects(start.release().publish(), /not what would be tagged: atc-gateway/);
  writeFileSync(path, JSON.stringify(state));
  await start.release().publish();
  start.assertPublished();
});

test('a tag the remote refuses takes main with it: neither arrives', async () => {
  for (const [id, step] of /** @type {[string, 'prepare'|'publish'][]} */ ([[CORE, 'prepare'], ['atc-stack', 'publish']])) {
    const ws = new ReleaseWorkspace();
    if (step === 'publish') { await ws.release().prepare(); await ws.release().verify(); }
    const main = ws.on(id, 'rev-parse', 'main');
    const hook = join(ws.remote(id), 'hooks', 'update');
    mkdirSync(join(hook, '..'), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\ncase "$1" in refs/tags/*) exit 1;; esac\n');
    chmodSync(hook, 0o755);
    await assert.rejects(ws.release()[step](), /git push .* failed/);
    assert.equal(ws.on(id, 'rev-parse', 'main'), main);
    rmSync(hook);
    await ws.release()[step]();
    ws.check();
  }
});

test('a late fix goes on: in a service, and in the stack on the release branch', async () => {
  const ws = new ReleaseWorkspace();
  await ws.release().prepare();
  ws.fix('atc-gateway', 'late');
  await assert.rejects(ws.release().prepare(), /atc-gateway is not in sync with origin\/main/, 'an unpushed commit that is not the release tool\'s own');
  ws.git('atc-gateway', 'push', '-q', 'origin', 'main');
  ws.fix('atc-stack', 'stack');
  await assert.rejects(ws.release().verify(), /is not the commit checked out here/);
  await ws.release().prepare();
  await ws.release().verify();
  ws.fix('atc-stack', 'after verify');
  await ws.release().prepare();
  await assert.rejects(ws.release().publish(), /run release:verify 1\.1\.0 first/);
  await ws.release().verify();
  await ws.release().publish();
  ws.assertPublished();
  assert.equal(ws.on('atc-gateway', 'show', 'v1.1.0:fix.js'), 'late');
  assert.equal(ws.on('atc-stack', 'show', 'v1.1.0:fix.js'), 'stack\nafter verify');
});

test('work on main of the stack since the candidate is never lost: each step says how to bring it in', async () => {
  const ws = new ReleaseWorkspace();
  await ws.release().prepare();
  await ws.release().verify();
  ws.git('atc-stack', 'checkout', '-q', 'main');
  ws.fix('atc-stack', 'meanwhile');
  ws.git('atc-stack', 'push', '-q', 'origin', 'main');
  await assert.rejects(ws.release().prepare(), /git checkout release\/v1\.1\.0.*git merge main/);
  await assert.rejects(ws.release().verify(), /is not on release\/v1\.1\.0/);
  await assert.rejects(ws.release().publish(), /git checkout release\/v1\.1\.0/);
  ws.git('atc-stack', 'checkout', '-q', 'release/v1.1.0');
  await assert.rejects(ws.release().publish(), /main of atc-stack has commits the candidate does not/);
  assert.equal(ws.on('atc-gateway', 'tag'), 'v1.0.0', 'refused before the first tag');
  await assert.rejects(ws.release().prepare(), /git merge origin\/main/);
  ws.git('atc-stack', 'merge', '-q', '--no-edit', 'origin/main');
  await ws.release().prepare();
  await ws.release().verify();
  await ws.release().publish();
  assert.equal(ws.on('atc-stack', 'show', 'v1.1.0:fix.js'), 'meanwhile');
  ws.check();
});
