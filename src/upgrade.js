import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InstallMode } from './install-mode.js';
import { TrustedProxiesError } from './trusted-proxies.js';
import { REPOSITORIES } from './repository-catalog.js';
import { Stack } from './stack.js';

export class UpgradeError extends Error {}

/**
 * `stack upgrade`: move every repository of a running workspace to the supported release (or, with
 * `--ref main`, to the current `main` heads), then `setup`, `up` and the version matrix, with a
 * snapshot taken first so a bad rollout has a rollback path (`stack restore <dir>`).
 *
 * Two phases, because the stack checkout is one of the repositories it moves: the code that is
 * running belongs to the old version and does not know services or manifests added later.
 * 1. The running (old) stack verifies every repository (present, on `main`, clean, the official
 *    `origin`), fetches, takes the backup, fast-forwards *its own* checkout to the target and runs
 *    `npm ci` there, then re-executes `node bin/stack.js upgrade --continue …` from the new code.
 * 2. The new stack reads the now-current supported manifest, fast-forwards every other repository
 *    to its recorded commit (`--ref main`: to `origin/main`), runs `npm ci` in each, then `setup`,
 *    `up` (fails the upgrade when a service does not come up, naming the snapshot to restore) and
 *    `status --matrix`.
 * Nothing is ever reset, stashed or force-moved: a repository that is dirty, off `main` or ahead of
 * the target stops the upgrade before the backup is taken. Fast-forward only.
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
    this.exec = exec;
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
    InstallMode.resolve(this.root, typed); // stops here, before anything moves, when setup would
    if (cont) return this.#phase2({ mode, splitWorkers, typed, backupDir });

    await this.#preflight();
    const stackTarget = await this.#stackTarget(mode);
    const plan = [{ id: 'atc-stack', from: await this.#git(this.stackDir, ['rev-parse', 'HEAD']), to: stackTarget.commit }];
    for (const { id } of this.repositories) {
      const dir = join(this.root, id);
      await this.#git(dir, ['fetch', '-q', 'origin', 'main', '--tags']);
      plan.push({ id, from: await this.#git(dir, ['rev-parse', 'HEAD']), to: stackTarget.repositories[id] ?? await this.#git(dir, ['rev-parse', 'origin/main']) });
    }
    this.log(`upgrade (${mode}${mode === 'release' ? ` ${stackTarget.release}` : ''}): ${plan.filter((p) => p.from !== p.to).length} of ${plan.length} repositories move`);
    for (const p of plan) this.log(`  ${p.id.padEnd(Stack.ID_WIDTH)} ${p.from === p.to ? 'unchanged' : `${p.from.slice(0, 12)} -> ${p.to.slice(0, 12)}`}`);
    if (dryRun) return { phase: 1, code: 0, plan };
    if (plan.every((p) => p.from === p.to)) { this.log('nothing to do: every repository is already at the target'); return { phase: 1, code: 0, plan }; }
    for (const p of plan) await this.#assertFastForward(p.id === 'atc-stack' ? this.stackDir : join(this.root, p.id), p);

    let written;
    if (backup) {
      written = (await this.stack.backup()).dir;
      this.log(`snapshot before the upgrade: ${written} (rollback: "stack restore ${written}")`);
    }
    if (plan[0].from !== plan[0].to) {
      this.log(`atc-stack: fast-forward to ${plan[0].to.slice(0, 12)} and npm ci`);
      await this.#run(this.stackDir, ['git', 'merge', '-q', '--ff-only', plan[0].to]);
      await this.#run(this.stackDir, ['npm', 'ci', '--no-audit', '--no-fund']);
    }
    const argv = ['upgrade', '--continue', '--as-given', '--root', this.root, ...Upgrade.modeFlags(typed), ...(mode === 'development' ? ['--ref', 'main'] : []), ...(splitWorkers ? ['--split-workers'] : []), ...(written ? ['--backup-dir', written] : [])];
    const code = await this.reexec(argv);
    return { phase: 1, code, plan, backupDir: written };
  }

  /** @param {{ mode: 'release'|'development', splitWorkers: boolean, typed: { host?: string, local?: boolean }, backupDir?: string }} o */
  async #phase2({ mode, splitWorkers, typed, backupDir }) {
    const rollback = backupDir ? ` Roll back with "stack restore ${backupDir}" after fixing the cause.` : '';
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
      const from = await this.#git(dir, ['rev-parse', 'HEAD']);
      const to = targets[id] ?? await this.#git(dir, ['rev-parse', 'origin/main']);
      plan.push({ id, from, to });
      if (from === to) continue;
      await this.#assertFastForward(dir, { id, from, to });
      this.log(`${id}: fast-forward to ${to.slice(0, 12)} and npm ci`);
      await this.#run(dir, ['git', 'merge', '-q', '--ff-only', to]);
      await this.#run(dir, ['npm', 'ci', '--no-audit', '--no-fund']);
    }
    this.log('setup');
    try {
      await this.stack.setup({ ...typed, install: false });
    } catch (err) {
      if (!(err instanceof TrustedProxiesError)) throw err;
      const flags = Upgrade.modeFlags(typed);
      // Rerunning "upgrade" would find every repository at its target and do nothing.
      throw new UpgradeError(`upgrade stopped before setup wrote anything; the running services were not restarted. ${err.message} Then run "${['npm run setup', ...(flags.length ? ['--', ...flags] : [])].join(' ')}" and "npm run up".${rollback}`);
    }
    this.log('up');
    const up = await this.stack.up({ splitWorkers });
    if (!up.ok) throw new UpgradeError(`upgrade stopped: ${[up.failed.length ? `not started: ${up.failed.join(', ')}` : '', `not ready: ${up.rows.filter((r) => !r.ok && !up.failed.includes(r.id)).map((r) => r.id).join(', ') || 'none'}`].filter(Boolean).join('; ')}. Inspect "pm2 logs <id>".${rollback}`);
    await this.stack.matrix();
    this.log(`upgrade complete: ${plan.filter((p) => p.from !== p.to).length} repositories moved, every service ready`);
    return { phase: /** @type {2} */ (2), code: 0, plan };
  }

  /** The mode as command line flags; nothing for what was not typed. @param {{ host?: string, local?: boolean }} typed */
  static modeFlags({ host, local }) {
    return [...(host === undefined ? [] : ['--host', host]), ...(local === undefined ? [] : [local ? '--local' : '--public'])];
  }

  /** Every repository present, on `main`, clean and pointing at the official remote; PM2 available. */
  async #preflight() {
    const pm2 = await this.exec(this.root, ['pm2', '--version'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    if (pm2.code !== 0) throw new UpgradeError('pm2 is not installed; "upgrade" restarts the services under PM2');
    for (const { id, remote } of [...this.repositories, { id: 'atc-stack', remote: this.stackRemote }]) {
      const dir = id === 'atc-stack' ? this.stackDir : join(this.root, id);
      if (!existsSync(join(dir, 'package.json'))) throw new UpgradeError(`${id} is missing from the workspace; run "install:all" for a fresh workspace`);
      if ((await this.#git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])) !== 'main') throw new UpgradeError(`${id} is not on main; upgrade moves main forward only`);
      const dirty = await this.#git(dir, ['status', '--porcelain']);
      if (dirty) throw new UpgradeError(`${id} has uncommitted changes: ${dirty.split('\n').join(', ')}; commit or discard them first`);
      const origin = await this.#git(dir, ['remote', 'get-url', 'origin']);
      if (origin.replace(/\.git$/, '') !== remote.replace(/\.git$/, '')) throw new UpgradeError(`${id} origin is ${origin}, not the official ${remote}`);
    }
  }

  /**
   * The stack checkout's own target and, for a release, the commits the new supported manifest
   * records, read from the fetched remote so the plan is complete before anything moves.
   * @param {'release'|'development'} mode
   * @returns {Promise<{ commit: string, release: string|null, repositories: Record<string, string> }>}
   */
  async #stackTarget(mode) {
    await this.#git(this.stackDir, ['fetch', '-q', 'origin', 'main', '--tags']);
    if (mode === 'development') return { commit: await this.#git(this.stackDir, ['rev-parse', 'origin/main']), release: null, repositories: {} };
    const supported = JSON.parse(await this.#git(this.stackDir, ['show', 'origin/main:installation-manifests/supported.json'])).release;
    if (typeof supported !== 'string' || !/^\d+\.\d+\.\d+$/.test(supported)) throw new UpgradeError('the remote supported.json names no release');
    const manifest = JSON.parse(await this.#git(this.stackDir, ['show', `origin/main:installation-manifests/v${supported}.json`]));
    const commit = await this.#git(this.stackDir, ['rev-parse', `v${supported}^{commit}`]);
    return { commit, release: supported, repositories: Object.fromEntries(Object.entries(manifest.repositories).map(([id, e]) => [id, /** @type {{ commit: string }} */ (e).commit])) };
  }

  /** The target must contain HEAD, so `merge --ff-only` can succeed and nothing is ever rewound. @param {string} dir @param {{ id: string, from: string, to: string }} p */
  async #assertFastForward(dir, p) {
    if (p.from === p.to) return;
    const r = await this.exec(dir, ['git', 'merge-base', '--is-ancestor', p.from, p.to], { stdio: 'pipe' });
    if (r.code !== 0) throw new UpgradeError(`${p.id} is at ${p.from.slice(0, 12)}, which is not an ancestor of the target ${p.to.slice(0, 12)}; it is ahead of or diverged from the release and would have to be rewound. Nothing was changed.`);
  }

  /** @param {string} dir @param {string[]} args */
  async #git(dir, args) {
    return (await this.#run(dir, ['git', ...args])).out.trim();
  }

  /** @param {string} cwd @param {string[]} argv */
  async #run(cwd, argv) {
    const r = await this.exec(cwd, argv, { stdio: 'pipe' });
    if (r.code !== 0) throw new UpgradeError(`${argv.join(' ')} failed in ${cwd} (exit ${r.code})\n${r.out.trim().slice(-1000)}`);
    return r;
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
