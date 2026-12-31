import { createHash } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Credentials } from './credentials.js';
import { EnvFile } from './env-file.js';
import { DATA_FILES, SERVICES } from './manifest.js';

/** 2 when an entry is stored under `_external/` (its live path lies outside the service folder), else 1. */
const MANIFEST_VERSIONS = Object.freeze([1, 2]);

/**
 * Every backed-up path an operator can move with a variable in the service's `.env`. `restore()`
 * writes such an entry to where the variable points at restore time, never to a path the manifest
 * names, and an entry whose live path lies outside the service folder is stored under
 * `_external/<name>`, so it can never address anything outside the snapshot.
 * @type {Readonly<Record<string, { service: string|null, kind: 'db'|'dir'|'file', variable: string, fallback: (id: string) => string, sub?: string, name: string }>>}
 */
const SETTINGS = Object.freeze({
  DB_PATH: { service: null, kind: 'db', variable: 'DB_PATH', fallback: (id) => `./data/${/** @type {Record<string, string>} */ (DATA_FILES)[id] ?? `${id.replace(/^atc-/, '')}.db`}`, name: 'db.sqlite' },
  'DATA_DIR/objects': { service: 'atc-media', kind: 'dir', variable: 'DATA_DIR', fallback: () => './data/files', sub: 'objects', name: 'objects' },
  'DATA_DIR/variants': { service: 'atc-media', kind: 'dir', variable: 'DATA_DIR', fallback: () => './data/files', sub: 'variants', name: 'variants' },
  ROUTES_FILE: { service: 'atc-gateway', kind: 'file', variable: 'ROUTES_FILE', fallback: () => 'routes.json', name: 'routes.json' },
  SERVICES_FILE: { service: 'atc-console', kind: 'file', variable: 'SERVICES_FILE', fallback: () => 'services.json', name: 'services.json' },
});

/**
 * Read one variable from a service's `.env`, unquoted. Empty string when missing or no `.env` yet.
 * @param {string} serviceDir @param {string} name
 */
function envVar(serviceDir, name) {
  const path = join(serviceDir, '.env');
  return existsSync(path) ? (EnvFile.load(path).toObject()[name] ?? '') : '';
}

/**
 * Express a path (absolute, or relative to `serviceDir`) as relative to `serviceDir`, for the manifest.
 * @param {string} serviceDir @param {string} path
 */
function relTo(serviceDir, path) {
  return relative(serviceDir, resolve(serviceDir, path));
}

/** Whether `target` resolves to `root` itself or somewhere under it. @param {string} root @param {string} target */
function pathInside(root, target) {
  const r = resolve(root);
  const t = resolve(target);
  return t === r || t.startsWith(r + sep);
}

/**
 * Where a setting points for one service, from its `.env`.
 * @param {string} id @param {string} serviceDir @param {string} setting
 */
function locate(id, serviceDir, setting) {
  const s = SETTINGS[setting];
  const base = envVar(serviceDir, s.variable) || s.fallback(id);
  const live = resolve(serviceDir, base, s.sub ?? '');
  const rel = relative(serviceDir, live);
  const external = rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return { live, external, path: external ? `_external/${s.name}` : rel };
}

/**
 * What a full-stack backup covers, beyond "every service's SQLite database": paths that hold data
 * a database restore alone cannot reconstruct. Anything not listed here (media's `tmp/`, generated
 * `node_modules`, PM2 logs, …) is either regenerable or not data. Each item is either a `setting`
 * (see {@link SETTINGS}; paths are configurable, so they are resolved from the service's own `.env`)
 * or a fixed `path` inside the service folder.
 * @type {Record<string, (serviceDir: string, log?: (line: string) => void) => ({ setting: string }|{ path: string })[]>}
 */
