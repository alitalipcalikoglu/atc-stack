import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { SERVICES } from './manifest.js';
import { McpConfig } from './mcp-config.js';
import { SecretFile } from './secret-file.js';

/**
 * @typedef {object} JournalState
 * @property {1} version
 * @property {'upgrade'|'rollback'} kind
 * @property {string|null} snapshot       Directory of the snapshot this run belongs to.
 * @property {boolean} splitWorkers       Topology the services ran in.
 * @property {Record<string, string>} from  Commit of every repository before the run.
 * @property {Record<string, string>} to    Commit every repository is moved to.
 * @property {string[]} done              Repositories moved, with their dependencies installed.
 * @property {boolean} config             The configuration before the upgrade is kept under `config/`, and what the upgrade wrote under `written/`.
 *   A rollback also has `replaced/`, the one it replaces, and `target/`, the one it writes: both complete before its first change.
 * @property {string[]} [edited]          Upgrade: what somebody changed between two runs of it (see `Credentials.edits`).
 * @property {boolean} [data]            Rollback: restoring the data has begun; from here it only goes forward.
 * @property {JournalState|null} [previous]  Rollback: what the journal said before, for when it is undone.
 * @property {'keep'|'old'} [credentials]  Rollback: which credentials the operator chose; the choice is made once.
 * @property {string[]} [check]          Rollback: services whose configuration the older code has to accept first.
 * @property {boolean} [anchorsKept]     Rollback: the current anchor key of atc-audit verifies the older anchors too.
 * @property {string[]} [keepFiles]      Rollback: key files of the snapshot that are not restored.
 * @property {string[]} [replacedData]   Rollback: replaced keys that protect what was written since.
 * @property {boolean} [applied]         Rollback: the older configuration is in place.
 * @property {boolean} completed
 */

/**
 * What `upgrade` and `rollback` remember between runs, in `<root>/.atc-upgrade`: where every
 * repository was, how far the run got, and the configuration files `setup` was about to rewrite.
 * It makes an interrupted run continue instead of finding "nothing to do", and lets a rollback put
 * the old code, its configuration and its data back together.
 *
 * The kept files hold secrets: the folder is 0700, every file in it 0600, and it ignores itself in
 * git; it lies next to the repositories, outside every Docker build context. They are removed as soon
 * as nothing needs them: when a rollback is complete, when the operator accepts the upgrade
 * (`upgrade --accept`), when `backup --keep` prunes the snapshot they belong to, and when the next
 * upgrade starts.
 */
export class UpgradeJournal {
  static DIR = '.atc-upgrade';

  /** @param {{ root: string, stackDir: string }} o */
  constructor({ root, stackDir }) {
    this.root = root;
    this.stackDir = stackDir;
    this.dir = join(root, UpgradeJournal.DIR);
    this.path = join(this.dir, 'state.json');
  }

  /** @returns {JournalState|null} */
  read() {
    if (!existsSync(this.path)) return null;
    try {
      const state = JSON.parse(readFileSync(this.path, 'utf8'));
      if (state.version !== 1 || !['upgrade', 'rollback'].includes(state.kind) || typeof state.from !== 'object' || typeof state.to !== 'object' || !Array.isArray(state.done)) throw new Error('unknown content');
      return state;
    } catch (err) {
      throw new Error(`${this.path} cannot be read (${err instanceof Error ? err.message : String(err)}); nothing was changed. If no upgrade or rollback is unfinished, move the file away and run the command again.`);
    }
  }

  /** @param {JournalState} state */
  write(state) {
    this.#folder();
    SecretFile.write(this.path, `${JSON.stringify(state, null, 2)}\n`);
  }

  /** Note a configuration file before the upgrade writes it. @param {string} path @param {string} text */
  record(path, text) {
    const file = this.#files().find((f) => f.path === path);
    if (!file) return;
    const copy = join(this.dir, 'written', file.name);
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
    SecretFile.write(copy, text);
  }

