import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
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
 * @property {boolean} config             The configuration before the run is kept under `config/`.
 * @property {boolean} [replaced]        Rollback: the configuration it replaces is kept under `replaced/`.
 * @property {boolean} [data]            Rollback: restoring the data has begun; from here it only goes forward.
 * @property {JournalState|null} [previous]  Rollback: what the journal said before, for when it is undone.
 * @property {boolean} completed
 */

/**
 * What `upgrade` and `rollback` remember between runs, in `<root>/.atc-upgrade`: where every
 * repository was, how far the run got, and the configuration files `setup` was about to rewrite.
 * It makes an interrupted run continue instead of finding "nothing to do", and lets a rollback put
 * the old code, its configuration and its data back together. The kept files hold secrets: the
 * folder is 0700 and every file in it 0600. The next upgrade replaces them.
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
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    SecretFile.write(this.path, `${JSON.stringify(state, null, 2)}\n`);
  }

  /** Forget the last run; the kept files stay. */
  clear() {
    rmSync(this.path, { force: true });
  }

  /**
   * Keep a copy of every generated configuration file, all or none.
   * @param {'config'|'replaced'} folder `config`: as it was before the upgrade; `replaced`: before the rollback.
   */
  saveConfig(folder) {
    const target = join(this.dir, folder);
    const temp = `${target}.tmp`;
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true, mode: 0o700 });
    for (const file of this.#files().filter((f) => existsSync(f.path))) this.#copy(file.path, join(temp, file.name));
    rmSync(target, { recursive: true, force: true });
    renameSync(temp, target);
  }

  /** Put a kept configuration back; a generated file it does not have did not exist then and is removed. @param {'config'|'replaced'} folder */
  restoreConfig(folder) {
    const kept = (/** @type {{ name: string }} */ f) => join(this.dir, folder, f.name);
    if (!existsSync(join(this.dir, folder))) throw new Error(`${join(this.dir, folder)} is missing; the configuration cannot be put back`);
    const files = this.#files();
    const present = files.filter((f) => existsSync(kept(f)));
    for (const f of present.filter((x) => !existsSync(x.path))) SecretFile.write(f.path, readFileSync(kept(f), 'utf8'));
    SecretFile.writeAll(present.map((f) => ({ path: f.path, text: readFileSync(kept(f), 'utf8') })));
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
