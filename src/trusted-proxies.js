import { isIP } from 'node:net';
import { SERVICES } from './manifest.js';
import { ProxyList } from './proxy-list.js';

/** An old proxy setting cannot be carried over, or `TRUSTED_PROXIES` is not usable; nothing was written. */
export class TrustedProxiesError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'TrustedProxiesError';
  }
}

/**
 * `TRUSTED_PROXIES` in the services' `.env` files: the addresses whose `X-Forwarded-For` a service
 * believes. For a service the gateway routes to, that is the address the gateway connects from, and
 * nothing in front of the gateway: it passes on the one client address it found. The stack writes it;
 * every other service gets an empty list. A direct caller is not listed, so its forwarding headers are
 * removed and it is its own address, on loopback and on the network alike.
 *
 * What stands in front of the gateway, and in front of a console the gateway does not serve, only the
 * operator knows, so the gateway's list is never written and the console's starts empty.
 *
 * A value the stack wrote carries a marker line; a value without it, an empty one included, is the
 * operator's and is never changed. The one-time removal of `TRUST_PROXY` (up to 1.45) and
 * `TRUST_PROXY_HOPS` (1.46) lives here too: every service refuses to start while either is set.
 */
export class TrustedProxies {
  static NAME = 'TRUSTED_PROXIES';
  static OLD = Object.freeze(['TRUST_PROXY', 'TRUST_PROXY_HOPS']);
  static MARK = '# set by atc-stack, delete this line to keep the value as your own: ';
  /** The gateway on the same host, over loopback. */
  static LOOPBACK = '127.0.0.1,::1';

  /** Values of the old boolean that trusted nobody. */
  static #UNTRUSTING = Object.freeze(['', 'false', '0', 'no', 'off']);

  /** Whether the value in a file is the one the stack put there. @param {import('./env-file.js').EnvFile} env */
  static managed(env) {
    return TrustedProxies.#marked(env, TrustedProxies.NAME);
  }

  /** Write a value as the stack's own. @param {import('./env-file.js').EnvFile} env @param {string} value */
  static write(env, value) {
    TrustedProxies.#unmark(env, TrustedProxies.NAME);
    env.delete(TrustedProxies.NAME).set(TrustedProxies.NAME, value);
    env.lines.splice(env.lines.indexOf(`${TrustedProxies.NAME}=${value}`), 0, `${TrustedProxies.MARK}${TrustedProxies.NAME}=${value}`);
  }

  /** Whether a file still has a variable every service refuses. @param {import('./env-file.js').EnvFile} env */
  static outdated(env) {
    return TrustedProxies.OLD.some((name) => env.effective(name) !== undefined);
  }

  /**
   * Carry a computed value into the file on disk, marker included, and drop the old variables there.
   * @param {import('./env-file.js').EnvFile} from @param {import('./env-file.js').EnvFile} to
   */
  static copy(from, to) {
    TrustedProxies.#dropOld(to);
    const value = from.effective(TrustedProxies.NAME) ?? '';
    if (TrustedProxies.managed(from)) TrustedProxies.write(to, value);
    else to.set(TrustedProxies.NAME, value);
  }

  /**
   * Set every list that is the stack's to set, after checking the ones that are not.
   * @param {import('./setup-context.js').SetupContext} ctx
   */
  static derive(ctx) {
    const wanted = TrustedProxies.#wanted(ctx);
    for (const { id } of SERVICES) {
      const env = ctx.env(id);
      if (TrustedProxies.#explicit(ctx, id)) {
        const { error } = ProxyList.parse(env.effective(TrustedProxies.NAME));
        if (error) throw new TrustedProxiesError(`${id}/.env: TRUSTED_PROXIES: ${error}`);
      } else if (id === 'atc-gateway') env.set(TrustedProxies.NAME, '');
      else TrustedProxies.write(env, wanted.get(id)?.value ?? '');
    }
  }

  /**
   * Whether a value the stack wrote is no longer what {@link TrustedProxies.derive} computes: `HOST`
   * or the routes changed since. Operator values are never stale.
   * @param {import('./setup-context.js').SetupContext} ctx
   */
  static stale(ctx) {
    const wanted = TrustedProxies.#wanted(ctx);
    return SERVICES.some(({ id }) => id !== 'atc-gateway' && TrustedProxies.managed(ctx.env(id)) && ctx.env(id).effective(TrustedProxies.NAME) !== (wanted.get(id)?.value ?? ''));
  }