  /** Remove what a killed run left next to the configuration files: it holds secrets, and git sees it. */
  sweep() {
    if (existsSync(this.path)) for (const { path } of [...this.#files(), { path: this.path }]) SecretFile.sweep(path);
  }

  /** Forget the last run and everything kept for it, or everything but one folder. @param {'replaced'} [except] */
  remove(except) {
    if (!except) return rmSync(this.dir, { recursive: true, force: true });
    for (const folder of ['config', 'written', 'target', 'code']) rmSync(join(this.dir, folder), { recursive: true, force: true });
    rmSync(this.path, { force: true });
  }

  /** Remove kept folders, and the journal's own when nothing else is in it. @param {('replaced'|'target'|'code')[]} folders */
  drop(...folders) {
    for (const folder of folders) rmSync(join(this.dir, folder), { recursive: true, force: true });
    if (existsSync(this.dir) && readdirSync(this.dir).every((f) => f === '.gitignore')) rmSync(this.dir, { recursive: true, force: true });
  }

  /**
   * Decide on the configuration a rollback writes: a complete one, so that a run that was killed in
   * between is finished with the same.
   * @param {'config'|undefined} base what it starts from; `undefined`: the files in use
   * @param {Map<string, string>} texts files that get another text, by name
   */
  saveTarget(base, texts) {
    this.saveConfig('target', { from: base, texts });
  }

  /**
   * Configuration files that are neither as before the rollback nor as it leaves them: somebody
   * changed them after it was interrupted.
   * @returns {string[]}
   */
  editedSince() {
    const [now, before, target] = [this.reader(), this.reader('replaced'), this.reader('target')];
    return this.#files().map((f) => f.name).filter((n) => ![before(n), target(n)].includes(now(n)));
  }

  /**
   * Reads the configuration files by their name, from a kept copy or, without one, from the workspace.
   * @param {'config'|'written'|'replaced'|'target'} [folder] @returns {import('./credentials.js').ConfigReader}
   */
  reader(folder) {
    const files = new Map(this.#files().map((f) => [f.name, folder ? join(this.dir, folder, f.name) : f.path]));
    return (name) => {
      const path = files.get(name);
      return path && existsSync(path) ? readFileSync(path, 'utf8') : null;
    };
  }

  /** An empty folder for a rollback to work in. @param {'code'} kind @param {string} name */
  folder(kind, name) {
    this.#folder();
    const path = join(this.dir, kind, name);
    rmSync(path, { recursive: true, force: true });
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  }

  #folder() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.dir, '.gitignore'), '*\n', { mode: 0o600 });
  }

  /**
   * Keep a copy of every generated configuration file, all or none.
   * @param {'config'|'written'|'replaced'|'target'} folder `config`: as it was before the upgrade; `written`: as the upgrade left it ({@link record}); `replaced`: before the rollback; `target`: after it.
   * @param {{ from?: 'config', texts?: Map<string, string> }} [o] `from`: copy that folder, not the files in use; `texts`: files that get another text
   */
  saveConfig(folder, { from, texts = new Map() } = {}) {
    const target = join(this.dir, folder);
    const temp = `${target}.tmp`;
    this.#folder();
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true, mode: 0o700 });
    for (const file of this.#files()) {
      const source = from ? join(this.dir, from, file.name) : file.path;
      if (existsSync(source)) this.#copy(source, join(temp, file.name));
      if (texts.has(file.name)) SecretFile.write(join(temp, file.name), /** @type {string} */ (texts.get(file.name)));
    }
    rmSync(target, { recursive: true, force: true });
    renameSync(temp, target);
  }

  /** Put a kept configuration back; a generated file it does not have did not exist then and is removed. @param {'replaced'|'target'} folder */
  restoreConfig(folder) {
    const kept = (/** @type {{ name: string }} */ f) => join(this.dir, folder, f.name);
    if (!existsSync(join(this.dir, folder))) throw new Error(`${join(this.dir, folder)} is missing; the configuration cannot be put back`);
    const files = this.#files();
    const present = files.filter((f) => existsSync(kept(f)));
    const text = (/** @type {{ name: string }} */ f) => readFileSync(kept(f), 'utf8');
    for (const f of present.filter((x) => !existsSync(x.path))) SecretFile.write(f.path, text(f));
    SecretFile.writeAll(present.filter((f) => readFileSync(f.path, 'utf8') !== text(f)).map((f) => ({ path: f.path, text: text(f) })));
    for (const f of files) if (!present.includes(f)) rmSync(f.path, { force: true });
  }

  #files() {
    const mcp = new McpConfig({ stackDir: this.stackDir });
    return [
      ...SERVICES.map((s) => join(this.root, s.id, '.env')),
      join(this.root, 'atc-gateway', 'routes.json'), join(this.root, 'atc-console', 'services.json'), mcp.envPath, mcp.jsonPath,
    ].map((path) => ({ path, name: path.startsWith(join(this.stackDir, '/')) ? join('atc-stack', relative(this.stackDir, path)) : relative(this.root, path) }));
  }

  /** @param {string} from @param {string} to */
  #copy(from, to) {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    cpSync(from, to, { dereference: true });
    SecretFile.restrict(to);
  }
}
