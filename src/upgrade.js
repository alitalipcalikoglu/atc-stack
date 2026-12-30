import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Checkouts } from './checkouts.js';
import { Credentials } from './credentials.js';
import { InstallMode, InstallModeError } from './install-mode.js';
import { REPOSITORIES } from './repository-catalog.js';
import { SetupContext } from './setup-context.js';
import { Stack } from './stack.js';
import { TrustedProxies, TrustedProxiesError } from './trusted-proxies.js';
import { UpgradeJournal } from './upgrade-journal.js';

export class UpgradeError extends Error {}

/**
 * `stack upgrade`: move every repository of a running workspace to the supported release (or, with
 * `--ref main`, to the current `main` heads), then `setup`, `up` and the version matrix, with a
 * snapshot taken first so a bad rollout has a way back (`stack rollback <dir>`, see {@link Rollback}).
 *
 * Two phases, because the stack checkout is one of the repositories it moves: the code that is
 * running belongs to the old version and does not know services or manifests added later.
 * 1. The running (old) stack verifies every repository (present, clean, the official `origin`, on
 *    `main` or on a detached commit), fetches, takes the backup, moves *its own* checkout to the
 *    target and runs `npm ci` there, then re-executes `node bin/stack.js upgrade --continue …` from
 *    the new code.
 * 2. The new stack reads the now-current supported manifest, moves every other repository to its
 *    recorded commit (`--ref main`: to `origin/main`), runs `npm ci` in each, then `setup`, `up`
 *    (fails the upgrade when a service does not come up, naming the snapshot to go back to) and
 *    `status --matrix`.
 * A checkout on `main` is fast-forwarded. A detached one, as `install:all` leaves a release install,
 * is detached at the target; it must be an ancestor of it, so no commit is ever left behind. Nothing
 * is reset, stashed or rewound: a repository that is dirty, on another branch or ahead of the target
 * stops the upgrade before the backup is taken.
 *
 * Progress is kept in {@link UpgradeJournal}: an upgrade that was interrupted, or stopped on an
 * error, is continued by running it again, with the snapshot taken before anything moved.
 */
export class Upgrade {
  /**
   * @param {object} o
   * @param {string} o.root
   * @param {string} o.stackDir
   * @param {Stack} o.stack
   * @param {(cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe' }) => Promise<{ code: number, out: string }>} [o.exec]
   * @param {(line: string) => void} [o.log]
   * @param {readonly { id: string, remote: string }[]} [o.repositories]
   * @param {string} [o.stackRemote] The official remote of this checkout.
   * @param {(argv: string[]) => Promise<number>} [o.reexec] Runs `bin/stack.js` from the updated checkout; the real one spawns Node.
   */
  constructor({ root, stackDir, stack, exec = Stack.exec, log = (line) => console.log(line), repositories = REPOSITORIES, stackRemote = 'https://github.com/alitalipcalikoglu/atc-stack.git', reexec }) {
    this.stackRemote = stackRemote;
    this.root = root;
    this.stackDir = stackDir;
    this.stack = stack;
    this.journal = new UpgradeJournal({ root, stackDir });
    this.exec = exec;
    this.checkouts = new Checkouts({ root, stackDir, exec });
    this.log = log;
    this.repositories = repositories;
    this.reexec = reexec ?? ((argv) => Upgrade.spawnStack(stackDir, argv));
  }