  /**
   * One line for every service behind the gateway whose list the stack cannot write, because the
   * gateway reaches it by a host name: it takes the gateway's address for the client's.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {string[]}
   */
  static notices(ctx) {
    return [...TrustedProxies.#wanted(ctx)].filter(([id, w]) => w.unknown.length && !TrustedProxies.#explicit(ctx, id))
      .map(([id, w]) => `${id}: atc-gateway reaches it by name (${w.unknown.join(', ')}), so the stack cannot tell which address the gateway connects from, and ${id} takes that address for the client's. Write it in ${id}/.env: TRUSTED_PROXIES=<address>.`);
  }

  /**
   * One line for every listed address or range that is not only a proxy. See {@link ProxyList.risks}.
   * @param {import('./setup-context.js').SetupContext} ctx @param {readonly string[]} [bridges]
   * @returns {string[]}
   */
  static risks(ctx, bridges) {
    return SERVICES.flatMap(({ id }) => {
      const value = ctx.env(id).effective(TrustedProxies.NAME);
      const { error } = ProxyList.parse(value);
      if (error) throw new TrustedProxiesError(`${id}/.env: TRUSTED_PROXIES: ${error}`);
      return ProxyList.risks(value, bridges).map((line) => `${id}: TRUSTED_PROXIES entry ${line}.`);
    });
  }

  /**
   * Replace the old variables of every service (in memory; the caller writes). An operator's setting
   * that trusted a proxy must not silently become "none": it is carried over where the proxy is known
   * to be the gateway; otherwise nothing changes and the addresses are asked for.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {string[]} the services that had one of the variables
   */
  static migrate(ctx) {
    const wanted = TrustedProxies.#wanted(ctx);
    const gatewayHops = Number(ctx.env('atc-gateway').effective('TRUST_PROXY_HOPS') || 0);
    /** @type {string[]} */ const found = [];
    /** @type {string[]} */ const unknown = [];
    /** @type {string[]} */ const none = [];
    for (const { id } of SERVICES) {
      const env = ctx.env(id);
      if (!TrustedProxies.outdated(env)) continue;
      found.push(id);
      if (env.effective(TrustedProxies.NAME)) continue; // the operator wrote the list already
      const hops = TrustedProxies.#marked(env, 'TRUST_PROXY_HOPS') ? '' : env.effective('TRUST_PROXY_HOPS') ?? '';
      const flag = !TrustedProxies.#UNTRUSTING.includes((env.effective('TRUST_PROXY') ?? '').toLowerCase());
      const gateway = wanted.get(id)?.value;
      if (/^0+$/.test(hops) && !flag) none.push(id);
      else if (hops !== '' && !/^0+$/.test(hops)) { if (!gateway || Number(hops) !== gatewayHops + 1) unknown.push(id); }
      else if (flag && !gateway) unknown.push(id);
    }
    if (unknown.length) {
      throw new TrustedProxiesError(`TRUST_PROXY and TRUST_PROXY_HOPS are replaced by TRUSTED_PROXIES, and the addresses of the reverse proxies in front of ${unknown.join(', ')} cannot be derived from the old value. Nothing was changed. `
        + `In ${unknown.map((id) => `${id}/.env`).join(', ')} set TRUSTED_PROXIES to those addresses or CIDR ranges (a TLS terminator on the same host: ${TrustedProxies.LOOPBACK}) `
        + 'and run the command again; the old variables are then removed. If no proxy is in front, delete the old lines instead.');
    }
    for (const id of found) {
      const env = ctx.env(id);
      TrustedProxies.#dropOld(env);
      // Empty next to an old variable was copied from .env.example, not decided by anybody.
      if (!env.effective(TrustedProxies.NAME)) env.delete(TrustedProxies.NAME);
      if (none.includes(id)) env.set(TrustedProxies.NAME, '');
    }
    return found;
  }

  /**
   * For every service the gateway routes to: the list naming the gateway, and the host names no
   * address can be derived from. A process that connects to an address of its own host connects from
   * that same address, and over loopback from loopback.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {Map<string, { value: string, unknown: string[] }>}
   */
  static #wanted(ctx) {
    const out = new Map();
    for (const [id, hosts] of ctx.gatewayUpstreams()) {
      if (ctx.gatewayAddress) { out.set(id, { value: ctx.gatewayAddress, unknown: [] }); continue; }
      /** @type {Set<string>} */ const addresses = new Set();
      /** @type {string[]} */ const unknown = [];
      for (const host of hosts) {
        if (/^(127\.|localhost$|::1$|0\.0\.0\.0$|::$)/.test(host)) for (const a of TrustedProxies.LOOPBACK.split(',')) addresses.add(a);
        else if (isIP(host)) addresses.add(host);
        else unknown.push(host);
      }
      out.set(id, { value: [...addresses].join(','), unknown });
    }
    return out;
  }

  /** Whether the operator wrote the service's list. @param {import('./setup-context.js').SetupContext} ctx @param {string} id */
  static #explicit(ctx, id) {
    const env = ctx.env(id);
    // Containers have addresses of their own: a list written for this host means nothing there.
    if (ctx.gatewayAddress && id !== 'atc-gateway' && id !== 'atc-console') return false;
    return !ctx.loaded(id).fresh && !TrustedProxies.managed(env) && env.effective(TrustedProxies.NAME) !== undefined;
  }

  /** @param {import('./env-file.js').EnvFile} env @param {string} name */
  static #marked(env, name) {
    return env.lines.includes(`${TrustedProxies.MARK}${name}=${env.effective(name)}`);
  }

  /** @param {import('./env-file.js').EnvFile} env @param {string} name */
  static #unmark(env, name) {
    env.lines = env.lines.filter((l) => !l.startsWith(`${TrustedProxies.MARK}${name}=`));
  }

  /** @param {import('./env-file.js').EnvFile} env */
  static #dropOld(env) {
    for (const name of TrustedProxies.OLD) {
      TrustedProxies.#unmark(env, name);
      env.delete(name);
    }
  }
}
