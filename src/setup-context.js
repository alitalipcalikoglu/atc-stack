import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { EnvFile } from './env-file.js';
import { EnvKnobs } from './env-knobs.js';
import { RouteRules } from './gateway-routes.js';
import { InstallMode } from './install-mode.js';
import { CONSOLE_ROLES, SERVICES } from './manifest.js';
import { TrustedProxies } from './trusted-proxies.js';

/**
 * State shared by every service's `env()` during one setup: the in-memory `.env` of each service
 * (loaded from `.env` when it exists, else from `.env.example`), secret generation that keeps
 * existing values, and key issuing between services. Nothing touches disk until `save()`.
 */
export class SetupContext {
  /**
   * @param {object} o
   * @param {string} o.root                 Workspace root holding one folder per service.
   * @param {string} o.host                 Host the services bind and reach each other on.
   * @param {boolean} o.local               Local stack: plain HTTP, private addresses allowed, insecure cookies.
   * @param {(id: string, argv: string[]) => Promise<void>} o.run  Runs a command inside a service folder.
   * @param {(line: string) => void} [o.log]
   * @param {boolean} [o.installed]       The command writes no routes: judge by the routes.json on disk.
   * @param {boolean} [o.keepHosts]       Every service keeps the `HOST` its `.env` has and is reached there.
   * @param {boolean} [o.closing]         An installation not known to be public becomes a public one: undo what only a local one may have.
   * @param {boolean} [o.keepKind]        `local` is what the installation already is, not a change to it.
   */
  constructor({ root, host, local, run, log = () => {}, installed = false, keepHosts = false, keepKind = false, closing = false }) {
    this.root = root;
    this.host = host;
    this.local = local;
    this.runner = run;
    this.log = log;
    this.installed = installed;
    this.keepHosts = keepHosts;
    this.keepKind = keepKind;
    this.closing = closing;
    /** Where the gateway connects from, when that is not told by the address it connects to. @type {string|undefined} */
    this.gatewayAddress = undefined;
    /** @type {Map<string, { host: string|undefined, fresh: boolean }>} */
    this.snapshots = new Map();
    /** @type {Map<string, EnvFile>} */
    this.envs = new Map();
    /** @type {Map<string, Record<string, string>>} */
    this.files = new Map();
  }

  /**
   * A context for an existing installation that writes no routes: the hosts, the mode and the routes
   * are the ones on disk. An undecidable mode, and a local one with a service off loopback, count as
   * public, which loosens nothing.
   * @param {string} root
   * @param {{ run: (id: string, argv: string[]) => Promise<void>, log?: (line: string) => void }} o
   */
  static forInstallation(root, { run, log }) {
    return new SetupContext({ root, host: InstallMode.read(root).host, local: InstallMode.relaxed(root), run, log, installed: true, keepHosts: true, keepKind: true });
  }

  /** @param {string} id */
  dir(id) {
    return join(this.root, id);
  }

  /** @param {string} id @param {string} rel */
  exists(id, rel) {
    return existsSync(join(this.dir(id), rel));
  }

  /** @param {string} id @param {string[]} argv */
  run(id, argv) {
    this.log(`${id}: ${argv.join(' ')}`);
    return this.runner(id, argv);
  }

  /** @param {string} id */
  env(id) {
    let e = this.envs.get(id);
    if (!e) {
      const dir = this.dir(id);
      const own = join(dir, '.env');
      const example = join(dir, '.env.example');
      const fresh = !existsSync(own);
      if (!fresh) e = EnvFile.load(own);
      else if (existsSync(example)) e = EnvFile.load(example);
      else throw new Error(`${id}: neither .env nor .env.example found in ${dir}`);
      this.envs.set(id, e);
      this.snapshots.set(id, { host: e.get('HOST'), fresh });
    }
    return e;
  }

  /** What a service's `.env` said before anything was computed. @param {string} id */
  loaded(id) {
    this.env(id);
    return /** @type {NonNullable<ReturnType<typeof this.snapshots.get>>} */ (this.snapshots.get(id));
  }

