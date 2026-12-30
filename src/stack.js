import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EnvFile } from './env-file.js';
import { EnvKnobs } from './env-knobs.js';
import { runMaintenance } from './media-maintenance.js';
import { CONSOLE_ROLES, SERVICES } from './manifest.js';
import { Checkouts } from './checkouts.js';
import { InstallMode } from './install-mode.js';
import { SetupContext } from './setup-context.js';
import { TrustedProxies } from './trusted-proxies.js';
import { Snapshot } from './snapshot.js';
import { Installer } from './installer.js';
import { McpConfig } from './mcp-config.js';
import { REPOSITORIES } from './repository-catalog.js';
import { KeyRotation } from './key-rotation.js';
import { SecretFile } from './secret-file.js';
import { UpgradeJournal } from './upgrade-journal.js';
import { RouteRules } from './gateway-routes.js';

/**
 * One row of {@link Stack#matrix}: reachability plus a defensively-parsed `/v1/info`.
 * @typedef {{ id: string, url: string, ok: boolean } & ({ infoOk: true, version: string|null, apiVersion: string|null, schemaVersion: number|null, serviceCore: string|null, capabilities: string[] } | { infoOk: false, infoError: string })} MatrixRow
 */

/**
 * The commands: `install:all` (repository acquisition plus the existing lifecycle), `setup`
 * (dependencies, secrets, keys, env files, routes, console build, first admin), `up`/`down` (PM2),
 * `dev` (foreground, all processes, one terminal), `status` (health and readiness) and its
 * `matrix()` variant (Stage 7: version/contract matrix from each service's own `/v1/info`).
 */
export class Stack {
  /** Column width for service ids in console output: the longest id plus one space. */
  static ID_WIDTH = Math.max(...SERVICES.map((s) => s.id.length)) + 1;

  /** Canonical foreground entrypoint; only services that differ declare it in the manifest.
   * @param {import('./manifest.js').Service} service
   */
  static entry(service) {
    return service.entry ?? 'src/index.js';
  }

  /**
   * @param {object} o
   * @param {string} o.root
   * @param {(line: string) => void} [o.log]
   * @param {(cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe' }) => Promise<{ code: number, out: string }>} [o.exec]
   * @param {typeof fetch} [o.fetch]
   * @param {string} [o.stackDir] Actual stack checkout; independent of an explicit install root.
   * @param {(host: string, port: number) => Promise<boolean>} [o.probePort] True when something listens there; {@link Stack.portOpen} by default.
   */
  constructor({ root, log = (l) => console.log(l), exec = Stack.exec, fetch: f = fetch, stackDir = resolve(fileURLToPath(new URL('..', import.meta.url))), probePort = Stack.portOpen }) {
    this.root = root;
    this.stackDir = stackDir;
    this.log = log;
    this.exec = exec;
    this.fetch = f;
    this.probePort = probePort;
    /** Called before `setup` or `up` writes a configuration file. @type {((path: string, text: string) => void)|undefined} */ this.onWrite = undefined;
  }

  /**
   * Acquire, verify, install, configure, start, and verify the complete sibling suite.
   * Repository mechanics live in Installer; setup and PM2 supervision remain the existing paths.
   * @param {{ ref?: string, start?: boolean, splitWorkers?: boolean, dryRun?: boolean, host?: string, local?: boolean, adminUsername?: string, adminPassword?: string, readinessTimeoutMs?: number }} [o]
   */
  async installAll(o = {}) {
    return new Installer({ root: this.root, stackDir: this.stackDir, stack: this, exec: this.exec, log: this.log }).install(o);
  }

