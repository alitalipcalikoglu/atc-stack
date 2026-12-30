import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Cli } from '../../bin/stack.js';
import { SERVICES } from '../../src/manifest.js';
import { REPOSITORIES } from '../../src/repository-catalog.js';
import { Rollback } from '../../src/rollback.js';
import { Upgrade } from '../../src/upgrade.js';
import { WorkspaceFixture } from './workspace.js';

const IGNORED = '.env\nnode_modules\ndata\nkeys\nroutes.json\nservices.json\nmcp.env\n.mcp.json\nsrc\n';

/**
 * A set-up workspace whose repositories are real git checkouts of local bare remotes, with the
 * releases 1.0.0 (installed) and 1.1.0 (supported by the remote). Git is real; npm and PM2 are not.
 */
export class GitWorkspace {
  /** @param {string} base @param {{ setup?: object, detached?: boolean, strictGateway?: boolean }} [o] `detached`: as `install:all` leaves a release install; `strictGateway`: the old atc-gateway has the code that reads routes.json, and refuses `exact`. */
  static async create(base, { setup = {}, detached = false, strictGateway = false } = {}) {
    const ws = WorkspaceFixture.create(base);
    await ws.stack.setup({ adminPassword: 'a-long-enough-password-for-the-test', ...setup });
    return new GitWorkspace(ws, detached, strictGateway);
  }

  /** @param {ReturnType<typeof WorkspaceFixture.create>} ws @param {boolean} detached @param {boolean} strictGateway */
  constructor({ root, stackDir, stack, calls }, detached, strictGateway) {
    this.strictGateway = strictGateway;
    this.root = root;
    this.stackDir = stackDir;
    this.stack = stack;
    this.calls = calls;
    /** @type {string[]} */ this.lines = [];
    /** What the older stack does when it starts. @type {(() => void)|undefined} */ this.reexec = undefined;
    /** Argument lists handed to the updated checkout. @type {string[][]} */ this.reexecs = [];
    this.remotes = join(root, '.remotes');
    mkdirSync(this.remotes);
    this.ids = [...REPOSITORIES.map((r) => r.id), 'atc-stack'];
    /** @type {Record<string, Record<string, string>>} */ this.commits = { '1.0.0': {}, '1.1.0': {} };
    mkdirSync(join(root, 'atc-service-core'), { recursive: true });
    for (const id of this.ids) {
      const dir = this.dir(id);
      if (id === 'atc-service-core' || id === 'atc-stack') writeFileSync(join(dir, 'package.json'), '{"version":"1.0.0"}');
      writeFileSync(join(dir, '.gitignore'), id === 'atc-geo' || (id === 'atc-gateway' && strictGateway) ? IGNORED.replace('\nsrc\n', '\n') : IGNORED);
      this.git(id, 'init', '-q', '-b', 'main');
    }
    for (const version of ['1.0.0', '1.1.0']) for (const id of this.ids) this.#release(id, version);
    for (const id of this.ids) {
      this.git(id, 'clone', '-q', '--bare', '.', this.remote(id));
      this.git(id, 'remote', 'add', 'origin', this.remote(id));
      this.git(id, 'reset', '-q', '--hard', this.commits['1.0.0'][id]);
      this.git(id, 'tag', '-d', 'v1.1.0');
      if (detached) this.git(id, 'checkout', '-q', '--detach');
    }
    const fake = stack.exec;
    this.exec = async (/** @type {string} */ cwd, /** @type {string[]} */ argv, /** @type {any} */ opts) => {
      if (argv[0] !== 'git') return fake(cwd, argv, opts);
      try {
        return { code: 0, out: execFileSync('git', argv.slice(1), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
      } catch (err) {
        const e = /** @type {any} */ (err);
        return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
      }
    };
    stack.exec = this.exec;
    stack.log = (l) => this.lines.push(l);
  }

  /** @param {string} id */
  dir(id) { return id === 'atc-stack' ? this.stackDir : join(this.root, id); }

  /** @param {string} id */
  remote(id) { return join(this.remotes, `${id}.git`); }

  /** @param {string} id @param {...string} args */
  git(id, ...args) {
    return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: this.dir(id), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }

  /** @param {string} id @param {string} version */
  #release(id, version) {
    const path = join(this.dir(id), 'package.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), version }));
    if (id === 'atc-stack') {
      const dir = join(this.stackDir, 'installation-manifests');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'supported.json'), JSON.stringify({ schemaVersion: 1, release: version }));
      writeFileSync(join(dir, `v${version}.json`), JSON.stringify({ schemaVersion: 1, release: version, repositories: Object.fromEntries(REPOSITORIES.map((r) => [r.id, { tag: `v${version}`, commit: this.commits[version][r.id] }])) }));
    }
    if (id === 'atc-geo') {
      mkdirSync(join(this.dir(id), 'src'), { recursive: true });
      writeFileSync(join(this.dir(id), 'src', 'db.js'), GitWorkspace.#database(version === '1.0.0' ? 1 : 2));
    }
    if (id === 'atc-gateway' && this.strictGateway) {
      mkdirSync(join(this.dir(id), 'src'), { recursive: true });
      writeFileSync(join(this.dir(id), 'src', 'route-table.js'), `import { readFileSync } from 'node:fs';
export class RouteTable {
  static load(path, env = process.env) {
    if (!env.PORT) throw new Error('no environment');
    JSON.parse(readFileSync(path, 'utf8')).routes.forEach((r, i) => { if (${version === '1.0.0'} && 'exact' in r) throw new TypeError('routes[' + i + ']: unknown field "exact"'); });
  }
}
`);
    }
    appendFileSync(join(this.dir(id), 'CHANGES'), `${version}\n`);
    this.git(id, 'add', '-A');
    this.git(id, 'commit', '-q', '-m', `release ${version}`);
    this.git(id, 'tag', `v${version}`);
    this.commits[version][id] = this.git(id, 'rev-parse', 'HEAD');
  }

  /** The one service with a database of its own code: schema 1 in the old release, 2 in the new one. @param {number} schema */
  static #database(schema) {
    return `import { DatabaseSync } from 'node:sqlite';
export class Database {
  static MIGRATIONS = Array(${schema}).fill('');
  constructor(path) {
    this.raw = new DatabaseSync(path);
    const { user_version: v } = this.raw.prepare('PRAGMA user_version').get();
    if (v > ${schema}) throw new Error('schema ' + v + ' is newer than this build supports (${schema})');
    this.raw.exec('CREATE TABLE IF NOT EXISTS notes (text TEXT); PRAGMA user_version = ${schema}');
  }
  ping() {}
  prepare(sql) { return this.raw.prepare(sql); }
  close() { this.raw.close(); }
}
`;
  }