  /**
   * @param {object} [o]
   * @param {string} [o.ref] `main` for development heads; undefined for the supported release.
   * @param {boolean} [o.dryRun] Print the plan (target per repository) and change nothing.
   * @param {boolean} [o.backup] Take a snapshot before moving anything (default true).
   * @param {boolean} [o.splitWorkers] Forwarded to `up`.
   * @param {string} [o.host] @param {boolean} [o.local] What the operator typed, handed to `setup` as
   *   it is; undefined keeps the installation's own ({@link InstallMode}).
   * @param {boolean} [o.asGiven] Phase 2: phase 1 passed on only what was typed. A stack up to 1.46
   *   always passes `--host`, its default included, and never says so.
   * @param {boolean} [o.continue] Phase 2, run by the re-executed new checkout; not for operators.
   * @param {string} [o.backupDir] Phase 2: the snapshot phase 1 wrote, named in the rollback hint.
   * @returns {Promise<{ phase: 1|2, code: number, plan: { id: string, from: string, to: string }[], backupDir?: string }>}
   */
  async run({ ref, dryRun = false, backup = true, splitWorkers = false, host, local, asGiven = false, continue: cont = false, backupDir } = {}) {
    if (ref !== undefined && ref !== 'main') throw new UpgradeError('only the explicit development ref "main" is supported; omit --ref for the supported release');
    const mode = ref === undefined ? 'release' : 'development';
    const typed = { host: cont && !asGiven && host === InstallMode.DEFAULT_HOST ? undefined : host, local };
    try {
      InstallMode.resolve(this.root, typed); // stops here, before a service moves, when setup would
    } catch (err) {
      if (!(err instanceof InstallModeError)) throw err;
      throw new UpgradeError(`upgrade refused; no service was changed or restarted. ${err.message}`);
    }
    if (cont) return this.#phase2({ mode, splitWorkers, typed, backupDir });

    const unfinished = this.#unfinished();
    if (!dryRun) this.journal.sweep();
    const detached = await this.#preflight(mode);
    const stackTarget = await this.#stackTarget(mode);
    const plan = [{ id: 'atc-stack', from: await this.checkouts.head('atc-stack'), to: stackTarget.commit }];
    for (const { id } of this.repositories) {
      const dir = join(this.root, id);
      await this.checkouts.fetch(id);
      plan.push({ id, from: await this.checkouts.head(id), to: stackTarget.repositories[id] ?? await this.checkouts.git(id, ['rev-parse', 'origin/main']) });
    }
    const to = Object.fromEntries(plan.map((p) => [p.id, p.to]));
    // The same targets: go on where it stopped. Others: a newer release came out, start over from here.
    const resumed = unfinished && Object.keys(to).every((id) => (unfinished.to[id] ?? to[id]) === to[id]) ? unfinished : null;
    this.log(`upgrade (${mode}${mode === 'release' ? ` ${stackTarget.release}` : ''}): ${plan.filter((p) => p.from !== p.to).length} of ${plan.length} repositories move${resumed ? '; continues the unfinished upgrade' : ''}`);
    for (const p of plan) this.log(`  ${p.id.padEnd(Stack.ID_WIDTH)} ${p.from === p.to ? 'unchanged' : `${p.from.slice(0, 12)} -> ${p.to.slice(0, 12)}`}`);
    if (dryRun) return { phase: 1, code: 0, plan };
    if (!resumed && plan.every((p) => p.from === p.to)) { this.log('nothing to do: every repository is already at the target'); return { phase: 1, code: 0, plan }; }
    for (const p of plan) await this.#assertFastForward(p);

    let state = resumed;
    if (state) {
      this.log(state.snapshot ? `snapshot before the upgrade: ${state.snapshot}, taken by the unfinished run` : 'the unfinished run took no snapshot (--no-backup)');
    } else {
      const snapshot = backup ? (await this.stack.backup()).dir : null;
      if (snapshot) this.log(`snapshot before the upgrade: ${snapshot} (way back: "stack rollback ${snapshot}")`);
      this.journal.remove(); // what an earlier upgrade kept
      state = { version: 1, kind: 'upgrade', snapshot, splitWorkers: splitWorkers || await this.stack.splitRunning(), from: Object.fromEntries(plan.map((p) => [p.id, p.from])), to, done: [], config: false, completed: false };
      this.journal.write(state);
    }
    await this.#move(state, plan[0], detached.has('atc-stack'));
    const argv = ['upgrade', '--continue', '--as-given', '--root', this.root, ...Upgrade.modeFlags(typed), ...(mode === 'development' ? ['--ref', 'main'] : []), ...(splitWorkers ? ['--split-workers'] : []), ...(state.snapshot ? ['--backup-dir', state.snapshot] : [])];
    const code = await this.reexec(argv);
    return { phase: 1, code, plan, backupDir: state.snapshot ?? undefined };
  }