  /**
   * @param {{ host?: string, local?: boolean, install?: boolean, adminUsername?: string, adminPassword?: string }} [o]
   *   `host` and `local` undefined: the installation keeps its own ({@link InstallMode}); a first setup is local on loopback.
   */
  async setup({ host: askedHost, local: askedLocal, install = false, adminUsername = 'admin', adminPassword } = {}) {
    const mode = InstallMode.resolve(this.root, { host: askedHost, local: askedLocal });
    for (const s of SERVICES) {
      const dir = join(this.root, s.id);
      if (!existsSync(join(dir, 'package.json'))) throw new Error(`${s.id}: folder ${dir} is missing; clone github.com/alitalipcalikoglu/${s.id} next to the others`);
      if (install || !existsSync(join(dir, 'node_modules'))) {
        this.log(`${s.id}: npm ci`);
        await this.#run(dir, ['npm', 'ci', '--no-audit', '--no-fund']);
      }
    }
    const ctx = new SetupContext({ root: this.root, ...mode, run: (id, argv) => this.#run(join(this.root, id), argv), log: this.log });
    // Before compute: it must see what the operator had, and stops here when it cannot carry it over.
    const migrated = TrustedProxies.migrate(ctx);
    await ctx.compute();
    InstallMode.record(ctx.env('atc-console'), mode);
    for (const id of migrated) this.#logMigrated(id, ctx.env(id));
    // The MCP server's own keys, issued with the other keys so every service .env carries them.
    const mcp = new McpConfig({ stackDir: this.stackDir });
    const mcpEnv = mcp.issue(ctx, { readOnly: mcp.savedReadOnly() });
    ctx.save((path, text) => { mkdirSync(dirname(path), { recursive: true }); this.#keepRoutes(path, text); this.onWrite?.(path, text); SecretFile.write(path, text); this.log(`wrote ${path.replace(`${this.root}/`, '')}`); });
    const files = mcp.write(mcpEnv);
    this.#restrictSecrets();
    this.log(`wrote ${files.envPath} and ${files.jsonPath} (0600; MCP keys)`);
    for (const line of [...TrustedProxies.notices(ctx), ...this.routeWarnings()]) this.log(line);
    const exposed = InstallMode.exposed(this.root);
    if (exposed.length) this.log(`WARNING: settings of a local installation are on in services other hosts can reach: ${exposed.join('; ')}; set HOST=127.0.0.1 there or turn them off`);
    const admin = await this.#firstAdmin(adminUsername, adminPassword);
    return { services: SERVICES.map((s) => ({ id: s.id, url: ctx.url(s.id) })), admin };
  }

  /**
   * Give the key `holder` uses to call `issuer` a new secret on both sides (the issuer's key list,
   * the holder's `.env`, the MCP files) and change nothing else; role and scopes stay. `all` rotates
   * every key the issuer has, `expires` sets (or with `null` removes) the `@YYYY-MM-DD` expiry on the
   * rotated keys. The old secret stops working once both services are restarted (`npm run up`).
   * See {@link KeyRotation}.
   * @param {{ issuer: string, holder?: string, all?: boolean, expires?: string|null }} o
   */
  async rotateKey(o) {
    const last = new UpgradeJournal(this).read();
    if (last?.kind === 'rollback' && !last.completed) throw new Error(`a rollback is unfinished and would replace the new secret; finish it first: "npm run rollback -- ${last.snapshot}"`);
    return new KeyRotation({ root: this.root, stackDir: this.stackDir, log: this.log }).run(o);
  }

  /** Who may call which service, with roles and expiry; no secrets. */
  listKeys() {
    return SetupContext.forInstallation(this.root, { run: () => { throw new Error('keys runs no commands'); }, log: this.log }).keyList();
  }

  /**
   * Issue (or re-role) the MCP server's keys and rewrite mcp.env and .mcp.json, without a full
   * setup. Services whose key list changed need a restart (`npm run up`) to accept the new key.
   * @param {{ readOnly?: boolean }} [o] `readOnly` undefined keeps the saved mode.
   */
  mcpConfig({ readOnly } = {}) {
    const ctx = SetupContext.forInstallation(this.root, { run: () => { throw new Error('mcp:config runs no commands'); }, log: this.log });
    const mcp = new McpConfig({ stackDir: this.stackDir });
    const mode = readOnly ?? mcp.savedReadOnly();
    const before = new Map(SERVICES.filter((s) => s.keysVar).map((s) => [s.id, ctx.env(s.id).get(/** @type {string} */ (s.keysVar))]));
    const env = mcp.issue(ctx, { readOnly: mode });
    const changed = SERVICES.filter((s) => s.keysVar && ctx.env(s.id).get(/** @type {string} */ (s.keysVar)) !== before.get(s.id)).map((s) => s.id);
    ctx.save((path, text) => { if (changed.some((id) => path === join(this.root, id, '.env'))) SecretFile.write(path, text); });
    return { ...mcp.write(env), readOnly: mode, changed, json: mcp.json(env) };
  }

  /**
   * Start everything under PM2 (installed globally) in manifest order, then wait for `/ready`.
   * First, every service whose `.env` lacks a key its `.env.example` lists gets that key written
   * (see {@link Stack#syncEnv}), so a service updated to a release with a new knob starts with it.
   * Never stops at the first failure: every service is attempted, and the result names what did
   * not start and what did not become ready, so `stack up` can exit non-zero with a summary.
   * Before starting, the other topology's PM2 apps of every split-capable service are deleted
   * (`<id>` when starting split, `<id>-api`/`<id>-worker` when starting combined), so a switch
   * between `up` and `up --split-workers` never leaves two processes fighting for one port. A port
   * that is already taken by a process PM2 does not manage is reported as a failure instead of
   * handing PM2 an app that crash-loops on `EADDRINUSE`.
   * @param {{ splitWorkers?: boolean, readyTimeoutMs?: number }} [o]
   *   `splitWorkers`: for every service that ships a split template (`Service#splitWorkers` —
   *   notify, scheduler, webhook-out today), start `<id>-api` + `<id>-worker` instead of the
   *   single combined app, via a freshly generated (never committed) ecosystem file — see
   *   {@link Stack#generateSplitEcosystem}. Every other service is unaffected either way.
   *   `readyTimeoutMs`: how long to wait for every `/ready` (default {@link Stack.READY_TIMEOUT_MS}; 0 skips the wait).
   * @returns {Promise<{ rows: { id: string, url: string, ok: boolean }[], failed: string[], ok: boolean }>}
   *   `failed`: services PM2 could not start or whose port a foreign process holds; `ok`: nothing failed and every service is ready.
   */
  async up({ splitWorkers = false, readyTimeoutMs = Stack.READY_TIMEOUT_MS } = {}) {
    await this.#requirePm2();
    await this.#syncEnv();
    for (const line of [...this.proxyNotices(), ...this.routeWarnings()]) this.log(line);
    this.#restrictSecrets();
    for (const s of SERVICES) {
      if (!s.splitWorkers) continue;
      for (const name of splitWorkers ? [s.id] : [`${s.id}-api`, `${s.id}-worker`]) await this.#run(this.root, ['pm2', 'delete', name, '--silent']).catch(() => {});
    }
    const managed = new Set(await this.managedApps() ?? []);
    /** @type {string[]} */ const failed = [];
    for (const s of SERVICES) {
      const dir = join(this.root, s.id);
      const names = splitWorkers && s.splitWorkers ? [`${s.id}-api`, `${s.id}-worker`] : [s.id];
      const { host, port } = this.#hostPort(s.id);
      if (!names.some((n) => managed.has(n)) && await this.probePort(host, port)) {
        this.log(`${s.id}: ${host}:${port} is already in use by a process PM2 does not manage; not started`);
        failed.push(s.id);
        continue;
      }
      const file = splitWorkers && s.splitWorkers ? this.generateSplitEcosystem(s) : 'ecosystem.config.cjs';
      this.log(`${s.id}: pm2 startOrRestart ${file}`);
      try {
        await this.#run(dir, ['pm2', 'startOrRestart', file, '--silent']);
      } catch (err) {
        this.log(`${s.id}: ${err instanceof Error ? err.message : String(err)}`);
        failed.push(s.id);
      }
    }
    await this.#run(this.root, ['pm2', 'save', '--silent']).catch(() => {});
    const rows = await this.waitReady(readyTimeoutMs);
    for (const r of rows) this.log(`${r.id.padEnd(Stack.ID_WIDTH)} ${r.ok ? 'ready' : 'NOT READY'}  ${r.url}`);
    return { rows, failed, ok: failed.length === 0 && rows.every((r) => r.ok) };
  }

  /** Every generated file that holds secrets, whether it exists or not. @param {{ root: string, stackDir: string }} o */
  static secretFiles({ root, stackDir }) {
    const mcp = new McpConfig({ stackDir });
    return [
      ...SERVICES.map((s) => join(root, s.id, '.env')),
      join(root, 'atc-gateway', 'routes.json'), join(root, 'atc-console', 'services.json'),
      mcp.envPath, mcp.jsonPath,
    ];
  }

  /**
   * Make every generated file that holds secrets owner-only, including ones an earlier release or a
   * hand copy left world-readable. The services run as the user who runs the stack, so they still
   * read them.
   */
  #restrictSecrets() {
    for (const path of Stack.secretFiles(this)) if (SecretFile.restrict(path)) this.log(`${path.replace(`${this.root}/`, '')}: mode set to 0600`);
  }

  /**
   * Keys a service's `.env.example` lists that its `.env` lacks, by service id. A service without
   * `.env` is not listed: `setup` creates it.
   * @returns {Map<string, string[]>}
   */
  missingEnvKeys() {
    /** @type {Map<string, string[]>} */
    const out = new Map();
    for (const s of SERVICES) {
      const own = join(this.root, s.id, '.env');
      const example = join(this.root, s.id, '.env.example');
      if (!existsSync(own) || !existsSync(example)) continue;
      const have = EnvFile.load(own);
      const missing = EnvFile.load(example).keys().filter((k) => !have.has(k));
      if (missing.length) out.set(s.id, missing);
    }
    return out;
  }

  /** See {@link TrustedProxies.notices}; judged by the files on disk, empty until every service has one. */
  proxyNotices() {
    if (SERVICES.some((s) => !existsSync(join(this.root, s.id, '.env')))) return [];
    return TrustedProxies.notices(this.#installedContext());
  }

  /** What the gateway's routes on disk open that they should not. See {@link RouteRules.findings}. */
  routeWarnings() {
    const routes = this.#routesDocument()?.routes;
    if (!Array.isArray(routes)) return [];
    const { broad, shared } = RouteRules.findings(routes);
    return [...broad, ...shared].map((line) => `WARNING: ${line}`);
  }

  get #routesPath() {
    return join(this.root, 'atc-gateway', 'routes.json');
  }

  /** @returns {any} the gateway's routes.json, or `null` before the first setup */
  #routesDocument() {
    return existsSync(this.#routesPath) ? JSON.parse(readFileSync(this.#routesPath, 'utf8')) : null;
  }

  /** Back up routes.json when `text` is about to change it. @param {string} path @param {string} text */
  #keepRoutes(path, text) {
    if (path !== this.#routesPath || !existsSync(path)) return;
    const before = readFileSync(path, 'utf8');
    if (before === text) return;
    this.log(`atc-gateway: previous routes.json kept as ${RouteRules.backup(path, before).replace(`${this.root}/`, '')}`);
  }

  /** @param {string} id @param {EnvFile} env */
  #logMigrated(id, env) {
    const value = env.get(TrustedProxies.NAME) ?? '';
    const gateway = value !== '' && TrustedProxies.managed(env);
    this.log(`${id}: .env: ${TrustedProxies.OLD.join(' and ')} replaced by TRUSTED_PROXIES=${value}${gateway ? ' (the gateway; another proxy that calls this service directly has to be added by hand)' : ''}`);
  }

  /** A context that judges by the files on disk and runs nothing. */
  #installedContext() {
    return SetupContext.forInstallation(this.root, { run: () => { throw new Error('reading the installation runs no commands'); } });
  }

  /**
   * The setup write step, limited to what `up` needs and without an interview or a host change:
   * the manifest is computed in memory like `setup` does, then only the missing keys are written to
   * the `.env` of the services that lack them (the manifest value when it sets one, the
   * `.env.example` value otherwise), plus the key list of any issuer whose list changed, the actor
   * signing secrets (with `actorSigningKeyEnv` in the console's services.json), atc-media's end-user
   * quota, the replacement of the old auth route in routes.json, `TRUSTED_PROXIES` in place of
   * `TRUST_PROXY` and `TRUST_PROXY_HOPS`, and the defaults a release moved ({@link EnvKnobs.MOVED}). Everything else in every `.env` stays byte for byte.
   * @returns {Promise<string[]>} the services whose files changed
   */
  async #syncEnv() {
    const missing = this.missingEnvKeys();
    const disk = new Map(SERVICES.filter((s) => existsSync(join(this.root, s.id, '.env'))).map((s) => [s.id, EnvFile.load(join(this.root, s.id, '.env'))]));
    if (!missing.size && !this.#staleWiring(disk)) return [];
    const ctx = SetupContext.forInstallation(this.root, { run: (id, argv) => this.#run(join(this.root, id), argv), log: this.log });
    TrustedProxies.migrate(ctx);
    await ctx.compute();
    const originals = new Map([...disk].map(([id, e]) => [id, e.toString()]));
    const consoleEnv = disk.get('atc-console');
    for (const s of SERVICES) {
      const own = disk.get(s.id);
      if (!own) continue;
      const computed = ctx.env(s.id);
      const keys = missing.get(s.id) ?? [];
      const example = keys.length ? EnvFile.load(join(this.root, s.id, '.env.example')) : null;
      EnvKnobs.moveDefaults(s.id, own); // before the keys: a missing key tells the file is an older one; compute() logged it
      for (const k of keys) own.set(k, computed.get(k) ?? example?.get(k) ?? '');
      if (s.keysVar && computed.get(s.keysVar) !== own.get(s.keysVar)) own.set(s.keysVar, computed.get(s.keysVar) ?? '');
      // atc-media refuses to start with an end-user key that has no quota.
      if (s.id === 'atc-media' && (computed.get('KEY_QUOTA_BYTES') ?? '') !== (own.get('KEY_QUOTA_BYTES') ?? '')) own.set('KEY_QUOTA_BYTES', computed.get('KEY_QUOTA_BYTES') ?? '');
      const outdated = TrustedProxies.outdated(own);
      if (outdated || keys.includes(TrustedProxies.NAME) || TrustedProxies.managed(own)) TrustedProxies.copy(computed, own);
      const variable = s.console?.actorSigningKeyEnv;
      if (variable && consoleEnv) {
        for (const k of ['ACTOR_KEYS', 'ACTOR_SIGNING_KEY']) if (!own.get(k)) own.set(k, computed.get(k) ?? '');
        if (consoleEnv.get(variable) !== own.get('ACTOR_SIGNING_KEY')) consoleEnv.set(variable, own.get('ACTOR_SIGNING_KEY') ?? '');
      }
      if (keys.length) this.log(`${s.id}: .env gained ${keys.join(', ')}`);
      if (outdated) this.#logMigrated(s.id, own);
    }
    // Compared after the loop: services fill in the console's variables too.
    const changed = new Set([...disk].filter(([id, e]) => e.toString() !== originals.get(id)).map(([id]) => id));
    const writes = [...changed].map((id) => ({ path: join(this.root, id, '.env'), text: /** @type {EnvFile} */ (disk.get(id)).toString() }));
    const services = this.#consoleServicesWithSigning();
    if (services) {
      writes.push(services);
      changed.add('atc-console');
      this.log('atc-console: services.json gained actorSigningKeyEnv');
    }
    const routes = this.#replacedRoutes(ctx);
    if (routes) {
      this.#keepRoutes(routes.path, routes.text);
      writes.push(routes);
      changed.add('atc-gateway');
      this.log('atc-gateway: routes.json: the old auth-public route is replaced by auth-public (/api/auth/v1/auth/) and auth-signup (POST /api/auth/v1/users only)');
    }
    for (const w of writes) this.onWrite?.(w.path, w.text);
    SecretFile.writeAll(writes);
    return [...changed];
  }

  /** routes.json with the old auth route replaced, or `null` when there is none to replace. @param {SetupContext} ctx */
  #replacedRoutes(ctx) {
    const doc = this.#routesDocument();
    if (!Array.isArray(doc?.routes)) return null;
    const routes = ctx.replaceOldAuthRoute(doc.routes);
    return routes === doc.routes ? null : { path: this.#routesPath, text: `${JSON.stringify({ ...doc, routes }, null, 2)}\n` };
  }

  /**
   * Whether an existing install still has something a service or the console would refuse, or lacks a
   * role the console needs, although no `.env` key is missing.
   * @param {Map<string, EnvFile>} disk
   */
  #staleWiring(disk) {
    if ([...disk.values()].some((e) => TrustedProxies.outdated(e))) return true;
    const consoleEnv = disk.get('atc-console');
    for (const s of SERVICES) {
      const own = disk.get(s.id);
      const variable = s.console?.actorSigningKeyEnv;
      if (!own || !variable) continue;
      const secret = own.get('ACTOR_SIGNING_KEY') ?? '';
      if (own.get('ACTOR_KEYS') && !secret) return true;
      if (consoleEnv && secret && consoleEnv.get(variable) !== secret) return true;
    }
    const key = SetupContext.keyEntries(disk.get('atc-auth')?.get('AUTH_API_KEYS')).find((k) => k.holder === 'atc-console');
    if (key && key.role !== CONSOLE_ROLES['atc-auth']) return true;
    const gateway = SetupContext.keyEntries(disk.get('atc-auth')?.get('AUTH_API_KEYS')).find((k) => k.holder === 'atc-gateway');
    if (gateway && !gateway.scopes.split('+').includes('proxy')) return true;
    const media = SetupContext.keyEntries(disk.get('atc-media')?.get('MEDIA_API_KEYS')).find((k) => k.holder === 'atc-gateway');
    if (media && (media.role !== 'readwrite' || media.scopes !== 'enduser')) return true;
    if (disk.size === SERVICES.length && this.#replacedRoutes(this.#installedContext())) return true;
    if (disk.size === SERVICES.length && TrustedProxies.stale(this.#installedContext())) return true;
    return this.#consoleServicesWithSigning() !== null;
  }

  /** The console's services.json with `actorSigningKeyEnv` added where it is missing, or `null` when nothing is. */
  #consoleServicesWithSigning() {
    const path = join(this.root, 'atc-console', 'services.json');
    if (!existsSync(path)) return null;
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    let added = false;
    for (const entry of Array.isArray(doc.services) ? doc.services : []) {
      const variable = SERVICES.find((s) => s.id === entry.id)?.console?.actorSigningKeyEnv;
      if (!variable || entry.actorSigningKeyEnv) continue;
      entry.actorSigningKeyEnv = variable;
      added = true;
    }
    return added ? { path, text: `${JSON.stringify(doc, null, 2)}\n` } : null;
  }

  /** Delete every PM2 app of every service, whichever topology (`<id>`, or `<id>-api` and `<id>-worker`) was started. */
  async down() {
    await this.#requirePm2();
    for (const s of [...SERVICES].reverse()) {
      const names = s.splitWorkers ? [s.id, `${s.id}-api`, `${s.id}-worker`] : [s.id];
      for (const name of names) await this.#run(this.root, ['pm2', 'delete', name, '--silent']).catch(() => {});
    }
    await this.#run(this.root, ['pm2', 'save', '--silent', '--force']).catch(() => {});
  }

  /**
   * Writes `<service>/ecosystem.split.generated.cjs` — two PM2 apps, `<id>-api` and `<id>-worker`,
   * running the service's own real `src/api-main.js`/`src/worker-main.js` entry points (Stage 6;
   * no new runtime code). Everything that isn't the script path and app name is read straight from
   * the service's own committed, already-shutdown-budget-validated `ecosystem.config.cjs` — the
   * combined app's `kill_timeout` (derived there from the service's real config ceilings) is reused
   * verbatim for `<id>-worker`, so this generator can never drift from that derivation or invent its
   * own. `<id>-api` gets a fixed, deliberately small `kill_timeout` (HTTP-only shutdown, no delivery
   * or send in flight there) matching the same constant already used in every service's own
   * commented-out split template. Never committed (the service's own `.gitignore` excludes the
   * generated filename); regenerated on every `stack up --split-workers`, so it is always
   * consistent with the currently checked-out `ecosystem.config.cjs`, never a stale copy.
   * @param {import('./manifest.js').Service} s
   * @returns {string} the generated file's name, relative to the service directory
   */
  generateSplitEcosystem(s) {
    const dir = join(this.root, s.id);
    const combinedPath = join(dir, 'ecosystem.config.cjs');
    const req = createRequire(pathToFileURL(join(dir, 'package.json')).href);
    delete req.cache[req.resolve(combinedPath)]; // always re-read the file currently on disk, never a stale require() cache entry
    const combined = /** @type {{ apps: any[] }} */ (req(combinedPath)).apps[0];
    const app = (/** @type {string} */ name, /** @type {string} */ script, /** @type {object} */ extra) => ({
      name, cwd: '__dirname', script,
      node_args: combined.node_args, exec_mode: 'fork', instances: 1,
      autorestart: true, exp_backoff_restart_delay: 200, max_restarts: 20, max_memory_restart: combined.max_memory_restart,
      wait_ready: true, merge_logs: true, env: { NODE_ENV: 'production' }, ...extra,
    });
    const apps = [
      app(`${s.id}-api`, 'src/api-main.js', { listen_timeout: 10_000, kill_timeout: Stack.SPLIT_API_KILL_TIMEOUT_MS }),
      app(`${s.id}-worker`, 'src/worker-main.js', { kill_timeout: combined.kill_timeout }),
    ];
    const text = `// Generated by "stack up --split-workers" from this service's own ecosystem.config.cjs — do not\n`
      + `// edit or commit (see .gitignore); regenerate any time by running that command again. The\n`
      + `// worker app's kill_timeout (${combined.kill_timeout}ms) is copied verbatim from the combined app\n`
      + `// in ecosystem.config.cjs, not re-derived here, so it can never drift from that file's own\n`
      + `// shutdown-budget reasoning.\n`
      + `module.exports = ${JSON.stringify({ apps }, null, 2).replace(/"__dirname"/g, '__dirname')};\n`;
    const outPath = join(dir, Stack.SPLIT_ECOSYSTEM_FILE);
    writeFileSync(outPath, text);
    return Stack.SPLIT_ECOSYSTEM_FILE;
  }

  /** Run every service in the foreground with prefixed logs; Ctrl-C stops all. Resolves when all exit. */
  async dev() {
    /** @type {import('node:child_process').ChildProcess[]} */
    const children = [];
    const stop = () => { for (const c of children) c.kill('SIGTERM'); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    for (const s of SERVICES) if (!existsSync(join(this.root, s.id, '.env'))) throw new Error(`${s.id}: no .env; run setup first`);
    const busy = await this.busyPorts();
    if (busy.length) throw new Error(`ports in use, nothing started: ${busy.map((b) => `${b.id} ${b.host}:${b.port}`).join(', ')}; stop those processes ("npm run down" for a PM2 stack) and run dev again`);
    for (const s of SERVICES) {
      const dir = join(this.root, s.id);
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `--env-file=${join(dir, '.env')}`, Stack.entry(s)], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      const tag = s.id.padEnd(Stack.ID_WIDTH);
      const pipe = (/** @type {import('node:stream').Readable|null} */ stream) => stream?.on('data', (d) => { for (const line of String(d).split('\n')) if (line) this.log(`${tag} ${Stack.pretty(line)}`); });
      pipe(child.stdout); pipe(child.stderr);
      child.on('error', (err) => this.log(`${tag} failed to start: ${err.message}`));
      child.on('exit', (code) => this.log(`${tag} exited (${code})`));
      children.push(child);
    }
    const ready = await this.waitReady(20_000);
    this.log('');
    for (const r of ready) this.log(`${r.id.padEnd(Stack.ID_WIDTH)} ${r.ok ? 'ready' : 'NOT READY'}  ${r.url}`);
    this.log(`\nconsole: ${SetupContext.service('atc-console') && this.#url('atc-console')}`);
    await Promise.all(children.map((c) => new Promise((resolve) => c.on('exit', resolve))));
  }

  /** Health and readiness of every service. */
  async status() {
    const rows = [];
    for (const s of SERVICES) {
      const url = this.#url(s.id);
      const health = await this.#probe(`${url}/health`);
      const ready = await this.#probe(`${url}/ready`);
      rows.push({ id: s.id, url, health, ready, ok: health === 200 && ready === 200 });
    }
    for (const r of rows) this.log(`${r.id.padEnd(Stack.ID_WIDTH)} ${r.ok ? 'ok  ' : 'DOWN'}  health=${r.health ?? '-'} ready=${r.ready ?? '-'}  ${r.url}`);
    return rows;
  }

  /**
   * Stage 7: version/contract matrix across every service, read from each one's own `/v1/info` —
   * an operator visibility tool, never a runtime coupling mechanism (per plan: NO STARTUP CHECK,
   * services with different `serviceCore` majors must keep starting and serving traffic
   * unaffected by this command; it only ever reads and reports).
   *
   * Reachability (`/health`+`/ready`) and the `/v1/info` fetch are independent and both fully
   * tolerant of failure per service: one unreachable, too-old (no `/v1/info` route yet, 404) or
   * malformed (non-JSON, or JSON that isn't an object) service never aborts the whole command or
   * throws — that row just carries `infoOk: false` and a human-readable `infoError`, every other
   * row still reports normally. Every `/v1/info` field is read defensively (wrong type / missing
   * -> `null`, matching the console About view's tolerance), so an older or partial contract shape
   * degrades to `null`s instead of a crash — a real mixed-version rollout must be able to run this
   * safely mid-migration.
   * @returns {Promise<MatrixRow[]>}
   */
  async matrix() {
    /** @type {MatrixRow[]} */
    const rows = [];
    for (const s of SERVICES) {
      const url = this.#url(s.id);
      const health = await this.#probe(`${url}/health`);
      const ready = await this.#probe(`${url}/ready`);
      const info = await this.#info(url);
      rows.push({ id: s.id, url, ok: health === 200 && ready === 200, ...info });
    }
    this.#printMatrix(rows);
    return rows;
  }

  /**
   * Tolerant `GET <url>/v1/info`: network failure, non-2xx (including a 404 from a service that
   * hasn't adopted the route yet), non-JSON body, or a JSON body that isn't an object all become
   * `{ infoOk: false, infoError }` rather than a thrown error. On success, each contract field is
   * read defensively — present but wrong-typed (or simply absent, an older/partial contract) reads
   * as `null`/`[]`, never crashes the caller.
   * @param {string} url
   * @returns {Promise<{ infoOk: true, version: string|null, apiVersion: string|null, schemaVersion: number|null, serviceCore: string|null, capabilities: string[] } | { infoOk: false, infoError: string }>}
   */
  async #info(url) {
    /** @type {Response} */
    let res;
    try {
      res = await this.fetch(`${url}/v1/info`, { signal: AbortSignal.timeout(3_000) });
    } catch (err) {
      return { infoOk: false, infoError: `unreachable: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!res.ok) return { infoOk: false, infoError: res.status === 404 ? 'no /v1/info (older version)' : `responded ${res.status}` };
    /** @type {any} */
    let body;
    try {
      body = await res.json();
    } catch {
      return { infoOk: false, infoError: 'malformed /v1/info response (not JSON)' };
    }
    if (!body || typeof body !== 'object') return { infoOk: false, infoError: 'malformed /v1/info response (not an object)' };
    return {
      infoOk: true,
      version: typeof body.version === 'string' ? body.version : null,
      apiVersion: typeof body.apiVersion === 'string' ? body.apiVersion : null,
      schemaVersion: typeof body.schemaVersion === 'number' ? body.schemaVersion : null,
      serviceCore: typeof body.serviceCore === 'string' ? body.serviceCore : null,
      capabilities: Array.isArray(body.capabilities) ? body.capabilities.filter((/** @type {unknown} */ c) => typeof c === 'string') : [],
    };
  }

  /** @param {MatrixRow[]} rows */
  #printMatrix(rows) {
    const col = (/** @type {string} */ s, /** @type {number} */ n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
    this.log([col('SERVICE', Stack.ID_WIDTH + 1), col('STATUS', 7), col('VERSION', 9), col('API', 5), col('SCHEMA', 7), col('SERVICE-CORE', 14), 'CAPABILITIES'].join(''));
    for (const r of rows) {
      const status = r.ok ? 'ok' : 'DOWN';
      const version = r.infoOk ? (r.version ?? '-') : '?';
      const api = r.infoOk ? (r.apiVersion ?? '-') : '?';
      const schema = r.infoOk ? String(r.schemaVersion ?? '-') : '?';
      const core = r.infoOk ? (r.serviceCore ?? '-') : '?';
      const caps = r.infoOk ? (r.capabilities.length ? r.capabilities.join(',') : '-') : `(${r.infoError})`;
      this.log([col(r.id, Stack.ID_WIDTH + 1), col(status, 7), col(version, 9), col(api, 5), col(schema, 7), col(core, 14), caps].join(''));
    }
    /** @type {Map<string, string[]>} */
    const majors = new Map();
    for (const r of rows) {
      if (!r.infoOk || !r.serviceCore) continue;
      const major = r.serviceCore.split('.')[0];
      majors.set(major, [...(majors.get(major) ?? []), r.id]);
    }
    if (majors.size > 1) {
      this.log(`\n⚠ serviceCore major version mismatch across services (informational only — no service refuses to start or serve traffic over this): ${[...majors.entries()].map(([m, ids]) => `v${m}.x: ${ids.join(', ')}`).join('  |  ')}`);
    }
  }

  /**
   * Snapshot every stateful service's database plus the non-database state a database restore
   * alone cannot reconstruct (media's blob storage, auth's JWT keys, gateway's routes.json,
   * console's services.json). Safe to run against a live stack — no service is stopped.
   * @param {{ dir?: string, keep?: number }} [o] `keep`: afterwards, delete the oldest snapshots under
   *   `<root>/backups` so that at most `keep` remain (only snapshots this command named by timestamp;
   *   an explicit `dir` is never pruned and disables pruning for that run).
   */
  async backup({ dir, keep } = {}) {
    const snapshot = new Snapshot({ root: this.root, exec: this.exec, log: this.log });
    const { dir: written, manifest } = await snapshot.create({ dir, code: await this.#commits() });
    this.log(`backup written to ${written} (${manifest.entries.length} items)`);
    /** @type {string[]} */ const pruned = [];
    if (keep !== undefined && dir === undefined) {
      if (!Number.isInteger(keep) || keep < 1) throw new Error('--keep must be a whole number of snapshots to keep, at least 1');
      const base = join(this.root, 'backups');
      const snapshots = readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory() && existsSync(join(base, e.name, 'manifest.json')) && Snapshot.isTimestampName(e.name))
        .map((e) => e.name).sort();
      for (const name of snapshots.slice(0, Math.max(0, snapshots.length - keep))) {
        rmSync(join(base, name), { recursive: true, force: true });
        pruned.push(join(base, name));
        this.log(`pruned ${join(base, name)}`);
      }
    }
    // The configuration kept for a rollback is of no use without its snapshot.
    const journal = new UpgradeJournal(this);
    const last = pruned.length ? journal.read() : null;
    if (last?.kind === 'upgrade' && last.completed && last.snapshot && pruned.includes(resolve(last.snapshot))) {
      journal.remove();
      this.log(`removed ${journal.dir}: it belonged to a pruned snapshot`);
    }
    return { dir: written, manifest, pruned };
  }

  /**
   * The commit every repository is on, for `rollback`. A repository with local changes is left out:
   * no commit describes its code.
   * @returns {Promise<Record<string, string>>}
   */
  async #commits() {
    const checkouts = new Checkouts({ root: this.root, stackDir: this.stackDir, exec: this.exec });
    /** @type {Record<string, string>} */ const out = {};
    for (const { id } of [...REPOSITORIES, { id: 'atc-stack' }]) {
      if (!existsSync(join(checkouts.dir(id), '.git'))) continue;
      const clean = await checkouts.changes(id).then((c) => c.length === 0, () => false);
      const head = clean ? await checkouts.head(id).catch(() => '') : '';
      if (/^[0-9a-f]{40}$/.test(head)) out[id] = head;
      else this.log(`${id}: uncommitted changes, so the snapshot does not record its commit; a rollback to it looks for the release tag`);
    }
    return out;
  }

  /**
   * Restore a snapshot written by {@link backup}. Stops the affected services under PM2, restores
   * their files (validated before anything is touched, and reverted as a whole if any item fails
   * partway — see {@link Snapshot.restore}), then starts exactly the PM2 apps it stopped, in the
   * topology they had. The code stays, so a service migrates an older snapshot when it starts; the way
   * back to an older release is `rollback`. An app that does not start, or a service that is not ready
   * in time, is an error, also when the data was restored.
   * - `restored`: starts the affected apps on the new snapshot and waits for `/ready`.
   * - `rolled_back`: the restore failed but every item is confirmed back at its original state —
   *   starts every affected service on that original state (safe: it's what was running before this
   *   call) and throws, so the caller still sees this as a failed restore.
   * - `rollback_incomplete`: the restore failed AND reverting at least one item also failed. Nothing
   *   is started — a stopped service is safer than one started against a file in an unknown state.
   *   Throws with every affected item's exact state (`rolledBack` vs `rollbackFailed`) for the
   *   operator to check by hand before starting anything.
   * @param {string} dir
   * A snapshot carries the signing keys of atc-auth and atc-audit. Where those on disk are others by
   * now, nothing happens until the operator says which ones to go on with.
   * @param {{ service?: string, credentials?: import('./credentials.js').CredentialMode }} [o] `service`:
   *   restrict to one; default every service the snapshot covers.
   */
  async restore(dir, { service, credentials } = {}) {
    await this.#requirePm2();
    const snapshot = new Snapshot({ root: this.root, exec: this.exec, log: this.log });
    const services = service ? [service] : undefined;
    const manifest = /** @type {{ entries: { service: string, packageVersion?: string }[] }} */ (JSON.parse(readFileSync(join(resolve(dir), 'manifest.json'), 'utf8')));
    const ids = services ?? [...new Set(manifest.entries.map((e) => e.service))];
    const older = manifest.entries.filter((e) => ids.includes(e.service) && existsSync(join(this.root, e.service, 'package.json')) && e.packageVersion !== undefined && e.packageVersion !== JSON.parse(readFileSync(join(this.root, e.service, 'package.json'), 'utf8')).version);
    if (older.length) this.log(`the snapshot is from another release (${[...new Set(older.map((e) => e.packageVersion))].join(', ')}); restore keeps the code, so the services migrate it when they start. To go back to that release run "npm run rollback -- ${resolve(dir)}" instead`);
    let keys;
    try {
      keys = snapshot.keyFiles(dir, { services });
    } catch (err) {
      throw new Error(`restore refused, nothing was changed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    const changed = [...keys.access, ...keys.data.map((d) => `${d} (verifies the anchors in the database)`)];
    if (changed.length && !credentials) throw new Error(`restore refused, nothing was changed: signing keys were replaced since the snapshot: ${changed.join('; ')}. Restoring would bring the old ones into use again, also any that leaked. Add --keep-credentials to restore the data and keep the keys in use now, or --old-credentials to bring the old ones back`);
    const keep = credentials === 'old' ? [] : credentials === 'keep' ? keys.keep : keys.rules;
    if (credentials !== 'old' && keys.changedRules.length) this.log(`${keys.changedRules.join(', ')}: changed since the snapshot and stays as it is now, so that no route or address comes back that was closed since; --old-credentials brings the snapshot's back`);
    if (credentials === 'keep' && keys.data.length && !keys.anchorsKept) this.log(`${keys.data.join(', ')}: goes back with the database, because the current anchor key does not verify its anchors; if it was replaced because it leaked, replace it again (atc-audit README, "Anchors")`);
    const names = (/** @type {string} */ id) => (SetupContext.service(id).splitWorkers ? [id, `${id}-api`, `${id}-worker`] : [id]);
    const managed = await this.managedApps({ running: true });
    if (!managed) throw new Error('restore refused, nothing was changed: PM2 does not say which apps it manages ("pm2 jlist"), so the stopped ones could not be started again');
    const apps = ids.flatMap((id) => names(id).filter((name) => managed.includes(name)).map((name) => ({ id, name })));
    const start = async () => {
      /** @type {string[]} */ const failed = [];
      for (const { name } of apps) {
        this.log(`${name}: pm2 start`);
        await this.#run(this.root, ['pm2', 'start', name, '--silent']).catch(() => failed.push(name));
      }
      const rows = apps.length ? await this.waitReady(Stack.READY_TIMEOUT_MS, [...new Set(apps.map((a) => a.id))]) : [];
      for (const r of rows) this.log(`${r.id.padEnd(Stack.ID_WIDTH)} ${r.ok ? 'ready' : 'NOT READY'}  ${r.url}`);
      const notReady = rows.filter((r) => !r.ok).map((r) => r.id);
      return [failed.length ? `PM2 could not start ${failed.join(', ')}` : '', notReady.length ? `not ready: ${notReady.join(', ')}` : ''].filter(Boolean).join('; ');
    };
    for (const { name } of apps) { this.log(`${name}: pm2 stop`); await this.#run(this.root, ['pm2', 'stop', name, '--silent']).catch(() => {}); }
    // A stopped PM2 app is not proof that nothing holds the database: a foreign process, an app
    // under another PM2 home or a stop that is still draining would have its files replaced
    // underneath it. Refuse unless every affected port is closed, and put back what was stopped.
    const stillOpen = await this.busyPorts(ids, Stack.PORT_CLOSE_WAIT_MS);
    if (stillOpen.length) {
      for (const { name } of apps) await this.#run(this.root, ['pm2', 'start', name, '--silent']).catch(() => this.log(`${name}: pm2 start failed`));
      throw new Error(`restore refused, nothing was changed: ${stillOpen.map((b) => `${b.id} still listens on ${b.host}:${b.port}`).join(', ')}; stop that process (pm2 stop, or the foreign process holding the port) and run restore again`);
    }
    let result;
    try {
      result = await snapshot.restore(dir, { services, keep });
    } catch (err) {
      // Refused by the validation, before any file was touched: the services go on as they were.
      const problem = await start();
      throw new Error(`restore refused, nothing was changed: ${err instanceof Error ? err.message : String(err)}${problem ? `. Starting the services again: ${problem}` : ''}`, { cause: err });
    }

    if (result.outcome === 'rollback_incomplete') {
      this.log(`\nCRITICAL: restore failed and rollback did not fully succeed. Nothing was restarted.`);
      this.log(`confirmed reverted to original: ${result.rolledBack.join(', ') || 'none'}`);
      this.log(`UNKNOWN STATE, needs manual inspection: ${result.rollbackFailed.map((r) => `${r.service}/${r.path} (${r.error})`).join(', ')}`);
      throw new Error(`restore failed and rollback is incomplete for: ${result.rollbackFailed.map((r) => `${r.service}/${r.path}`).join(', ')} — services left stopped, inspect .before-restore-${result.runId} copies before starting anything`);
    }

    const problem = await start();
    const idle = ids.filter((id) => !apps.some((a) => a.id === id));
    if (idle.length) this.log(`not started, because PM2 was not running them: ${idle.join(', ')}; start them with "npm run up"`);

    if (result.outcome === 'rolled_back') {
      throw new Error(`restore failed at ${result.failed?.service}/${result.failed?.path} (${result.failed?.phase}): ${result.failed?.error} — rolled back cleanly, ${problem ? `every service is on its original data, but ${problem}` : 'every service restarted on its original data'}`);
    }
    if (problem) throw new Error(`the data is restored from ${resolve(dir)}, but ${problem}. Inspect "pm2 logs <id>"; the replaced files are kept next to the data as .before-restore-${result.runId}`);
    return result;
  }

  /**
   * Post-production Phase 4: an operator-triggered, one-shot run of a service's real production
   * maintenance path (today: media only — see {@link runMaintenance}'s own doc for the trigger
   * mechanism decision). Safe to run alongside a live, already-running instance of the service —
   * never starts an HTTP listener, never touches anything the live process's own startup path
   * would treat as exclusively its own (no destructive `tmp/` wipe, no port bind).
   * @param {string} serviceId
   * @returns {Promise<import('../../atc-media/src/maintenance.js').MaintenanceResult>}
   */
  async maintenance(serviceId) {
    return runMaintenance(this.root, serviceId);
  }

  /** @param {string} id */
  #url(id) {
    const { host, port } = this.#hostPort(id);
    return `http://${host}:${port}`;
  }

  /** Bind host and port of a service from its `.env` (the manifest port on loopback before setup wrote one); loopback stands in for the wildcard bind. @param {string} id */
  #hostPort(id) {
    const path = join(this.root, id, '.env');
    const env = existsSync(path) ? EnvFile.load(path) : new EnvFile([]);
    const host = env.get('HOST');
    return { host: !host || host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host, port: Number(env.get('PORT') || SetupContext.port(id)) };
  }

  /**
   * Services whose port something is listening on. With `waitMs`, keeps probing that long for the
   * ports to close first (a stopped process releases its port a moment after `pm2 stop` returns).
   * @param {string[]} [ids] @param {number} [waitMs]
   * @returns {Promise<{ id: string, host: string, port: number }[]>}
   */
  async busyPorts(ids, waitMs = 0) {
    const deadline = Date.now() + waitMs;
    let pending = (ids ?? SERVICES.map((s) => s.id)).map((id) => ({ id, ...this.#hostPort(id) }));
    for (;;) {
      const open = [];
      for (const p of pending) if (await this.probePort(p.host, p.port)) open.push(p);
      pending = open;
      if (!pending.length || Date.now() >= deadline) return pending;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /**
   * Names of the apps PM2 manages right now; `null` when PM2 cannot tell.
   * @param {{ running?: boolean }} [o] `running`: leave out the ones that are stopped.
   * @returns {Promise<string[]|null>}
   */
  async managedApps({ running = false } = {}) {
    const r = await this.exec(this.root, ['pm2', 'jlist'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    try {
      const list = JSON.parse(r.out.slice(r.out.indexOf('[')));
      return Array.isArray(list) ? list.filter((a) => !running || a?.pm2_env?.status !== 'stopped').map((/** @type {{ name?: unknown }} */ a) => String(a?.name ?? '')) : null;
    } catch {
      return null;
    }
  }

  /** Whether the services PM2 manages were started with `--split-workers`. */
  async splitRunning() {
    const apps = await this.managedApps() ?? [];
    return SERVICES.some((s) => s.splitWorkers && apps.includes(`${s.id}-worker`));
  }

  /** @param {string} url */
  async #probe(url) {
    try {
      const res = await this.fetch(url, { signal: AbortSignal.timeout(3_000) });
      return res.status;
    } catch {
      return null;
    }
  }

  /** @param {number} timeoutMs @param {string[]} [ids] Restrict to these service ids; default every service. */
  async waitReady(timeoutMs, ids) {
    const deadline = Date.now() + timeoutMs;
    const pending = new Set(ids ?? SERVICES.map((s) => s.id));
    /** @type {{ id: string, url: string, ok: boolean }[]} */
    const out = [];
    while (pending.size && Date.now() < deadline) {
      const probes = await Promise.all([...pending].map(async (id) => {
        const url = this.#url(id);
        return { id, url, ready: await this.#probe(`${url}/ready`) === 200 };
      }));
      for (const probe of probes) if (probe.ready) { pending.delete(probe.id); out.push({ id: probe.id, url: probe.url, ok: true }); }
      if (pending.size) await new Promise((r) => setTimeout(r, 500));
    }
    for (const id of pending) out.push({ id, url: this.#url(id), ok: false });
    return out.sort((a, b) => SERVICES.findIndex((s) => s.id === a.id) - SERVICES.findIndex((s) => s.id === b.id));
  }

  /**
   * Create the console's first administrator when none exists, using the console's own classes.
   * @param {string} username
   * @param {string|undefined} password
   */
  async #firstAdmin(username, password) {
    const dir = join(this.root, 'atc-console');
    const env = EnvFile.load(join(dir, '.env'));
    const dbPath = join(dir, env.get('DB_PATH') || './data/console.db');
    mkdirSync(dirname(dbPath), { recursive: true });
    const mod = (/** @type {string} */ rel) => import(pathToFileURL(join(dir, rel)).href);
    const [{ Database }, { AdminStore }, { SessionStore }, { AuditStore }, { PasswordHasher }, { AdminService }] = await Promise.all([
      mod('src/db.js'), mod('src/store/admin-store.js'), mod('src/store/session-store.js'), mod('src/store/audit-store.js'), mod('src/crypto/password.js'), mod('src/domain/admin-service.js'),
    ]);
    const db = new Database(dbPath);
    try {
      const admins = new AdminStore(db);
      if (admins.byUsername(username) || admins.all().length > 0) return { username, password: null, created: false };
      const generated = password ?? Stack.password();
      const service = new AdminService({ admins, sessions: new SessionStore(db), audit: new AuditStore(db), hasher: new PasswordHasher({ logN: Number(env.get('SCRYPT_LOG_N') || 15) }) });
      await service.create({ username, name: 'Administrator', password: generated, role: 'admin' }, null, { ip: null, userAgent: 'atc-stack' });
      return { username, password: generated, created: true };
    } finally {
      db.close();
    }
  }

  async #requirePm2() {
    const r = await this.exec(this.root, ['pm2', '--version'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    if (r.code !== 0) throw new Error('pm2 is not installed; run "npm i -g pm2", or use "dev" to run everything in this terminal');
  }

  /** @param {string} cwd @param {string[]} argv */
  async #run(cwd, argv) {
    const r = await this.exec(cwd, argv);
    if (r.code !== 0) throw new Error(`${argv.join(' ')} failed in ${cwd} (exit ${r.code})`);
  }

  /** How long `up` waits for every `/ready` before reporting. The slowest start is the console's (adapter-node, ~5 s); migrations on a large database add to that. */
  static READY_TIMEOUT_MS = 60_000;

  /** How long `restore` gives a stopped service to release its port before refusing. */
  static PORT_CLOSE_WAIT_MS = 5_000;

  /**
   * True when a TCP connect to `host:port` succeeds, that is, something listens there. A refused
   * or timed-out connect counts as free; the caller decides what a busy port means.
   * @param {string} host @param {number} port @param {number} [timeoutMs]
   * @returns {Promise<boolean>}
   */
  static portOpen(host, port, timeoutMs = 1_000) {
    return new Promise((resolve) => {
      const socket = createConnection({ host, port });
      const done = (/** @type {boolean} */ open) => { socket.destroy(); resolve(open); };
      socket.setTimeout(timeoutMs, () => done(false));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  }

  /** Generated split-deployment ecosystem filename, relative to a service's own directory. */
  static SPLIT_ECOSYSTEM_FILE = 'ecosystem.split.generated.cjs';

  /**
   * `<id>-api`'s kill_timeout: fixed and small because an HTTP-only replica never has a delivery,
   * send or run in flight to drain — matches the constant already hand-written in every split-
   * capable service's own commented-out template (notify/scheduler/webhook-out `ecosystem.config.cjs`).
   */
  static SPLIT_API_KILL_TIMEOUT_MS = 15_000;

  /** Readable, URL-safe password: 4 groups of 5 base62 characters. */
  static password() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const bytes = randomBytes(20);
    const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
    return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
  }

  /** Turn a pino JSON line into `level msg` when it is one. @param {string} line */
  static pretty(line) {
    try {
      const j = JSON.parse(line);
      /** @type {Record<number, string>} */ const levels = { 10: 'trace', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' };
      if (typeof j.level === 'number' && j.msg) return `${levels[j.level] ?? j.level} ${j.msg}${j.err?.message ? `: ${j.err.message}` : ''}`;
    } catch { /* not JSON */ }
    return line;
  }

  /**
   * @param {string} cwd
   * @param {string[]} argv
   * @param {{ stdio?: 'inherit'|'pipe' }} [opts]
   * @returns {Promise<{ code: number, out: string }>}
   */
  static exec(cwd, argv, { stdio = 'inherit' } = {}) {
    return new Promise((resolve, reject) => {
      const [cmd, ...args] = argv;
      const executable = process.platform === 'win32' && ['npm', 'npx', 'pm2'].includes(cmd) ? `${cmd}.cmd` : cmd;
      const child = spawn(executable, args, { cwd, stdio: stdio === 'pipe' ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell: false });
      let out = '';
      child.stdout?.on('data', (d) => { out += d; });
      child.stderr?.on('data', (d) => { out += d; });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? 1, out }));
    });
  }
}
