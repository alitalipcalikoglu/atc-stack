import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { SecretFile } from './secret-file.js';

/**
 * @typedef {{ id: string, pathPrefix: string, stripPrefix?: string, exact?: boolean, auth?: string, methods?: string[],
 *   upstreams?: (string|{ url: string })[], injectApiKey?: string } & Record<string, unknown>} Route
 */

/**
 * The rules the stack holds atc-gateway's routes to. atc-auth has admin endpoints under the same
 * `/v1/users` path as sign-up, so an anonymous route that carries the gateway's key may reach
 * `POST /v1/users` itself and `/v1/auth/`, nothing else. A route with `auth: "user"` shares one key
 * between all users, so the service behind it has to separate them, which only atc-media does.
 */
export class RouteRules {
  /** The one injected key whose service decides by `X-User-Id` whose data a request may touch. */
  static SEPARATING_KEY = 'MEDIA_API_KEY';

  /** The ids of the two routes that open atc-auth to anonymous callers. */
  static AUTH_IDS = Object.freeze(['auth-public', 'auth-signup']);

  /** The auth route as releases before 1.46 generated it, without its upstreams; the older form had no `policy`. */
  static #OLD = Object.freeze({
    id: 'auth-public', pathPrefix: '/api/auth/', stripPrefix: '/api/auth', methods: ['POST', 'OPTIONS'],
    injectApiKey: 'AUTH_API_KEY', cors: ['*'], rateLimit: 60, bodyLimit: 16384,
  });

  static #POLICY = Object.freeze({ name: 'auth-public', subject: 'ip', cost: 1, failOpen: true });

  /**
   * Replace the old generated auth route, when nobody edited it, by the sign-in prefix and the exact
   * sign-up route. Its upstreams stay; a path the file already routes is not added twice.
   * @param {Route[]} routes
   * @param {Route[]} defaults                          The routes this release generates.
   * @param {(url: string) => boolean} isAuthUpstream   Whether a URL is this stack's atc-auth.
   * @returns {Route[]} `routes` itself when nothing was replaced.
   */
  static replaceOldAuth(routes, defaults, isAuthUpstream) {
    const at = routes.findIndex((r) => RouteRules.#isOldDefault(r, isAuthUpstream));
    if (at < 0) return routes;
    const others = routes.filter((_r, i) => i !== at);
    const taken = (/** @type {Route} */ n) => others.some((r) => r.id === n.id
      || (r.host === undefined && (r.exact === true) === (n.exact === true) && RouteRules.#samePath(r.pathPrefix, n.pathPrefix, n.exact === true)));
    const fresh = defaults.filter((r) => RouteRules.AUTH_IDS.includes(r.id) && !taken(r)).map((r) => ({ ...r, upstreams: routes[at].upstreams }));
    return [...routes.slice(0, at), ...fresh, ...routes.slice(at + 1)];
  }

  /** Whether any route already hands the auth key to anonymous callers, however narrowly. @param {Route[]} routes */
  static opensAuth(routes) {
    return routes.some((r) => r.auth !== 'user' && r.injectApiKey === 'AUTH_API_KEY');
  }

  /**
   * Anonymous routes that carry the auth key further than sign-up and `/v1/auth/`.
   * @param {Route[]} routes
   * @returns {string[]} route ids
   */
  static broadAuth(routes) {
    return routes.filter((r) => r.auth !== 'user' && r.injectApiKey === 'AUTH_API_KEY' && !RouteRules.#narrow(r)).map((r) => r.id);
  }

  /** Routes that share a key between users of a service that does not tell them apart. @param {Route[]} routes @returns {string[]} */
  static sharedByUsers(routes) {
    return routes.filter((r) => r.auth === 'user' && r.injectApiKey && r.injectApiKey !== RouteRules.SEPARATING_KEY).map((r) => r.id);
  }

  /** One sentence for each thing wrong with the routes, broad auth routes first. @param {Route[]} routes @returns {{ broad: string[], shared: string[] }} */
  static findings(routes) {
    return {
      broad: RouteRules.broadAuth(routes).map((id) => `atc-gateway route "${id}" hands the atc-auth key to anonymous callers beyond sign-up (POST /v1/users, "exact": true) and /v1/auth/, so anyone can reach user management; narrow it in atc-gateway/routes.json (docs/UPGRADE.md, 1.46).`),
      shared: RouteRules.sharedByUsers(routes).map((id) => `atc-gateway route "${id}" has auth "user" and injects a key into a service that does not separate end users: every signed-in user can act on everything that key can.`),
    };
  }

  /**
   * Keep the routes file as it is now before it is rewritten, owner-only, under `data/` (ignored by
   * atc-gateway's git). Returns the path of the copy.
   * @param {string} path  The routes file.
   * @param {string} text  Its current content.
   */
  static backup(path, text) {
    const dir = join(dirname(path), 'data');
    mkdirSync(dir, { recursive: true });
    const copy = join(dir, `routes-backup-${new Date().toISOString().replace(/[-:.]/g, '')}.json`);
    writeFileSync(copy, text, { mode: SecretFile.MODE, flag: 'wx' });
    return copy;
  }

  /** @param {Route} route @param {(url: string) => boolean} isAuthUpstream */
  static #isOldDefault(route, isAuthUpstream) {
    const { upstreams, ...rest } = route;
    if (!Array.isArray(upstreams) || upstreams.length !== 1 || typeof upstreams[0] !== 'string' || !isAuthUpstream(upstreams[0])) return false;
    return isDeepStrictEqual(rest, RouteRules.#OLD) || isDeepStrictEqual(rest, { ...RouteRules.#OLD, policy: RouteRules.#POLICY });
  }

  /** @param {Route} route */
  static #narrow(route) {
    const prefix = route.stripPrefix;
    const path = route.pathPrefix;
    const sent = prefix && (path === prefix || path.startsWith(`${prefix}/`)) ? path.slice(prefix.length) || '/' : path;
    const signIn = (/** @type {string} */ p) => p.startsWith('/v1/auth/');
    if (!route.exact) return signIn(`${sent.replace(/\/$/, '')}/`);
    return signIn(sent) || (sent === '/v1/users' && (route.methods?.every((m) => m === 'POST' || m === 'OPTIONS') ?? false));
  }

  /** @param {string} a @param {string} b @param {boolean} exact */
  static #samePath(a, b, exact) {
    return exact ? a === b : a.replace(/\/$/, '') === b.replace(/\/$/, '');
  }
}