  /** Read or change atc-geo's database without its code. @template T @param {(db: DatabaseSync) => T} use @returns {T} */
  geo(use) {
    mkdirSync(join(this.root, 'atc-geo', 'data'), { recursive: true });
    const db = new DatabaseSync(join(this.root, 'atc-geo', 'data', 'geo.db'));
    try { return use(db); } finally { db.close(); }
  }

  heads() { return Object.fromEntries(this.ids.map((id) => [id, this.git(id, 'rev-parse', 'HEAD')])); }

  /** Every service's `.env`, by id. */
  envs() { return Object.fromEntries(SERVICES.map((s) => [s.id, readFileSync(join(this.root, s.id, '.env'), 'utf8')])); }

  /** Run `rollback <dir>`; what it starts from the old checkout is recorded. @param {string} dir @param {{ dryRun?: boolean, credentials?: 'keep'|'old' }} [o] */
  rollback(dir, o) {
    return new Rollback({
      root: this.root, stackDir: this.stackDir, stack: this.stack, exec: this.exec, log: (l) => this.lines.push(l),
      repositories: REPOSITORIES, reexec: async (next) => { this.reexecs.push(next); this.reexec?.(); return 0; },
    }).run(dir, o);
  }

  /** Run the command line `upgrade …`; the second process is another run through the same command line. @param {string[]} argv @returns {Promise<number>} */
  async upgrade(argv = []) {
    const { flags } = Cli.parse(['upgrade', ...argv]);
    const upgrade = new Upgrade({
      root: this.root, stackDir: this.stackDir, stack: this.stack, exec: this.exec, log: (l) => this.lines.push(l),
      repositories: REPOSITORIES.map((r) => ({ id: r.id, remote: this.remote(r.id) })), stackRemote: this.remote('atc-stack'),
      reexec: (next) => { this.reexecs.push(next); return this.upgrade(next.slice(1)); },
    });
    return (await upgrade.run(Cli.upgradeOptions(flags))).code;
  }
}