const EXTRA_PATHS = {
  'atc-media': () => [{ setting: 'DATA_DIR/objects' }, { setting: 'DATA_DIR/variants' }],
  'atc-auth': () => [{ path: 'keys' }],
  'atc-gateway': () => [{ setting: 'ROUTES_FILE' }],
  'atc-console': () => [{ setting: 'SERVICES_FILE' }],
  /**
   * The Ed25519 anchor signing key pair — cryptographic continuity material for
   * `chain/verify`/anchoring, not reconstructible from the database alone (the private key is
   * never stored there; `anchors` rows carry only a `key_id`, `signature` pair — see
   * `atc-audit/src/crypto/anchor-signer.js`). Unlike `atc-auth`'s hardcoded `'keys'`, both paths here are
   * genuinely operator-configurable (`ANCHOR_PRIVATE_KEY_PATH`/`ANCHOR_PREVIOUS_PUBLIC_KEY_PATH`),
   * so they're resolved from the service's real `.env`, not assumed.
   *
   * Anchoring is opt-in (`ANCHOR_PRIVATE_KEY_PATH` empty by default): unconfigured means nothing to
   * back up, not an error. Configured-but-missing is treated as fatal, matching
   * `AnchorSigner.fromFiles`'s own behavior (the real service itself refuses to start in that
   * state) — a backup silently completing without the key it was told exists would claim a
   * "complete recoverable snapshot" that isn't one. A path that resolves outside the audit service
   * folder is deliberately never followed into an arbitrary host location (unlike `atc-media`/
   * `atc-gateway`/`atc-console`'s in-tree defaults, an operator-chosen out-of-tree key path, e.g. an HSM
   * mount, is excluded with a loud warning rather than silently or fatally handled — see
   * `atc-stack/docs/BACKUP.md`).
   * @param {string} dir @param {(line: string) => void} [log]
   */
  'atc-audit': (dir, log = () => {}) => {
    /** @param {string} envName @param {string} configuredPath */
    const resolveKeyPath = (envName, configuredPath) => {
      const resolved = resolve(dir, configuredPath);
      if (!pathInside(dir, resolved)) {
        log(`audit: ${envName} (${configuredPath}) resolves outside the audit service folder — refusing to pull an arbitrary host path into the snapshot; back this key up separately (see atc-stack/docs/BACKUP.md)`);
        return null;
      }
      if (!existsSync(resolved)) {
        throw new Error(`audit: ${envName} is configured (${configuredPath}) but the file does not exist — anchor signing is enabled but its key material is missing; refusing to produce an incomplete backup`);
      }
      return relTo(dir, resolved);
    };
    const privatePath = envVar(dir, 'ANCHOR_PRIVATE_KEY_PATH');
    if (!privatePath) return []; // anchoring not configured: nothing to back up
    /** @type {{ path: string }[]} */
    const paths = [];
    const rel = resolveKeyPath('ANCHOR_PRIVATE_KEY_PATH', privatePath);
    if (rel) paths.push({ path: rel });
    const previousPath = envVar(dir, 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH');
    if (previousPath) {
      const prevRel = resolveKeyPath('ANCHOR_PREVIOUS_PUBLIC_KEY_PATH', previousPath);
      if (prevRel) paths.push({ path: prevRel });
    }
    return paths;
  },
};

/** Services backed up by their SQLite database (every stateful service; gateway has none). */
const DB_SERVICES = SERVICES.map((s) => s.id).filter((id) => id !== 'atc-gateway');

/** Services touched by a backup at all (DB services plus gateway, for its `routes.json`). */
const ALL_SERVICES = [...new Set([...DB_SERVICES, ...Object.keys(EXTRA_PATHS)])];

/**
 * @typedef {object} RestoreResult
 * @property {'restored'|'rolled_back'|'rollback_incomplete'} outcome `restored`: every requested item
 *   is now on the snapshot's content. `rolled_back`: the restore failed but every item is confirmed
 *   back at its pre-restore state. `rollback_incomplete`: the restore failed AND reverting at least
 *   one item also failed — check `rollbackFailed` before assuming anything about that item's state
 *   (it may be a partial write, or, in the worst case, absent).
 * @property {string[]} restored Items now on the snapshot's content — only non-empty when `outcome === 'restored'`.
 * @property {{ service: string, path: string, phase: 'prepare'|'apply', error: string }|null} failed
 *   The item whose prepare/apply step actually failed, or `null` when `outcome === 'restored'`.
 * @property {string[]} rolledBack `service/path` labels confirmed reverted to their pre-restore state.
 * @property {{ service: string, path: string, error: string }[]} rollbackFailed Items where reverting
 *   itself failed — never treat these as safe; their live state must be checked by hand.
 * @property {string[]} skipped Requested services the manifest doesn't cover.
 * @property {string} runId Shared suffix on every `.before-restore-<runId>` aside path this call created.
 */

/**
 * Creates and restores whole-stack snapshots. A snapshot is a plain directory: `manifest.json`
 * (schema version, per-service package version and DB schema version, a sha256 per backed-up item)
 * plus one subfolder per service holding its database file and any extra paths from
 * {@link EXTRA_PATHS}. There is no archive format — `create()` writes a directory, `restore()` reads
 * one; wrap it in a tarball yourself if you need one file to move around.
 *
 * `restore()` never touches a live file until every item it will touch has been validated: the
 * manifest is well-formed, every recorded file/directory is present with a matching hash, and every
 * database, opened from a staged copy through the service's own (current) `Database` subclass,
 * migrates cleanly — which is also where a snapshot newer than the running code gets rejected,
 * since that is exactly the check `Database`'s constructor already makes.
 *
 * Applying is two phases, both scoped to one `runId` shared by every item in the call:
 *
 * 1. **Prepare** — every live target that exists is moved aside (never deleted) to
 *    `<path>.before-restore-<runId>`, one item at a time. If moving a target aside itself fails,
 *    nothing has been applied yet: whatever was already moved aside in this phase is moved straight
 *    back and `restore()` reports `rolled_back` (or `rollback_incomplete` if even that move-back
 *    fails) with nothing changed.
 * 2. **Apply** — the validated snapshot content is written into each target in turn. If an item
 *    fails here, every item already applied in this phase (plus the failed one itself) is reverted
 *    from its phase-1 aside copy, so a failed restore never leaves some services on the new snapshot
 *    and others on the old one — either every requested item ends up on the snapshot (`restored`) or
 *    every one of them ends up back where it started (`rolled_back`). If reverting an item itself
 *    fails (its aside copy is gone, e.g.), that is reported as `rollback_incomplete`, distinctly from
 *    an ordinary failure, with exactly which items are on which side of the swap.
 *
 * This is a best-effort, in-process saga, not a cross-service filesystem transaction: there is no
 * atomicity guarantee across a process kill or power loss mid-apply. A crash between phase 1 and the
 * end of phase 2 leaves some targets on the new content and some `.before-restore-<runId>` aside
 * copies sitting next to the rest, with no automatic detection or resume on the next run — an
 * operator must compare the aside copies against the current files by hand. This is a deliberate
 * scope decision (see `atc-stack/docs/UPGRADE.md`), not an oversight: a restore-journal that detects and
 * resumes an interrupted run is real complexity for a failure mode (concurrent process kill during a
 * restore, which itself needs services already stopped) that in-process error handling does not need.
 *
 * `.before-restore-<runId>` copies are never deleted automatically, on success or failure — see
 * `atc-stack/docs/UPGRADE.md` for retention.
 */
export class Snapshot {
  /**
   * @param {object} o
   * @param {string} o.root Workspace root (parent of every service folder).
   * @param {(cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe' }) => Promise<{ code: number, out: string }>} o.exec
   * @param {(line: string) => void} [o.log]
   * @param {(op: 'prepare'|'apply'|'rollback', target: string) => boolean} [o._fault] Test-only
   *   injection hook: when it returns true for a given phase and target, that filesystem step
   *   throws instead of running, so a specific failure (including a second one, during rollback
   *   itself) can be produced deterministically. Never set outside tests.
   */
  constructor({ root, exec, log = () => {}, _fault }) {
    this.root = root;
    this.exec = exec;
    this.log = log;
    this._fault = _fault ?? (() => false);
  }

  /**
   * @param {{ dir?: string, code?: Record<string, string> }} [o] `code`: the commit of every repository, recorded for a rollback.
   * @returns {Promise<{ dir: string, manifest: { manifestVersion: number, createdAt: string, code?: Record<string, string>, entries: any[] } }>}
   */
  async create({ dir, code = {} } = {}) {
    const dest = resolve(dir || join(this.root, 'backups', Snapshot.#timestamp()));
    // Only an empty or new directory: this run then owns every file in it, and nothing that was
    // there before can be overwritten, removed or picked up into the snapshot.
    if (existsSync(dest) && (!statSync(dest).isDirectory() || readdirSync(dest).length)) throw new Error(`${dest}: not an empty directory; choose a new one for the snapshot`);
    mkdirSync(dest, { recursive: true, mode: 0o700 });
    /** @type {any[]} */
    const entries = [];
    for (const id of ALL_SERVICES) {
      const serviceDir = join(this.root, id);
      if (!existsSync(join(serviceDir, 'package.json'))) { this.log(`${id}: skipped (not installed)`); continue; }
      const packageVersion = JSON.parse(readFileSync(join(serviceDir, 'package.json'), 'utf8')).version ?? '0.0.0';
      const outDir = join(dest, id);
      mkdirSync(outDir, { recursive: true });

      if (DB_SERVICES.includes(id)) {
        const { live, path, external } = locate(id, serviceDir, 'DB_PATH');
        if (existsSync(live)) {
          const outFile = Snapshot.#destination(dest, join(outDir, path), live);
          const schemaVersion = Snapshot.#backupDb(live, outFile);
          entries.push({ service: id, kind: 'db', path, setting: 'DB_PATH', ...(external ? { external } : {}), schemaVersion, packageVersion, sha256: Snapshot.#hashFile(outFile) });
          this.log(`${id}: ${external ? live : path} (schema v${schemaVersion})`);
        } else {
          this.log(`${id}: no database file yet, skipped`);
        }
      }

      for (const item of EXTRA_PATHS[id]?.(serviceDir, this.log) ?? []) {
        const setting = 'setting' in item ? item.setting : undefined;
        const { live, path, external } = setting ? locate(id, serviceDir, setting) : { live: join(serviceDir, /** @type {{ path: string }} */ (item).path), path: /** @type {{ path: string }} */ (item).path, external: false };
        const label = external ? live : path;
        if (!existsSync(live)) { this.log(`${id}: ${label} does not exist, skipped`); continue; }
        const st = lstatSync(live);
        if (st.isSymbolicLink()) throw new Error(`${id}/${label} is a symlink; refusing to back it up`);
        const out = Snapshot.#destination(dest, join(outDir, path), live);
        const kind = st.isDirectory() ? 'dir' : 'file';
        if (kind === 'dir') Snapshot.#copyDir(live, out);
        else Snapshot.#copyFile(live, out);
        entries.push({ service: id, kind, path, ...(setting ? { setting } : {}), ...(external ? { external } : {}), packageVersion, sha256: kind === 'dir' ? Snapshot.#hashDir(out) : Snapshot.#hashFile(out) });
        this.log(`${id}: ${label}`);
      }
    }
    const manifest = { manifestVersion: entries.some((e) => e.external) ? 2 : 1, createdAt: new Date().toISOString(), ...(Object.keys(code).length ? { code } : {}), entries };
    writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    return { dir: dest, manifest };
  }

  /**
   * A path this run may write: strictly inside the snapshot directory once symlinks are resolved,
   * not yet there, and neither the source, its `-wal`/`-shm`, nor inside the source.
   * @param {string} dest Snapshot directory. @param {string} out @param {string} source
   */
  static #destination(dest, out, source) {
    const root = Snapshot.#realPath(dest);
    const target = Snapshot.#realPath(out);
    const from = Snapshot.#realPath(source);
    if (!target.startsWith(root + sep)) throw new Error(`${out}: would be written outside the snapshot directory`);
    if ([from, `${from}-wal`, `${from}-shm`].includes(target)) throw new Error(`${out}: is the file being backed up`);
    if (pathInside(from, root)) throw new Error(`${dest}: the snapshot directory lies inside ${source}, which it is meant to back up`);
    if (lstatSync(out, { throwIfNoEntry: false })) throw new Error(`${out}: already exists`);
    return out;
  }

  /** `realpath` that also works for a path whose last parts do not exist yet. @param {string} path @returns {string} */
  static #realPath(path) {
    const full = resolve(path);
    if (lstatSync(full, { throwIfNoEntry: false })) return realpathSync(full);
    const parent = dirname(full);
    return parent === full ? full : join(Snapshot.#realPath(parent), basename(full));
  }

  /**
   * @param {string} snapshotDir
   * @param {{ services?: string[], keep?: string[] }} [o] `services`: restrict to these service ids;
   *   default every service the manifest covers. `keep`: entries that stay as they are on disk (see
   *   {@link Snapshot#keyFiles}).
   * @returns {Promise<RestoreResult>}
   */
  async restore(snapshotDir, { services, keep = [] } = {}) {
    const dir = resolve(snapshotDir);
    const { plan: all, wanted } = this.#plan(dir, services);
    const plan = all.filter((p) => !(keep.includes(p.label) && existsSync(p.target)));
    for (const { entry, src, serviceDir } of plan) {
      if (entry.kind !== 'db') continue;
      await this.#validateStagedDb(serviceDir, src, entry);
    }
    const skipped = wanted.filter((id) => !plan.some((p) => p.entry.service === id));
    const runId = Snapshot.#timestamp();

    // Phase 1 — prepare: move every existing target aside (never delete), one at a time. A failure
    // here means nothing has been applied yet, so undoing it is just moving back what this phase
    // itself already moved.
    /** @type {{ item: any, aside: string|null|{ main: string|null, wal: string|null, shm: string|null } }[]} */
    const prepared = [];
    for (const item of plan) {
      try {
        prepared.push({ item, aside: this.#moveAside(item.target, runId, item.entry.kind === 'db') });
      } catch (err) {
        return this.#abortPrepare(prepared, item, err, skipped, runId);
      }
    }

    // Phase 2 — apply: write the validated snapshot content into each target.
    /** @type {{ item: any, aside: string|null|{ main: string|null, wal: string|null, shm: string|null } }[]} */
    const applied = [];
    for (const { item, aside } of prepared) {
      try {
        this.#applyContent(item.entry, item.src, item.target);
        applied.push({ item, aside });
      } catch (err) {
        return this.#rollbackApplied(applied, { item, aside }, err, skipped, runId);
      }
    }

    return { outcome: 'restored', restored: applied.map(({ item }) => item.label), failed: null, rolledBack: [], rollbackFailed: [], skipped, runId };
  }

  /**
   * Check a snapshot without touching anything: the manifest, every file and its checksum, and where
   * each entry would go. Opening the databases with the services' own code is left to `restore`.
   * @param {string} snapshotDir
   * @returns {any} the manifest
   */
  check(snapshotDir) {
    return this.#plan(resolve(snapshotDir)).manifest;
  }

  /**
   * The signing keys and access rules a snapshot carries, compared with those on disk. Restoring one that was replaced
   * since brings a possibly leaked key back into use.
   * @param {string} snapshotDir @param {{ services?: string[] }} [o]
   * @returns {{ access: string[], data: string[], anchorsKept: boolean, keep: string[], rules: string[], changedRules: string[] }} Entries that
   *   differ: `access` (atc-auth, whose tokens are not part of the data) and `data` (the anchor key of
   *   atc-audit, which has to verify the anchors in the restored database). `anchorsKept`: the current
   *   anchor key verifies those too, through the configured previous one. `keep`: what may stay on disk.
   *   `rules`: the gateway's routes and the console's list of services, which say who reaches what and
   *   where keys are sent; `changedRules`: those that are not as in the snapshot.
   */
  keyFiles(snapshotDir, { services } = {}) {
    const { plan } = this.#plan(resolve(snapshotDir), services);
    const of = (/** @type {string} */ id) => plan.filter((p) => p.entry.service === id && p.entry.kind !== 'db');
    const differs = (/** @type {any} */ p) => existsSync(p.target) && (p.entry.kind === 'dir' ? Snapshot.#hashDir(p.target) : Snapshot.#hashFile(p.target)) !== p.entry.sha256;
    const [auth, anchors] = [of('atc-auth'), of('atc-audit')];
    const rules = plan.filter((p) => ['ROUTES_FILE', 'SERVICES_FILE'].includes(p.entry.setting));
    const audit = join(this.root, 'atc-audit');
    const previous = envVar(audit, 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH');
    const previousPath = previous && resolve(audit, previous);
    const pems = anchors.map((p) => readFileSync(p.src, 'utf8')).filter((pem) => pem.includes('PRIVATE KEY'));
    const anchorsKept = pems.length === 1 && Credentials.fitsAnchors(pems[0], previousPath && existsSync(previousPath) ? readFileSync(previousPath, 'utf8') : null);
    const labels = (/** @type {any[]} */ list) => list.map((p) => p.label);
    return { access: labels(auth.filter(differs)), data: labels(anchors.filter(differs)), anchorsKept, keep: labels([...auth, ...rules, ...(anchorsKept ? anchors : [])]), rules: labels(rules), changedRules: labels(rules.filter(differs)) };
  }

  /**
   * Fit the databases on disk to the code on disk, before a service of an older release starts. Every
   * database of the snapshot was opened with that code; one the snapshot does not have was created
   * later, so a schema this code does not know is moved aside, as the service finds it on a first start.
   * @param {any} manifest
   * @returns {Promise<{ moved: string[], unfit: string[] }>} `unfit`: databases of the snapshot this code cannot open; no service may start.
   */
  async fitToCode(manifest) {
    /** @type {string[]} */ const moved = [];
    /** @type {string[]} */ const unfit = [];
    const runId = Snapshot.#timestamp();
    for (const id of DB_SERVICES) {
      const dir = join(this.root, id);
      if (!existsSync(join(dir, 'src', 'db.js'))) continue;
      const { live } = locate(id, dir, 'DB_PATH');
      if (!existsSync(live)) continue;
      const db = new DatabaseSync(live, { readOnly: true });
      const { user_version: version } = /** @type {{ user_version: number }} */ (db.prepare('PRAGMA user_version').get());
      db.close();
      const { Database } = await import(pathToFileURL(join(dir, 'src/db.js')).href);
      const known = Database.MIGRATIONS.length;
      if (version <= known) continue;
      const what = `${id}: ${live} has schema ${version}, this release knows ${known}`;
      if (manifest.entries.some((/** @type {any} */ e) => e.service === id && e.kind === 'db')) { unfit.push(what); continue; }
      this.#moveAside(live, runId, true);
      moved.push(`${what}; it is newer than the snapshot and was moved to ${live}.before-restore-${runId}`);
    }
    return { moved, unfit };
  }

  /** @param {string} dir @param {string[]} [services] */
  #plan(dir, services) {
    const manifest = Snapshot.#loadManifest(dir);
    const wanted = services ?? [...new Set(manifest.entries.map((/** @type {any} */ e) => e.service))];
    for (const id of wanted) if (!ALL_SERVICES.includes(id)) throw new Error(`unknown service "${id}"`);

    // Validate everything before touching anything: files present and hash-correct, symlink-free,
    // paths that stay inside the snapshot and inside the target service folder, and every database
    // opens cleanly (including the forward-version guard) from a staged copy (`restore`).
    /** @type {any[]} */
    const plan = [];
    const snapshotRoot = Snapshot.#realPath(dir);
    /** @type {Set<string>} */
    const targets = new Set();
    for (const entry of manifest.entries) {
      if (!wanted.includes(entry.service)) continue;
      const label = `${entry.service}/${entry.path}`;
      const serviceDir = join(this.root, entry.service);
      const src = Snapshot.#assertInside(dir, join(dir, entry.service, entry.path));
      if (!existsSync(src)) throw new Error(`${label}: missing from snapshot (incomplete backup)`);
      if (!Snapshot.#realPath(src).startsWith(snapshotRoot + sep)) throw new Error(`${label}: escapes ${dir}`);
      const actualHash = entry.kind === 'dir' ? Snapshot.#hashDir(src) : Snapshot.#hashFile(src);
      if (actualHash !== entry.sha256) throw new Error(`${label}: checksum mismatch (corrupt backup)`);
      Snapshot.#assertNoSymlinks(src);
      const target = this.#target(entry, serviceDir);
      const real = Snapshot.#realPath(target);
      if (targets.has(real)) throw new Error(`${label}: ${target} is also the target of another entry`);
      targets.add(real);
      if (pathInside(snapshotRoot, real) || pathInside(real, snapshotRoot)) throw new Error(`${label}: target ${target} overlaps the snapshot directory`);
      const st = statSync(target, { throwIfNoEntry: false });
      if (st && (entry.kind === 'dir' ? !st.isDirectory() : !st.isFile())) throw new Error(`${label}: ${target} is not a ${entry.kind === 'dir' ? 'directory' : 'file'}`);
      plan.push({ entry, src, target, serviceDir, label });
    }
    return { manifest, plan, wanted };
  }

  /**
   * Where an entry is restored to: the configured location for a database or any other entry that
   * carries a setting, the recorded path inside the service folder for the fixed ones.
   * @param {any} entry @param {string} serviceDir
   * @returns {string}
   */
  #target(entry, serviceDir) {
    const setting = entry.kind === 'db' ? 'DB_PATH' : entry.setting;
    if (setting === undefined) return Snapshot.#assertInside(serviceDir, join(serviceDir, entry.path));
    const known = Object.hasOwn(SETTINGS, setting) ? SETTINGS[setting] : null;
    const owned = known && (known.service === entry.service || (known.service === null && DB_SERVICES.includes(entry.service)));
    if (!owned || known.kind !== entry.kind) throw new Error(`${entry.service}/${entry.path}: unknown setting "${setting}" (corrupt backup)`);
    return locate(entry.service, serviceDir, setting).live;
  }

  /**
   * Phase-1 failure: revert whatever this call already moved aside; nothing was ever applied.
   * @param {{ item: any, aside: string|null|{ main: string|null, wal: string|null, shm: string|null } }[]} prepared @param {any} failedItem @param {unknown} err
   * @param {string[]} skipped @param {string} runId
   * @returns {RestoreResult}
   */
  #abortPrepare(prepared, failedItem, err, skipped, runId) {
    const rolledBack = [];
    const rollbackFailed = [];
    for (const { item, aside } of prepared) {
      if (Snapshot.#asideIsEmpty(aside)) { rolledBack.push(item.label); continue; }
      try {
        this.#revert(aside, item.target, 'rollback');
        rolledBack.push(item.label);
      } catch (revertErr) {
        rollbackFailed.push({ service: item.entry.service, path: item.entry.path, error: Snapshot.#msg(revertErr) });
      }
    }
    return {
      outcome: rollbackFailed.length ? 'rollback_incomplete' : 'rolled_back',
      restored: [],
      failed: { service: failedItem.entry.service, path: failedItem.entry.path, phase: 'prepare', error: Snapshot.#msg(err) },
      rolledBack,
      rollbackFailed,
      skipped,
      runId,
    };
  }

  /**
   * Phase-2 failure: revert the failed item itself plus every item already applied before it, each
   * from its own phase-1 aside copy.
   * @param {{ item: any, aside: string|null|{ main: string|null, wal: string|null, shm: string|null } }[]} applied @param {{ item: any, aside: string|null|{ main: string|null, wal: string|null, shm: string|null } }} failed
   * @param {unknown} err @param {string[]} skipped @param {string} runId
   * @returns {RestoreResult}
   */
  #rollbackApplied(applied, failed, err, skipped, runId) {
    const rolledBack = [];
    const rollbackFailed = [];
    for (const { item, aside } of [failed, ...[...applied].reverse()]) {
      try {
        this.#revert(aside, item.target, 'rollback');
        rolledBack.push(item.label);
      } catch (revertErr) {
        rollbackFailed.push({ service: item.entry.service, path: item.entry.path, error: Snapshot.#msg(revertErr) });
      }
    }
    return {
      outcome: rollbackFailed.length ? 'rollback_incomplete' : 'rolled_back',
      restored: [],
      failed: { service: failed.item.entry.service, path: failed.item.entry.path, phase: 'apply', error: Snapshot.#msg(err) },
      rolledBack,
      rollbackFailed,
      skipped,
      runId,
    };
  }

  /**
   * Open a staged copy of a database through the target service's own, current `Database` subclass
   * — the same constructor a real start would call, so a schema newer than this build supports
   * throws here (via `ConfigError`) rather than after the file is already in place, and a genuinely
   * older snapshot migrates forward exactly as a normal upgrade would.
   * @param {string} serviceDir
   * @param {string} dbFile
   * @param {any} entry
   */
  async #validateStagedDb(serviceDir, dbFile, entry) {
    const staged = join(mkdtempSync(join(tmpdir(), 'atc-restore-')), 'staged.db');
    Snapshot.#copyFile(dbFile, staged);
    const { Database } = await import(pathToFileURL(join(serviceDir, 'src/db.js')).href);
    const db = new Database(staged);
    try {
      db.ping();
      const { integrity_check: result } = /** @type {{ integrity_check: string }} */ (db.prepare('PRAGMA integrity_check').get());
      if (result !== 'ok') throw new Error(`${entry.service}/${entry.path}: PRAGMA integrity_check reports "${result}" (corrupt backup)`);
    } finally {
      db.close();
      rmSync(dirname(staged), { recursive: true, force: true });
    }
  }

  /**
   * Move one file/dir aside if it exists, otherwise a no-op. Shared by `#moveAside`'s main-target
   * call and its `-wal`/`-shm` sidecar calls — never gates on `_fault` itself (the caller already
   * did, once, for the main target only, so a db entry's fault injection fires exactly once per
   * phase, matching every other entry kind).
   * @param {string} target @param {string} runId
   * @returns {string|null}
   */
  #moveAsideOne(target, runId) {
    if (!existsSync(target)) return null;
    const aside = `${target}.before-restore-${runId}`;
    mkdirSync(dirname(aside), { recursive: true });
    renameSync(target, aside);
    return aside;
  }

  /**
   * Phase 1 primitive: move a live target aside if it exists, so phase 2 can freely overwrite it and
   * still have something to revert to. Returns the aside path, or `null` when there was nothing to
   * move (the target didn't exist before this restore — its correct "reverted" state is absent).
   *
   * For a `kind: 'db'` entry, a live SQLite database's `-wal`/`-shm` sidecar files are part of the
   * same logical unit as the main file, not separate content of their own (they are never listed in
   * the backup manifest — `#backupDb`'s `VACUUM INTO` already flattens the live WAL into one
   * consistent file, so there is nothing to back up in a sidecar). But on the *restore* side, a
   * stale `-wal` left sitting next to a freshly-restored main file gets replayed by SQLite the next
   * time anything opens it — silently reintroducing exactly the writes the restore was supposed to
   * discard (confirmed empirically: a real service process, not cleanly closed at restore time,
   * left a real, substantial `-wal` file; SQLite replayed it into the restored main file on next
   * open). So a db entry's sidecars are moved aside — and, on rollback, restored — as one atomic
   * unit with the main file, even though they were never part of the snapshot's own content.
   * @param {string} target @param {string} runId @param {boolean} isDb
   * @returns {string|null|{ main: string|null, wal: string|null, shm: string|null }}
   */
  #moveAside(target, runId, isDb) {
    if (this._fault('prepare', target)) throw new Error(`injected failure: prepare ${target}`);
    const main = this.#moveAsideOne(target, runId);
    if (!isDb) return main;
    return { main, wal: this.#moveAsideOne(`${target}-wal`, runId), shm: this.#moveAsideOne(`${target}-shm`, runId) };
  }

  /**
   * Whether an `#moveAside` result represents "nothing existed before this restore, for any part
   * of this entry".
   * @param {string|null|{ main: string|null, wal: string|null, shm: string|null }} aside
   */
  static #asideIsEmpty(aside) {
    if (aside === null) return true;
    if (typeof aside === 'object') return aside.main === null && aside.wal === null && aside.shm === null;
    return false;
  }

  /**
   * Phase 2 primitive: write the validated snapshot copy into `target` (which phase 1 already
   * cleared, directly or via `#moveAside` — including any stale `-wal`/`-shm` sidecars for a `db`
   * entry, so nothing stale is left for a later SQLite open to replay).
   * @param {any} entry @param {string} src @param {string} target
   */
  #applyContent(entry, src, target) {
    if (this._fault('apply', target)) throw new Error(`injected failure: apply ${target}`);
    mkdirSync(dirname(target), { recursive: true });
    if (entry.kind === 'dir') Snapshot.#copyDir(src, target);
    else Snapshot.#copyFile(src, target);
  }

  /** Revert one file/dir aside back to `target`, or just clear `target` when there was no aside. @param {string|null} aside @param {string} target */
  #revertOne(aside, target) {
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
    if (aside) renameSync(aside, target);
  }

  /**
   * Rollback primitive: discard whatever now sits at `target` (a phase-2 write, possibly partial)
   * and move the phase-1 aside copy back — or, when there was no aside copy (the target legitimately
   * didn't exist before), just clear `target` again. For a `db` entry, the main file and its
   * `-wal`/`-shm` sidecars are reverted together, as the one atomic unit `#moveAside` moved aside —
   * a rollback that restored the main file but dropped a sidecar would leave the service's next
   * SQLite open in an inconsistent, not-actually-pre-restore state. Throws (uncaught, by design — the
   * caller records it as a `rollbackFailed` entry) if an aside copy is itself gone or the filesystem
   * refuses.
   * @param {string|null|{ main: string|null, wal: string|null, shm: string|null }} aside @param {string} target @param {'rollback'} op
   */
  #revert(aside, target, op) {
    if (this._fault(op, target)) throw new Error(`injected failure: ${op} ${target}`);
    if (aside !== null && typeof aside === 'object') {
      this.#revertOne(aside.main, target);
      this.#revertOne(aside.wal, `${target}-wal`);
      this.#revertOne(aside.shm, `${target}-shm`);
      return;
    }
    this.#revertOne(aside, target);
  }

  /** @param {unknown} err */
  static #msg(err) {
    return err instanceof Error ? err.message : String(err);
  }

  /**
   * `VACUUM INTO` a live database file into a fresh, consistent snapshot file — safe to run without
   * stopping the service: it takes its own read-consistent view, even under concurrent WAL writers.
   * @param {string} dbPath @param {string} outFile
   * @returns {number} the source database's schema version
   */
  static #backupDb(dbPath, outFile) {
    mkdirSync(dirname(outFile), { recursive: true });
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const { user_version: schemaVersion } = /** @type {{ user_version: number }} */ (db.prepare('PRAGMA user_version').get());
      db.prepare('VACUUM INTO ?').run(outFile);
      chmodSync(outFile, statSync(dbPath).mode & 0o777);
      return schemaVersion;
    } finally {
      db.close();
    }
  }

  /** @param {string} dir */
  static #loadManifest(dir) {
    const path = join(dir, 'manifest.json');
    if (!existsSync(path)) throw new Error(`${dir}: not a snapshot (no manifest.json)`);
    /** @type {any} */
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new Error(`${dir}: manifest.json is not valid JSON (corrupt backup)`);
    }
    if (!MANIFEST_VERSIONS.includes(manifest.manifestVersion) || !Array.isArray(manifest.entries)) {
      throw new Error(`${dir}: manifest.json is not a recognised snapshot manifest (corrupt or incompatible backup)`);
    }
    return manifest;
  }

  /** Refuse a snapshot or target path that would resolve outside `root` (traversal/symlink guard). @param {string} root @param {string} target */
  static #assertInside(root, target) {
    if (!pathInside(root, target)) throw new Error(`${target}: escapes ${root}`);
    return resolve(target);
  }

  /** @param {string} path */
  static #assertNoSymlinks(path) {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) throw new Error(`${path}: is a symlink (unsafe in a backup)`);
    if (st.isDirectory()) for (const child of readdirSync(path)) Snapshot.#assertNoSymlinks(join(path, child));
  }

  /**
   * Copies file bytes AND permission bits — a plain `writeFileSync` would otherwise create `dest`
   * at the process umask's default (typically world-readable), silently loosening a private key's
   * `0600` on every backup/restore round-trip. Best-effort on non-POSIX filesystems (`chmodSync`
   * has limited effect on Windows — see `atc-stack/docs/BACKUP.md`).
   * @param {string} src @param {string} dest
   */
  static #copyFile(src, dest) {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest, constants.COPYFILE_EXCL);
    chmodSync(dest, statSync(src).mode & 0o777);
  }

  /** @param {string} src @param {string} dest */
  static #copyDir(src, dest) {
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(src)) {
      const s = join(src, name);
      const d = join(dest, name);
      if (lstatSync(s).isSymbolicLink()) throw new Error(`${s}: is a symlink (unsafe in a backup)`);
      if (statSync(s).isDirectory()) Snapshot.#copyDir(s, d);
      else Snapshot.#copyFile(s, d);
    }
  }

  /** In pieces: a database may be larger than memory, or than the 2 GiB one read can return. @param {string} path */
  static #hashFile(path) {
    const hash = createHash('sha256');
    const piece = Buffer.allocUnsafe(4 * 1024 * 1024);
    const fd = openSync(path, 'r');
    try {
      for (let n = readSync(fd, piece); n > 0; n = readSync(fd, piece)) hash.update(piece.subarray(0, n));
    } finally {
      closeSync(fd);
    }
    return hash.digest('hex');
  }

  /** Deterministic aggregate hash of a directory's contents (sorted relative paths). @param {string} path */
  static #hashDir(path) {
    const files = Snapshot.#listFiles(path).sort();
    const hash = createHash('sha256');
    for (const rel of files) hash.update(`${rel}\0${Snapshot.#hashFile(join(path, rel))}\n`);
    return hash.digest('hex');
  }

  /** @param {string} dir @param {string} [prefix] @returns {string[]} */
  static #listFiles(dir, prefix = '') {
    /** @type {string[]} */
    const out = [];
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (statSync(abs).isDirectory()) out.push(...Snapshot.#listFiles(abs, rel));
      else out.push(rel);
    }
    return out;
  }

  /** True for a directory name {@link Snapshot.create} chose itself (an ISO timestamp with `:` and `.` replaced by `-`). @param {string} name */
  static isTimestampName(name) {
    return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(name);
  }

  static #timestamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
  }
}