  /** @param {{ mode: 'release'|'development', splitWorkers: boolean, typed: { host?: string, local?: boolean }, backupDir?: string }} o */
  async #phase2({ mode, splitWorkers, typed, backupDir }) {
    /** @type {Record<string, string>} */
    let targets = {};
    if (mode === 'release') {
      const supported = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', 'supported.json'), 'utf8')).release;
      const manifest = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', `v${supported}.json`), 'utf8'));
      targets = Object.fromEntries(Object.entries(manifest.repositories).map(([id, e]) => [id, /** @type {{ commit: string }} */ (e).commit]));
    }
    const plan = [];
    for (const { id } of this.repositories) {
      const dir = join(this.root, id);
      if (!existsSync(join(dir, 'package.json'))) throw new UpgradeError(`${id} is missing from the workspace; the new release needs it: clone github.com/alitalipcalikoglu/${id} next to the others and rerun`);
      const from = await this.checkouts.head(id);
      plan.push({ id, from, to: targets[id] ?? await this.checkouts.git(id, ['rev-parse', 'origin/main']) });
    }
    let state = this.#unfinished();
    if (!state) {
      // A stack up to 1.46 ran the first half: it moved its own checkout and kept no journal.
      const head = await this.checkouts.head('atc-stack');
      state = { version: 1, kind: 'upgrade', snapshot: backupDir ?? null, splitWorkers: splitWorkers || await this.stack.splitRunning(), from: Object.fromEntries(plan.map((p) => [p.id, p.from])), to: { 'atc-stack': head, ...Object.fromEntries(plan.map((p) => [p.id, p.to])) }, done: ['atc-stack'], config: false, completed: false };
      this.journal.write(state);
    }
    // Repositories the new release adds were unknown to the first half.
    for (const p of plan) { state.from[p.id] ??= p.from; state.to[p.id] ??= p.to; }
    const flags = [...(mode === 'development' ? ['--ref', 'main'] : []), ...Upgrade.modeFlags(typed)];
    const again = ` The upgrade is not finished: after fixing the cause run "${['npm run upgrade', ...(flags.length ? ['--', ...flags] : [])].join(' ')}" again, it continues here.${state.snapshot ? ` Or go back to the old release with "npm run rollback -- ${state.snapshot}".` : ''}`;
    try {
      // What setup would refuse is found here, while the old code of every service is still in place.
      if (InstallMode.read(this.root).installed) TrustedProxies.migrate(SetupContext.forInstallation(this.root, { run: () => { throw new Error('a check runs no commands'); } }));
    } catch (err) {
      if (!(err instanceof TrustedProxiesError)) throw err;
      throw new UpgradeError(`upgrade stopped before a service was changed; the running ones were not restarted. ${err.message}${again}`);
    }
    for (const p of plan) await this.#assertFastForward(p);
    for (const p of plan) await this.#move(state, p, await this.checkouts.branch(p.id) === null);
    if (!state.config) {
      this.journal.saveConfig('config');
      this.journal.saveConfig('written');
      state.config = true;
    } else state.edited = [...new Set([...state.edited ?? [], ...Credentials.edits(this.journal.reader('written'), this.journal.reader())])];
    this.journal.write(state);
    this.stack.onWrite = (path, text) => this.journal.record(path, text);
    this.log('setup');
    try {
      await this.stack.setup({ ...typed, install: false });
    } catch (err) {
      throw new UpgradeError(`upgrade stopped at setup; the running services were not restarted. ${err instanceof Error ? err.message : String(err)}${again}`, { cause: err });
    }
    this.log('up');
    const up = await this.stack.up({ splitWorkers: splitWorkers || state.splitWorkers });
    if (!up.ok) throw new UpgradeError(`upgrade stopped: ${[up.failed.length ? `not started: ${up.failed.join(', ')}` : '', `not ready: ${up.rows.filter((r) => !r.ok && !up.failed.includes(r.id)).map((r) => r.id).join(', ') || 'none'}`].filter(Boolean).join('; ')}. Inspect "pm2 logs <id>".${again}`);
    state.completed = true;
    this.journal.write(state);
    await this.stack.matrix();
    if (state.snapshot) this.log(`the configuration before the upgrade, with its secrets, is kept in ${this.journal.dir} for "npm run rollback -- ${state.snapshot}"; once you will not go back, remove it with "npm run upgrade -- --accept"`);
    this.log(`upgrade complete: ${Object.keys(state.to).filter((id) => state.from[id] !== undefined && state.from[id] !== state.to[id]).length} repositories moved, every service ready`);
    return { phase: /** @type {2} */ (2), code: 0, plan };
  }

  /** The operator will not go back: remove the configuration kept for a rollback. @returns {boolean} whether there was any */
  accept() {
    const state = this.#unfinished();
    if (state) throw new UpgradeError('the upgrade is not finished; run "npm run upgrade" again to continue it');
    if (!existsSync(this.journal.dir)) return false;
    this.journal.remove();
    return true;
  }

  /** The upgrade an earlier run left unfinished. An unfinished rollback has to be finished first. */
  #unfinished() {
    const state = this.journal.read();
    if (!state || state.completed) return null;
    if (state.kind === 'rollback') throw new UpgradeError(`a rollback is unfinished, so code and data may not fit each other; finish it first: "npm run rollback -- ${state.snapshot}"`);
    return state;
  }

  /**
   * Move one repository to its target and install its dependencies, unless an earlier run of this
   * upgrade already did both.
   * @param {import('./upgrade-journal.js').JournalState} state @param {{ id: string, from: string, to: string }} p @param {boolean} detached
   */
  async #move(state, p, detached) {
    if (state.done.includes(p.id) || (p.from === p.to && (state.from[p.id] ?? p.to) === p.to)) return;
    this.log(`${p.id}: ${p.from === p.to ? `at ${p.to.slice(0, 12)}, npm ci again` : `${detached ? 'checkout' : 'fast-forward to'} ${p.to.slice(0, 12)} and npm ci`}`);
    if (p.from !== p.to) await (detached ? this.checkouts.detach(p.id, p.to) : this.checkouts.git(p.id, ['merge', '-q', '--ff-only', p.to]));
    await this.checkouts.install(p.id);
    state.done.push(p.id);
    this.journal.write(state);
  }

  /** The mode as command line flags; nothing for what was not typed. @param {{ host?: string, local?: boolean }} typed */
  static modeFlags({ host, local }) {
    return [...(host === undefined ? [] : ['--host', host]), ...(local === undefined ? [] : [local ? '--local' : '--public'])];
  }

  /**
   * Every repository present, clean, pointing at the official remote, and on `main` or detached; PM2 available.
   * @param {'release'|'development'} mode
   * @returns {Promise<Set<string>>} the repositories whose head is detached
   */
  async #preflight(mode) {
    const pm2 = await this.exec(this.root, ['pm2', '--version'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    if (pm2.code !== 0) throw new UpgradeError('pm2 is not installed; "upgrade" restarts the services under PM2');
    /** @type {Set<string>} */ const detached = new Set();
    for (const { id, remote } of [...this.repositories, { id: 'atc-stack', remote: this.stackRemote }]) {
      const dir = this.checkouts.dir(id);
      if (!existsSync(join(dir, 'package.json'))) throw new UpgradeError(`${id} is missing from the workspace; run "install:all" for a fresh workspace`);
      const branch = await this.checkouts.branch(id);
      if (branch === null) {
        if (mode === 'development') throw new UpgradeError(`${id} is on a release commit, not on main; "--ref main" follows branches. Run "git checkout main" in every repository first, or omit --ref`);
        detached.add(id);
      } else if (branch !== 'main') throw new UpgradeError(`${id} is on branch ${branch}; upgrade moves main, or the detached release commit "install:all" checks out`);
      const dirty = await this.checkouts.changes(id);
      if (dirty.length) throw new UpgradeError(`${id} has uncommitted changes: ${dirty.join(', ')}; commit or discard them first`);
      const origin = await this.checkouts.git(id, ['remote', 'get-url', 'origin']);
      if (origin.replace(/\.git$/, '') !== remote.replace(/\.git$/, '')) throw new UpgradeError(`${id} origin is ${origin}, not the official ${remote}`);
    }
    return detached;
  }

  /**
   * The stack checkout's own target and, for a release, the commits the new supported manifest
   * records, read from the fetched remote so the plan is complete before anything moves.
   * @param {'release'|'development'} mode
   * @returns {Promise<{ commit: string, release: string|null, repositories: Record<string, string> }>}
   */
  async #stackTarget(mode) {
    await this.checkouts.fetch('atc-stack');
    if (mode === 'development') return { commit: await this.checkouts.git('atc-stack', ['rev-parse', 'origin/main']), release: null, repositories: {} };
    const supported = JSON.parse(await this.checkouts.git('atc-stack', ['show', 'origin/main:installation-manifests/supported.json'])).release;
    if (typeof supported !== 'string' || !/^\d+\.\d+\.\d+$/.test(supported)) throw new UpgradeError('the remote supported.json names no release');
    const manifest = JSON.parse(await this.checkouts.git('atc-stack', ['show', `origin/main:installation-manifests/v${supported}.json`]));
    const commit = await this.checkouts.git('atc-stack', ['rev-parse', `v${supported}^{commit}`]);
    return { commit, release: supported, repositories: Object.fromEntries(Object.entries(manifest.repositories).map(([id, e]) => [id, /** @type {{ commit: string }} */ (e).commit])) };
  }

  /** The target must contain HEAD, so nothing is ever rewound and no local commit is left behind. @param {{ id: string, from: string, to: string }} p */
  async #assertFastForward(p) {
    if (p.from === p.to) return;
    const r = await this.exec(this.checkouts.dir(p.id), ['git', 'merge-base', '--is-ancestor', p.from, p.to], { stdio: 'pipe' });
    if (r.code !== 0) throw new UpgradeError(`${p.id} is at ${p.from.slice(0, 12)}, which is not an ancestor of the target ${p.to.slice(0, 12)}; it is ahead of or diverged from the release and would have to be rewound. Nothing was changed.`);
  }

  /** Run `node bin/stack.js <argv>` from `stackDir` with inherited stdio and resolve with its exit code. @param {string} stackDir @param {string[]} argv */
  static spawnStack(stackDir, argv) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(stackDir, 'bin', 'stack.js'), ...argv], { cwd: stackDir, stdio: 'inherit' });
      child.on('error', reject);
      child.on('exit', (code) => resolve(code ?? 1));
    });
  }
}
