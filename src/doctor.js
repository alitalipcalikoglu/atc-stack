import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { EnvFile } from './env-file.js';
import { InstallMode } from './install-mode.js';
import { SERVICES } from './manifest.js';
import { REPOSITORIES } from './repository-catalog.js';
import { RouteRules } from './gateway-routes.js';
import { SetupContext } from './setup-context.js';
import { Stack } from './stack.js';
import { TrustedProxies } from './trusted-proxies.js';

/**
 * @typedef {{ name: string, status: 'ok'|'warn'|'fail', detail: string }} Check
 *   `fail`: something `up`, `dev` or a service will trip over; `warn`: works today, needs attention.
 */

/**
 * `stack doctor`: the host and workspace facts an operator checks by hand before `up` or after an
 * incident, in one table: Node and PM2 versions, Docker, every repository and `.env`, which service
 * ports are open and who holds them, free disk, signing keys, API-key expiry and whether every
 * holder's `.env` still carries the secret its issuer lists, and whether the repositories sit on one
 * version. Read-only: it starts, stops and writes nothing.
 */
export class Doctor {
  /** Free space under which the disk check fails or warns. */
  static DISK_FAIL_BYTES = 1 * 1024 ** 3;
  static DISK_WARN_BYTES = 5 * 1024 ** 3;
  /** Keys expiring within this many days are a warning. */
  static EXPIRY_WARN_DAYS = 30;
  /** A running service whose HTTP `Date` header differs from the local clock by more than this warns (ms). */
  static CLOCK_SKEW_MS = 2_000;

  /**
   * @param {object} o
   * @param {string} o.root
   * @param {string} o.stackDir
   * @param {(cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe' }) => Promise<{ code: number, out: string }>} [o.exec]
   * @param {(host: string, port: number) => Promise<boolean>} [o.probePort]
   * @param {() => number} [o.now]
   * @param {string} [o.nodeVersion] Running Node version; `process.versions.node` by default.
   * @param {(path: string) => number} [o.freeBytes] Free bytes on the file system holding `path`.
   * @param {readonly { id: string }[]} [o.repositories]
   * @param {typeof fetch} [o.fetch] Used for the clock-skew probe only.
   */
  constructor({ root, stackDir, exec = Stack.exec, probePort = Stack.portOpen, now = Date.now, nodeVersion = process.versions.node, freeBytes = Doctor.freeBytes, repositories = REPOSITORIES, fetch: f = fetch }) {
    this.fetch = f;
    this.root = root;
    this.stackDir = stackDir;
    this.exec = exec;
    this.probePort = probePort;
    this.now = now;
    this.nodeVersion = nodeVersion;
    this.freeBytes = freeBytes;
    this.repositories = repositories;
  }