  /** Address other processes of this stack reach a service on. @param {string} id */
  hostOf(id) {
    const { host, fresh } = this.keepHosts ? this.loaded(id) : { host: undefined, fresh: true };
    return fresh || host === undefined || InstallMode.wildcard(host) ? this.host : host;
  }

  /** @param {string} id */
  url(id) {
    const host = this.hostOf(id);
    return `http://${host.includes(':') ? `[${host}]` : host}:${SetupContext.port(id)}`;
  }

  /**
   * The issuer of the end-user tokens: the operator's public origin when one is set, else the
   * gateway's address. A changed issuer invalidates every token, so only a generated one follows the host.
   */
  issuer() {
    return this.#origin('atc-auth', 'JWT_ISSUER', 'atc-gateway');
  }

  /** Public origin of a service: the operator's when a reverse proxy serves it, else the service itself. @param {string} id */
  publicUrl(id) {
    return this.#origin(id, 'PUBLIC_BASE_URL', id);
  }

  /**
   * An origin the operator wrote, or the address of `target` when there is none: an empty or template
   * value, or an address an earlier setup generated.
   * @param {string} id @param {string} name @param {string} target
   */
  #origin(id, name, target) {
    const own = this.env(id).get(name) ?? '';
    const generated = own === '' || EnvFile.PLACEHOLDER.test(own) || /example\.com/.test(own) || new RegExp(`^http://[^/]+:${SetupContext.port(target)}$`).test(own);
    return generated ? this.url(target) : own;
  }

  /**
   * The console's cookies are https-only except on a local stack. An operator who put TLS in front of
   * one and turned them on keeps that until the installation is made local on purpose (`--local`).
   */
  secureCookies() {
    const own = !this.loaded('atc-console').fresh && this.env('atc-console').get('COOKIE_SECURE') === 'true';
    if (this.local && own && !this.keepKind) this.log('atc-console: .env: COOKIE_SECURE is false on a local installation; set it to true again if TLS stands in front of the console');
    return !this.local || (own && this.keepKind);
  }

  /** Keep a value the operator already set; otherwise use the fallback. @param {string} id @param {string} name @param {string} fallback */
  keep(id, name, fallback) {
    const e = this.env(id);
    return e.needs(name) || /example\.(com|internal)/.test(e.get(name) ?? '') ? fallback : /** @type {string} */ (e.get(name));
  }

  /** A 64-hex secret, generated once and kept on later runs. @param {string} id @param {string} name */
  secret(id, name) {
    const e = this.env(id);
    if (e.needs(name)) e.set(name, randomBytes(32).toString('hex'));
    return /** @type {string} */ (e.get(name));
  }

  /**
   * The secret `holder` uses to call `issuer`: found in the issuer's key list, or generated and
   * appended as `holder:secret[:role[:scopes]]`. Placeholder entries from the template are dropped.
   * Flags an operator added to an atc-auth entry are kept too.
   * An expiry suffix (`@YYYY-MM-DD`, see {@link SetupContext.parseKey}) an operator added is kept
   * through every setup; only `keys rotate --expires` writes one.
   * @param {string} issuer
   * @param {string} holder
   * @param {string} [role]
   * @param {string} [scopes]  `+`-separated scope names (services that support key scopes), for example namespaces.
   */
  issue(issuer, holder, role, scopes) {
    const service = SetupContext.service(issuer);
    if (!service.keysVar) throw new Error(`${issuer} issues no API keys`);
    const e = this.env(issuer);
    const entries = SetupContext.keyEntries(e.get(service.keysVar));
    const at = entries.findIndex((k) => k.holder === holder);
    const current = at >= 0 ? entries[at] : null;
    // atc-auth's fourth field holds flags the operator sets (`proxy`), not scopes: keep them.
    const wanted = scopes ?? (issuer === 'atc-auth' ? current?.scopes ?? '' : '');
    if (current && (current.role !== (role ?? '') || current.scopes !== wanted)) {
      // The manifest asks for another role or scope than the one issued earlier: keep the secret and the expiry, update the entry.
      entries[at] = { ...current, role: role ?? '', scopes: wanted };
      e.set(service.keysVar, entries.map(SetupContext.formatKey).join(','));
    } else if (!current) {
      entries.push({ holder, secret: randomBytes(32).toString('hex'), role: role ?? '', scopes: scopes ?? '', expires: null });
      e.set(service.keysVar, entries.map(SetupContext.formatKey).join(','));
    }
    return (current ?? entries[entries.length - 1]).secret;
  }

  /**
   * Give the key `holder` uses on `issuer` a fresh secret in place: role, scopes and expiry stay, so
   * the next `compute()` hands the new secret to every holder the manifest knows. Returns false when
   * there is no such key.
   * @param {string} issuer @param {string} holder @param {{ expires?: string|null }} [o] `expires` set replaces the expiry (`null` removes it).
   */
  rekey(issuer, holder, { expires } = {}) {
    const service = SetupContext.service(issuer);
    if (!service.keysVar) throw new Error(`${issuer} issues no API keys`);
    const e = this.env(issuer);
    const entries = SetupContext.keyEntries(e.get(service.keysVar));
    const at = entries.findIndex((k) => k.holder === holder);
    if (at < 0) return false;
    if (expires !== undefined && expires !== null && !SetupContext.validExpiry(expires)) throw new Error(`expiry must be a calendar date written YYYY-MM-DD, got "${expires}"`);
    entries[at] = { ...entries[at], secret: randomBytes(32).toString('hex'), ...(expires === undefined ? {} : { expires }) };
    e.set(service.keysVar, entries.map(SetupContext.formatKey).join(','));
    return true;
  }

  /** Every holder with a key on `issuer`, in list order. @param {string} issuer */
  holdersOf(issuer) {
    const service = SetupContext.service(issuer);
    if (!service.keysVar) throw new Error(`${issuer} issues no API keys`);
    return SetupContext.keyEntries(this.env(issuer).get(service.keysVar)).map((k) => k.holder);
  }

  /**
   * The keys `holder` presents by name, `name:secret@origin`: one issued by each listed service and bound
   * to its address, then the operator's own entries. An entry of the operator's without an origin cannot
   * be used any more, and where it belongs is not known here: it is dropped and named.
   * @param {string} holder @param {string[][]} issuers `[id, role?]` of each
   */
  targetKeys(holder, issuers) {
    const issued = issuers.map(([id, role]) => `${id}:${this.issue(id, holder, role)}@${this.url(id)}`);
    const own = (this.env(holder).get('TARGET_KEYS') ?? '').split(',').map((e) => e.trim()).filter((e) => e && !SERVICES.some((s) => e.startsWith(`${s.id}:`)));
    const bound = own.filter((e) => /@https?:\/\//.test(e));
    // The name only, and never of the template's placeholder.
    const lost = own.filter((e) => !bound.includes(e) && !e.includes('REPLACE_WITH')).map((e) => /^[^:]*/.exec(e)?.[0]);
    if (lost.length) this.log(`${holder}: .env: TARGET_KEYS entries without an origin dropped: ${lost.join(', ')}. Add each again as name:secret@https://host[:port]`);
    return [...issued, ...bound].join(',');
  }

  /**
   * Outbound-call settings for services that call others: on a local stack, plain HTTP to loopback;
   * on a server the operator's values (or the secure template defaults) stay.
   * @param {string} id
   * @returns {Record<string, string>}
   */
  outbound(id) {
    if (this.closing) return this.#closed(id);
    if (!this.local) return {};
    return { TARGET_ALLOW_HTTP: 'true', TARGET_ALLOW_PRIVATE: 'true', TARGET_ALLOWED_HOSTS: [...new Set([this.host, ...SERVICES.map((s) => this.hostOf(s.id)), 'localhost'])].join(',') };
  }

  /**
   * The outbound settings when an installation not known to be public becomes a public one. Both
   * exceptions end, whoever made them: whether a host left on the list is a receiver of the operator's
   * or an address this installation had before cannot be told. The list keeps it, and the log says what
   * to turn on again on purpose. Later runs leave the operator's values alone.
   * @param {string} id @returns {Record<string, string>}
   */
  #closed(id) {
    const own = new Set([this.host, 'localhost', ...SERVICES.map((s) => this.loaded(s.id).host)]);
    const kept = (this.env(id).get('TARGET_ALLOWED_HOSTS') ?? '').split(',').map((h) => h.trim()).filter((h) => h && !own.has(h) && !InstallMode.loopback(h));
    const was = ['TARGET_ALLOW_HTTP', 'TARGET_ALLOW_PRIVATE'].filter((name) => /^(1|true)$/.test(this.env(id).get(name) ?? ''));
    if (was.length) this.log(`${id}: .env: ${was.join(' and ')} turned off, this is a public installation now. ${kept.length ? `Still on TARGET_ALLOWED_HOSTS: ${kept.join(', ')}; if` : 'If'} a target needs plain http or a private address, turn on the setting it needs again${kept.length ? '' : ' and list its host in TARGET_ALLOWED_HOSTS'}`);
    return { TARGET_ALLOW_HTTP: 'false', TARGET_ALLOW_PRIVATE: 'false', TARGET_ALLOWED_HOSTS: kept.join(',') };
  }

  /**
   * Drop the key `holder` uses to call `issuer` (so the next `issue()` mints a new secret). Returns false when there was none.
   * @param {string} issuer @param {string} holder
   */
  revoke(issuer, holder) {
    const service = SetupContext.service(issuer);
    if (!service.keysVar) throw new Error(`${issuer} issues no API keys`);
    const e = this.env(issuer);
    const entries = SetupContext.keyEntries(e.get(service.keysVar), { placeholders: true });
    const kept = entries.filter((k) => k.holder !== holder);
    if (kept.length === entries.length) return false;
    e.set(service.keysVar, kept.map(SetupContext.formatKey).join(','));
    return true;
  }

  /**
   * The keys each service accepts: holder id, role and (when the entry ends in `@YYYY-MM-DD`) its expiry. Never the secrets.
   * @returns {{ issuer: string, holder: string, role: string, expires: string|null }[]}
   */
  keyList() {
    /** @type {{ issuer: string, holder: string, role: string, expires: string|null }[]} */
    const out = [];
    for (const s of SERVICES) {
      if (!s.keysVar) continue;
      for (const k of SetupContext.keyEntries(this.env(s.id).get(s.keysVar), { placeholders: true })) {
        out.push({ issuer: s.id, holder: k.holder, role: k.role || 'default', expires: k.expires });
      }
    }
    return out;
  }

  consoleServices() {
    return SERVICES.filter((s) => s.console);
  }

  /** @param {string} id */
  consoleRole(id) {
    return CONSOLE_ROLES[id];
  }

  consoleServicesJson() {
    return {
      services: this.consoleServices().map((s) => {
        const c = /** @type {NonNullable<import('./manifest.js').Service['console']>} */ (s.console);
        return { id: s.id, type: c.type, label: c.label, url: this.url(s.id), ...(c.keyEnv ? { apiKeyEnv: c.keyEnv } : {}), ...(c.metricsTokenEnv ? { metricsTokenEnv: c.metricsTokenEnv } : {}), ...(c.actorSigningKeyEnv ? { actorSigningKeyEnv: c.actorSigningKeyEnv } : {}), ...(c.polling ? { polling: c.polling } : {}) };
      }),
    };
  }

  /**
   * Gateway routes for a local stack: auth, media and JWKS through the gateway; nothing else.
   *
   * `stripPrefix` only ever removes a literal substring of the caller's own URL — gateway has no
   * path-rewrite/insert capability (`atc-gateway/src/route-table.js`'s `rewrite()`) — so the public URL
   * a caller must use is `pathPrefix` followed by the target's real upstream path verbatim (e.g.
   * `/api/auth/` + `/v1/auth/login` = `/api/auth/v1/auth/login` for auth's real `POST /v1/auth/login`,
   * documented and tested in `atc-gateway/examples/public-route-with-injected-key.md` and
   * `atc-gateway/examples/user-authenticated-route.md`). It is not a shorthand for the upstream path.
   */
  gatewayRoutes({ quiet = false } = {}) {
    const existing = join(this.dir('atc-gateway'), 'routes.json');
    const defaults = this.#defaultRoutes();
    if (!existsSync(existing) || (this.local && !this.installed)) return defaults;
    // A server's routes.json is operator-owned: hosts, limits and extra routes stay as written.
    // Routes a later release adds are appended under their default shape and named, so an
    // upgraded server does not silently miss a route the new services need.
    const current = /** @type {GatewayRoutes} */ (JSON.parse(readFileSync(existing, 'utf8')));
    if (this.installed) return current;
    const written = Array.isArray(current.routes) ? current.routes : [];
    const routes = this.replaceOldAuthRoute(written);
    if (!quiet && routes !== written) this.log('atc-gateway: routes.json: the old auth-public route is replaced by auth-public (/api/auth/v1/auth/) and auth-signup (POST /api/auth/v1/users only)');
    const have = new Set(routes.map((r) => r.id));
    // An operator who has an auth route of their own, narrowed or not, gets none added next to it.
    const opensAuth = RouteRules.opensAuth(/** @type {import('./gateway-routes.js').Route[]} */ (/** @type {unknown} */ (routes)));
    const added = defaults.routes.filter((r) => !have.has(r.id) && !(opensAuth && RouteRules.AUTH_IDS.includes(r.id)));
    if (!added.length) return routes === written ? current : { ...current, routes };
    if (!quiet) this.log(`atc-gateway: routes.json gains ${added.length} route(s) this release adds: ${added.map((r) => r.id).join(', ')}; review their upstreams, methods and limits in atc-gateway/routes.json before relying on them`);
    return { ...current, routes: [...routes, ...added] };
  }

  /**
   * {@link RouteRules.replaceOldAuth} for this stack; returns `routes` itself when nothing changes.
   * @param {GatewayRoutes['routes']} routes
   * @returns {GatewayRoutes['routes']}
   */
  replaceOldAuthRoute(routes) {
    const names = this.#names('atc-auth');
    const port = String(SetupContext.port('atc-auth'));
    const isAuth = (/** @type {string} */ raw) => {
      const url = URL.parse(raw);
      return url !== null && url.port === port && names.includes(url.hostname);
    };
    const defaults = /** @type {import('./gateway-routes.js').Route[]} */ (/** @type {unknown} */ (this.#defaultRoutes().routes));
    return /** @type {GatewayRoutes['routes']} */ (/** @type {unknown} */ (RouteRules.replaceOldAuth(/** @type {import('./gateway-routes.js').Route[]} */ (/** @type {unknown} */ (routes)), defaults, isAuth)));
  }

  /**
   * The services the gateway's routes send requests to, by the port and a host that is this stack's,
   * each with the hosts the routes name.
   */
  gatewayUpstreams() {
    /** @type {Map<string, Set<string>>} */
    const out = new Map();
    for (const route of this.gatewayRoutes({ quiet: true }).routes) {
      for (const upstream of /** @type {(string|{ url: string })[]} */ (route.upstreams ?? [])) {
        const url = new URL(typeof upstream === 'string' ? upstream : upstream.url);
        const host = url.hostname.replace(/^\[|\]$/g, '');
        const service = SERVICES.find((s) => String(s.port) === url.port && this.#names(s.id).includes(host));
        if (service && service.id !== 'atc-gateway') out.set(service.id, (out.get(service.id) ?? new Set()).add(host));
      }
    }
    return out;
  }

  /** The host names a route may use for a service of this stack. @param {string} id */
  #names(id) {
    const { host } = this.loaded(id);
    const wildcard = host === undefined || host === '0.0.0.0' || host === '::';
    const own = wildcard ? [hostname(), ...Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((a) => a.address))] : [host];
    return [new URL(this.url(id)).hostname.replace(/^\[|\]$/g, ''), '127.0.0.1', '::1', 'localhost', id, ...own];
  }

  /**
   * @typedef {{ jwt: { jwksUrl: string, issuer: string, audience: string }, routes: ({ id: string } & Record<string, unknown>)[] }} GatewayRoutes
   */

  /** The routes a fresh stack writes. @returns {GatewayRoutes} */
  #defaultRoutes() {
    // Only sign-up and /v1/auth/ may be public: atc-auth's user management shares the /v1/users path.
    const auth = (/** @type {string} */ id, /** @type {Record<string, unknown>} */ path) => ({
      id, ...path, stripPrefix: '/api/auth', upstreams: [this.url('atc-auth')], methods: ['POST', 'OPTIONS'], injectApiKey: 'AUTH_API_KEY', cors: ['*'], rateLimit: 60, bodyLimit: 16384,
      // Shared, restart-proof brute-force limit per client IP on top of the local one; the local limit still protects when ratelimit is down.
      policy: { name: 'auth-public', subject: 'ip', cost: 1, failOpen: true },
    });
    return {
      jwt: { jwksUrl: `${this.url('atc-auth')}/.well-known/jwks.json`, issuer: this.issuer(), audience: this.env('atc-auth').get('JWT_AUDIENCE') || 'app' },
      routes: [
        auth('auth-public', { pathPrefix: '/api/auth/v1/auth/' }),
        auth('auth-signup', { pathPrefix: '/api/auth/v1/users', exact: true }),
        { id: 'media-user', pathPrefix: '/api/media/', stripPrefix: '/api/media', upstreams: [this.url('atc-media')], auth: 'user', injectApiKey: 'MEDIA_API_KEY', cors: ['*'], bodyLimit: 26214400, timeoutMs: 120000 },
        { id: 'media-files', pathPrefix: '/files/', upstreams: [this.url('atc-media')], methods: ['GET', 'HEAD', 'OPTIONS'], cors: ['*'], rateLimit: 1200, timeoutMs: 120000 },
        { id: 'content-bundles', pathPrefix: '/api/content/v1/bundles/', stripPrefix: '/api/content', upstreams: [this.url('atc-content')], methods: ['GET', 'HEAD', 'OPTIONS'], injectApiKey: 'CONTENT_API_KEY', cors: ['*'], rateLimit: 600 },
        { id: 'jwks', pathPrefix: '/.well-known/jwks.json', upstreams: [this.url('atc-auth')], methods: ['GET', 'HEAD'] },
        // The public status page plus its subscription form and confirm/unsubscribe links (POST); STATUS_PUBLIC_URL points here.
        { id: 'status-page', pathPrefix: '/status', upstreams: [this.url('atc-status')], methods: ['GET', 'HEAD', 'POST', 'OPTIONS'], rateLimit: 600, bodyLimit: 4096 },
        // Stripe calls this; the Stripe signature authenticates it, so no key is injected.
        { id: 'payments-webhooks', pathPrefix: '/api/payments/v1/webhooks/', stripPrefix: '/api/payments', upstreams: [this.url('atc-payments')], methods: ['POST'], bodyLimit: 262144, rateLimit: 600 },
      ],
    };
  }

  /**
   * Compute every service's env and files (in manifest order, so issuers exist before holders).
   * @param {{ prepare?: boolean }} [o] `prepare: false` skips the one-off steps that run commands (key pairs, console build).
   */
  async compute({ prepare = true } = {}) {
    if (prepare) for (const s of SERVICES) await s.prepare?.(this);
    for (const s of SERVICES) {
      const e = this.env(s.id);
      const known = this.keepHosts && !this.loaded(s.id).fresh && this.loaded(s.id).host !== undefined;
      e.set('PORT', String(s.port));
      if (!known) e.set('HOST', this.host);
      for (const line of EnvKnobs.moveDefaults(s.id, e)) this.log(line);
      for (const [k, v] of Object.entries(EnvKnobs.defaults(s.id))) if (!e.has(k)) e.set(k, v);
      for (const [k, v] of Object.entries({ ...this.insecureUrls(), ...s.env(this) })) e.set(k, v);
      if (s.files) this.files.set(s.id, s.files(this));
    }
    TrustedProxies.derive(this);
    return this;
  }

  /**
   * Since 1.34 every service refuses a plain-http `*_URL` unless `ALLOW_INSECURE_URLS=true`. The stack wires
   * the services to each other over http on one host (local) or one private network (compose, `--public`),
   * so it sets the exception whenever the URLs it hands out are http. An operator who terminates TLS between
   * hosts changes the URLs to https and drops the variable.
   * @returns {Record<string, string>}
   */
  insecureUrls() {
    return this.url('atc-gateway').startsWith('http:') ? { ALLOW_INSECURE_URLS: 'true' } : {};
  }

  /**
   * Write every `.env` and extra file. The console's `.env` records the mode, so it comes first; and
   * while an installation becomes public it says so until every other file is written. A run that is
   * interrupted here is therefore never taken for a public installation with settings of the operator's.
   * @param {(path: string, text: string) => void} write
   */
  save(write) {
    const path = (/** @type {string} */ id) => join(this.dir(id), '.env');
    const [recorder, rest] = [this.envs.get('atc-console'), [...this.envs].filter(([id]) => id !== 'atc-console')];
    // Rendered before the first write: a value that cannot be written stops here.
    const texts = rest.map(([id, e]) => /** @type {const} */ ([path(id), e.toString()]));
    const final = recorder?.toString();
    if (recorder && this.closing) InstallMode.recordUnfinished(recorder, this);
    if (recorder) write(path('atc-console'), recorder.toString());
    for (const [file, text] of texts) write(file, text);
    for (const [id, files] of this.files) for (const [rel, text] of Object.entries(files)) write(join(this.dir(id), rel), text);
    if (final !== undefined && this.closing) {
      write(path('atc-console'), final);
      this.envs.set('atc-console', EnvFile.parse(final));
    }
  }

  /**
   * One key-list entry, `holder:secret[:role[:scopes]][@YYYY-MM-DD]`, as the services parse it
   * (`atc-service-core` `EnvReader.apiKeys`): the optional expiry is a suffix of the whole entry,
   * not of the secret, so a role-less `holder:secret@date` still yields the bare secret.
   * @typedef {{ holder: string, secret: string, role: string, scopes: string, expires: string|null }} KeyEntry
   */

  /** @param {string} entry @returns {KeyEntry} */
  static parseKey(entry) {
    const m = /^(.*?)(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(entry.trim());
    const [holder = '', secret = '', role = '', scopes = ''] = (m?.[1] ?? '').split(':');
    return { holder, secret, role, scopes, expires: m?.[2] ?? null };
  }

  /** @param {KeyEntry} k */
  static formatKey(k) {
    const parts = [k.holder, k.secret];
    if (k.role || k.scopes) parts.push(k.role);
    if (k.scopes) parts.push(k.scopes);
    return `${parts.join(':')}${k.expires ? `@${k.expires}` : ''}`;
  }

  /**
   * Parse a comma-separated key list. Template placeholders are dropped unless `placeholders` is set.
   * @param {string|undefined} raw @param {{ placeholders?: boolean }} [o]
   */
  static keyEntries(raw, { placeholders = false } = {}) {
    return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(SetupContext.parseKey)
      .filter((k) => placeholders || !EnvFile.PLACEHOLDER.test(k.secret));
  }

  /** A real calendar date written `YYYY-MM-DD`. @param {string} date */
  static validExpiry(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const t = Date.parse(`${date}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
  }

  /** @param {string} id */
  static service(id) {
    const s = SERVICES.find((x) => x.id === id);
    if (!s) throw new Error(`unknown service "${id}"`);
    return s;
  }

  /** @param {string} id */
  static port(id) {
    return SetupContext.service(id).port;
  }
}