  /** @returns {Promise<{ checks: Check[], ok: boolean }>} */
  async run() {
    /** @type {Check[]} */
    const checks = [];
    checks.push(this.#node());
    checks.push(this.#stackVersion());
    checks.push(await this.#tool('pm2', ['pm2', '--version'], 'warn', '"npm i -g pm2"; "up", "down", "restore" and "upgrade" need it, "dev" does not'));
    checks.push(await this.#tool('docker', ['docker', '--version'], 'warn', 'optional: "compose" and "release:verify" need it'));
    checks.push(this.#repositories());
    checks.push(this.#envFiles());
    checks.push(await this.#ports());
    checks.push(this.#disk());
    checks.push(this.#signingKeys());
    checks.push(...this.#apiKeys());
    checks.push(this.#clientAddresses());
    checks.push(this.#exposure());
    checks.push(this.#gatewayRoutes());
    checks.push(this.#versions());
    checks.push(await this.#clock());
    return { checks, ok: checks.every((c) => c.status !== 'fail') };
  }

  /** @param {Check[]} checks */
  static table(checks) {
    const w = Math.max(...checks.map((c) => c.name.length));
    return checks.map((c) => `${c.status.toUpperCase().padEnd(4)} ${c.name.padEnd(w)}  ${c.detail}`).join('\n');
  }

  /** @param {string} path */
  static freeBytes(path) {
    const st = statfsSync(path);
    return Number(st.bavail) * Number(st.bsize);
  }

  /** @param {string} a @param {string} b Positive when `a` is newer. */
  static compareVersions(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
    return 0;
  }

  #node() {
    const engines = JSON.parse(readFileSync(join(this.stackDir, 'package.json'), 'utf8')).engines?.node ?? '>=22.13';
    const min = /(\d+\.\d+(?:\.\d+)?)/.exec(engines)?.[1] ?? '22.13';
    const ok = Doctor.compareVersions(this.nodeVersion, min) >= 0;
    /** @type {Check} */
    const check = { name: 'node', status: ok ? 'ok' : 'fail', detail: ok ? `v${this.nodeVersion} (requires ${engines})` : `v${this.nodeVersion} is older than the required ${engines}` };
    return check;
  }

  /** @param {string} name @param {string[]} argv @param {'warn'|'fail'} missing @param {string} hint @returns {Promise<Check>} */
  async #tool(name, argv, missing, hint) {
    const r = await this.exec(this.root, argv, { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    if (r.code !== 0) return { name, status: missing, detail: `not found: ${hint}` };
    return { name, status: 'ok', detail: r.out.trim().split('\n')[0] };
  }

  /** The release `installation-manifests/supported.json` names, next to the stack checkout's own version. @returns {Check} */
  #stackVersion() {
    const supported = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', 'supported.json'), 'utf8')).release;
    const own = String(JSON.parse(readFileSync(join(this.stackDir, 'package.json'), 'utf8')).version ?? '?');
    return { name: 'stack', status: 'ok', detail: own === supported ? `release ${supported} (supported.json)` : `checkout ${own}, supported.json names ${supported}` };
  }

  /**
   * Clock skew between this host and every running service, from the HTTP `Date` header of its
   * `/health` answer (one-second resolution, so the threshold is {@link Doctor.CLOCK_SKEW_MS}). On a
   * single host this catches a container or VM whose clock drifted: token expiry, key expiry, schedules
   * and TLS checks all trust it. Services that are not listening are skipped.
   * @returns {Promise<Check>}
   */
  async #clock() {
    const skewed = [];
    let probed = 0;
    for (const s of SERVICES) {
      const env = existsSync(join(this.root, s.id, '.env')) ? EnvFile.load(join(this.root, s.id, '.env')) : new EnvFile([]);
      const host = env.get('HOST');
      const port = Number(env.get('PORT') || s.port);
      const target = !host || host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      if (!(await this.probePort(target, port))) continue;
      try {
        const before = this.now();
        const res = await this.fetch(`http://${target}:${port}/health`, { signal: AbortSignal.timeout(3_000) });
        const header = res.headers.get('date');
        const remote = header ? Date.parse(header) : Number.NaN;
        if (Number.isNaN(remote)) continue;
        probed += 1;
        const skew = remote - before;
        if (Math.abs(skew) > Doctor.CLOCK_SKEW_MS) skewed.push(`${s.id} ${skew > 0 ? '+' : '-'}${(Math.abs(skew) / 1000).toFixed(1)} s`);
      } catch { /* not answering: the ports and status checks report that */ }
    }
    if (skewed.length) return { name: 'clock', status: 'warn', detail: `differs from this host by more than ${Doctor.CLOCK_SKEW_MS / 1000} s: ${skewed.join(', ')}; fix the host, VM or container clock (NTP)` };
    return { name: 'clock', status: 'ok', detail: probed ? `${probed} running service(s) within ${Doctor.CLOCK_SKEW_MS / 1000} s of this host` : 'no service running, nothing to compare' };
  }

  /** @returns {Check} */
  #repositories() {
    const missing = this.repositories.filter((r) => !existsSync(join(this.root, r.id, 'package.json'))).map((r) => r.id);
    if (missing.length) return { name: 'repositories', status: 'fail', detail: `missing: ${missing.join(', ')}; clone them next to the others or run "install:all"` };
    const deps = this.repositories.filter((r) => !existsSync(join(this.root, r.id, 'node_modules'))).map((r) => r.id);
    if (deps.length) return { name: 'repositories', status: 'warn', detail: `no node_modules in ${deps.join(', ')}; run "setup"` };
    return { name: 'repositories', status: 'ok', detail: `${this.repositories.length} present with dependencies installed` };
  }

  /** @returns {Check} */
  #envFiles() {
    const missing = SERVICES.filter((s) => !existsSync(join(this.root, s.id, '.env'))).map((s) => s.id);
    if (missing.length) return { name: 'env', status: 'fail', detail: `no .env in ${missing.join(', ')}; run "setup"` };
    const ports = SERVICES.filter((s) => Number(EnvFile.load(join(this.root, s.id, '.env')).get('PORT')) !== s.port).map((s) => s.id);
    if (ports.length) return { name: 'env', status: 'warn', detail: `PORT differs from the manifest in ${ports.join(', ')}; the console and the other services use the manifest port` };
    return { name: 'env', status: 'ok', detail: `${SERVICES.length} .env files, ports match the manifest` };
  }

  /** @returns {Promise<Check>} */
  async #ports() {
    const r = await this.exec(this.root, ['pm2', 'jlist'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    /** @type {Set<string>} */
    let managed = new Set();
    try {
      const list = JSON.parse(r.out.slice(r.out.indexOf('[')));
      managed = new Set(Array.isArray(list) ? list.map((/** @type {{ name?: unknown }} */ a) => String(a?.name ?? '')) : []);
    } catch { /* PM2 missing or not running: nothing is managed */ }
    const open = [];
    const foreign = [];
    for (const s of SERVICES) {
      const env = existsSync(join(this.root, s.id, '.env')) ? EnvFile.load(join(this.root, s.id, '.env')) : new EnvFile([]);
      const host = env.get('HOST');
      const port = Number(env.get('PORT') || s.port);
      if (!(await this.probePort(!host || host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host, port))) continue;
      open.push(s.id);
      if (![s.id, `${s.id}-api`, `${s.id}-worker`].some((n) => managed.has(n))) foreign.push(`${s.id} (${port})`);
    }
    if (foreign.length) return { name: 'ports', status: 'fail', detail: `held by a process PM2 does not manage: ${foreign.join(', ')}; "up" will not start those services` };
    if (!open.length) return { name: 'ports', status: 'ok', detail: `all ${SERVICES.length} service ports free (stack down)` };
    return { name: 'ports', status: 'ok', detail: `${open.length}/${SERVICES.length} listening, all under PM2` };
  }

  /** @returns {Check} */
  #disk() {
    const free = this.freeBytes(this.root);
    const gib = (free / 1024 ** 3).toFixed(1);
    if (free < Doctor.DISK_FAIL_BYTES) return { name: 'disk', status: 'fail', detail: `${gib} GiB free under ${this.root}; backups and SQLite checkpoints need room` };
    if (free < Doctor.DISK_WARN_BYTES) return { name: 'disk', status: 'warn', detail: `${gib} GiB free under ${this.root}` };
    return { name: 'disk', status: 'ok', detail: `${gib} GiB free under ${this.root}` };
  }

  /** @returns {Check} */
  #signingKeys() {
    const missing = [];
    if (!existsSync(join(this.root, 'atc-auth', 'keys', 'jwt-private.pem'))) missing.push('atc-auth/keys/jwt-private.pem');
    const auditEnv = join(this.root, 'atc-audit', '.env');
    const anchor = existsSync(auditEnv) ? EnvFile.load(auditEnv).get('ANCHOR_PRIVATE_KEY_PATH') : undefined;
    if (anchor && !existsSync(join(this.root, 'atc-audit', anchor))) missing.push(`atc-audit/${anchor.replace(/^\.\//, '')}`);
    if (missing.length) return { name: 'signing keys', status: 'fail', detail: `missing: ${missing.join(', ')}; run "setup" (or restore a backup: the keys are part of it)` };
    return { name: 'signing keys', status: 'ok', detail: anchor ? 'JWT and audit anchor keys present' : 'JWT key present (audit anchoring off)' };
  }

  /** See {@link TrustedProxies.risks} and {@link TrustedProxies.notices}. @returns {Check} */
  #clientAddresses() {
    const name = 'client addresses';
    if (SERVICES.some((s) => !existsSync(join(this.root, s.id, '.env')))) return { name, status: 'warn', detail: 'skipped: not every service has a .env yet' };
    try {
      const ctx = SetupContext.forInstallation(this.root, { run: () => { throw new Error('doctor runs no commands'); } });
      const notices = [...TrustedProxies.risks(ctx), ...TrustedProxies.notices(ctx)];
      return notices.length ? { name, status: 'warn', detail: notices.join(' ') } : { name, status: 'ok', detail: 'TRUSTED_PROXIES lists proxies only, and every service behind the gateway knows its address' };
    } catch (err) {
      return { name, status: 'fail', detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /** See {@link InstallMode.RELAXED}. @returns {Check} */
  #exposure() {
    const name = 'exposure';
    if (InstallMode.read(this.root).unfinished) return { name, status: 'fail', detail: 'a change to a public installation was interrupted, so services may still have settings that are only safe on loopback; run "npm run setup" to finish it' };
    const exposed = InstallMode.exposed(this.root);
    if (exposed.length) return { name, status: 'fail', detail: `settings that are only safe on loopback are on in services other hosts can reach: ${exposed.join('; ')}; set HOST=127.0.0.1 there or turn them off` };
    return { name, status: 'ok', detail: `no service other hosts can reach has ${Object.keys(InstallMode.RELAXED).join(', ')} loosened` };
  }

  /** See {@link RouteRules.findings}: an open auth route fails, a key shared between users warns. @returns {Check} */
  #gatewayRoutes() {
    const name = 'gateway routes';
    const path = join(this.root, 'atc-gateway', 'routes.json');
    if (!existsSync(path)) return { name, status: 'ok', detail: 'no routes.json yet' };
    try {
      const { broad, shared } = RouteRules.findings(JSON.parse(readFileSync(path, 'utf8')).routes ?? []);
      if (broad.length) return { name, status: 'fail', detail: [...broad, ...shared].join(' ') };
      return shared.length ? { name, status: 'warn', detail: shared.join(' ') } : { name, status: 'ok', detail: 'only sign-up and /v1/auth/ are public on atc-auth, and no key is shared between users who see each other\'s data' };
    } catch (err) {
      return { name, status: 'fail', detail: `atc-gateway/routes.json cannot be read: ${err instanceof Error ? err.name : 'error'}` };
    }
  }

  /** API-key expiry and issuer/holder agreement. @returns {Check[]} */
  #apiKeys() {
    if (SERVICES.some((s) => !existsSync(join(this.root, s.id, '.env')))) return [{ name: 'api keys', status: 'warn', detail: 'skipped: not every service has a .env yet' }];
    const ctx = SetupContext.forInstallation(this.root, { run: () => { throw new Error('doctor runs no commands'); } });
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const soon = new Date(this.now() + Doctor.EXPIRY_WARN_DAYS * 86_400_000).toISOString().slice(0, 10);
    const expired = [];
    const expiring = [];
    const mismatched = [];
    const mcpPath = join(this.stackDir, 'mcp.env');
    const mcpValues = existsSync(mcpPath) ? Object.values(EnvFile.load(mcpPath).toObject()) : [];
    for (const s of SERVICES) {
      if (!s.keysVar) continue;
      for (const k of SetupContext.keyEntries(ctx.env(s.id).get(s.keysVar), { placeholders: true })) {
        const label = `${k.holder} on ${s.id}`;
        if (k.expires && k.expires < today) expired.push(`${label} (${k.expires})`);
        else if (k.expires && k.expires <= soon) expiring.push(`${label} (${k.expires})`);
        if (EnvFile.PLACEHOLDER.test(k.secret)) { mismatched.push(`${label}: template placeholder`); continue; }
        const holderValues = k.holder === 'atc-mcp' ? mcpValues : SERVICES.some((h) => h.id === k.holder) ? Object.values(ctx.env(k.holder).toObject()) : null;
        if (holderValues && !holderValues.some((v) => v.includes(k.secret))) mismatched.push(`${label}: the holder's .env does not carry the secret`);
      }
    }
    /** @type {Check[]} */
    const out = [];
    if (expired.length) out.push({ name: 'key expiry', status: 'fail', detail: `expired: ${expired.join(', ')}; rotate with "keys rotate <issuer> <holder> --expires <date>"` });
    else if (expiring.length) out.push({ name: 'key expiry', status: 'warn', detail: `within ${Doctor.EXPIRY_WARN_DAYS} days: ${expiring.join(', ')}` });
    else out.push({ name: 'key expiry', status: 'ok', detail: 'no key expires within 30 days' });
    out.push(mismatched.length
      ? { name: 'key pairs', status: 'fail', detail: `${mismatched.join('; ')}; run "setup" to hand every holder its secret again` }
      : { name: 'key pairs', status: 'ok', detail: 'every holder the stack knows carries the secret its issuer lists' });
    return out;
  }

  /** @returns {Check} */
  #versions() {
    const supported = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', 'supported.json'), 'utf8')).release;
    /** @type {Map<string, string[]>} */
    const byVersion = new Map();
    for (const { id } of [...this.repositories, { id: 'atc-stack' }]) {
      const dir = id === 'atc-stack' ? this.stackDir : join(this.root, id);
      if (!existsSync(join(dir, 'package.json'))) continue;
      const v = String(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version ?? '?');
      byVersion.set(v, [...(byVersion.get(v) ?? []), id]);
    }
    if (byVersion.size === 1) {
      const [v] = byVersion.keys();
      return { name: 'versions', status: 'ok', detail: `every repository at ${v}${v === supported ? ' (the supported release)' : ` (supported release: ${supported})`}` };
    }
    return { name: 'versions', status: 'warn', detail: `mixed: ${[...byVersion].map(([v, ids]) => `${v}: ${ids.join(', ')}`).join('; ')}; run "upgrade"` };
  }
}
