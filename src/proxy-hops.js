import { SERVICES } from './manifest.js';

/** `TRUST_PROXY` cannot be carried over, or `TRUST_PROXY_HOPS` is not usable; nothing was written. */
export class ProxyHopsError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ProxyHopsError';
  }
}

/**
 * `TRUST_PROXY_HOPS` in the services' `.env` files: the number of reverse proxies in front of a
 * service. The stack derives it (the gateway's own count plus one, the gateway itself) only for the
 * services the gateway routes to that nothing else can reach: a caller that reaches a trusting port
 * directly chooses its own address through `X-Forwarded-For`. Every other service gets 0. A value
 * the stack wrote carries a marker line; a value without it is the operator's and is never changed.
 * The one-time removal of the boolean `TRUST_PROXY` this replaced lives here too: every service
 * refuses to start while that is set.
 */
export class ProxyHops {
  static MAX = 10;
  static NAME = 'TRUST_PROXY_HOPS';
  static MARK = '# set by atc-stack, delete this line to keep the value as your own: ';

  /** Services that learn the client from the gateway without trusting `X-Forwarded-For`: its atc-auth key may name it (`proxy`). */
  static #TOLD = Object.freeze(['atc-auth']);

  /** Values of the old boolean that trusted nobody, so no number is lost by dropping them. */
  static #UNTRUSTING = Object.freeze(['', 'false', '0', 'no', 'off']);

  /** Whether the value in a file is the one the stack put there. @param {import('./env-file.js').EnvFile} env */
  static managed(env) {
    return env.lines.includes(`${ProxyHops.MARK}${ProxyHops.NAME}=${env.effective(ProxyHops.NAME)}`);
  }

  /** Write a value as the stack's own. @param {import('./env-file.js').EnvFile} env @param {string} value */
  static write(env, value) {
    env.lines = env.lines.filter((l) => !l.startsWith(`${ProxyHops.MARK}${ProxyHops.NAME}=`));
    env.set(ProxyHops.NAME, value);
    env.lines.splice(env.lines.findIndex((l) => l === `${ProxyHops.NAME}=${value}`), 0, `${ProxyHops.MARK}${ProxyHops.NAME}=${value}`);
  }

  /** Carry a computed value into the file on disk, marker included. @param {import('./env-file.js').EnvFile} from @param {import('./env-file.js').EnvFile} to */
  static copy(from, to) {
    const value = from.effective(ProxyHops.NAME) ?? '0';
    if (ProxyHops.managed(from)) ProxyHops.write(to, value);
    else to.set(ProxyHops.NAME, value);
  }

  /** Whether the operator wrote the service's count. @param {import('./setup-context.js').SetupContext} ctx @param {string} id */
  static explicit(ctx, id) {
    const { hops, managed, fresh } = ctx.loaded(id);
    return !fresh && !managed && hops !== undefined && hops !== '';
  }

  /**
   * Set every count that is the stack's to set.
   * @param {import('./setup-context.js').SetupContext} ctx
   */
  static derive(ctx) {
    const gateway = ProxyHops.#count(ctx, 'atc-gateway') ?? 0;
    const behind = ctx.gatewayUpstreams();
    for (const { id } of SERVICES) {
      if (id === 'atc-gateway') continue;
      if (ProxyHops.explicit(ctx, id)) { ProxyHops.#count(ctx, id); continue; }
      const sheltered = behind.has(id) && !ctx.exposed(id);
      if (sheltered && gateway >= ProxyHops.MAX) throw new ProxyHopsError(`atc-gateway/.env: TRUST_PROXY_HOPS=${gateway} leaves no room for the gateway itself; the services behind it take that number plus one, ${ProxyHops.MAX} at most`);
      ProxyHops.write(ctx.env(id), String(sheltered ? gateway + 1 : 0));
    }
  }

  /**
   * Whether a value on disk is no longer what {@link ProxyHops.derive} computes: `HOST`, the routes or
   * the gateway's own count changed after the stack wrote it. Operator values are never stale.
   * @param {import('./setup-context.js').SetupContext} ctx
   */
  static stale(ctx) {
    const gateway = ProxyHops.#count(ctx, 'atc-gateway') ?? 0;
    const behind = ctx.gatewayUpstreams();
    return SERVICES.some(({ id }) => {
      if (id === 'atc-gateway' || ProxyHops.explicit(ctx, id)) return false;
      const { hops, managed } = ctx.loaded(id);
      if (!managed && !(behind.has(id) && hops === undefined)) return false;
      return Number(hops ?? 0) !== (behind.has(id) && !ctx.exposed(id) ? gateway + 1 : 0);
    });
  }

  /**
   * One line for every service that is reachable over the network and trusts a proxy header, whoever
   * wrote the number: a caller that reaches its port directly chooses its own address.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {string[]}
   */
  static risks(ctx) {
    return SERVICES.flatMap(({ id }) => {
      const hops = ProxyHops.#count(ctx, id) ?? 0;
      return hops > 0 && ctx.exposed(id)
        ? [`${id}: reachable over the network and TRUST_PROXY_HOPS=${hops}, so a caller that reaches its port directly chooses its own address. Let only the proxies reach the port, or set 0.`]
        : [];
    });
  }

  /**
   * One line for every service behind the gateway that is also reachable without it and whose count
   * the operator has not decided: it takes the gateway's address for the client's.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {string[]}
   */
  static notices(ctx) {
    const behind = ctx.gatewayUpstreams();
    const hops = (ProxyHops.#count(ctx, 'atc-gateway') ?? 0) + 1;
    return SERVICES.filter(({ id }) => behind.has(id) && !ProxyHops.#TOLD.includes(id) && ctx.exposed(id) && !ProxyHops.explicit(ctx, id))
      .map(({ id }) => `${id}: reachable without atc-gateway, so TRUST_PROXY_HOPS is 0 and it takes the gateway's address for the client's. `
        + `Either let only the gateway reach its port and set TRUST_PROXY_HOPS=${hops} in ${id}/.env, or accept it by deleting the "set by atc-stack" line there.`);
  }

  /**
   * Remove `TRUST_PROXY` from every service's `.env` (in memory; the caller writes). A service that
   * trusted a proxy must not end up with 0 hops: where only the gateway reaches it the count is
   * derived, a count above 0 the operator already wrote stays, and otherwise nothing changes and the
   * number is asked for.
   * @param {import('./setup-context.js').SetupContext} ctx
   * @returns {string[]} the services that had the variable
   */
  static migrate(ctx) {
    const behind = ctx.gatewayUpstreams();
    /** @type {string[]} */ const found = [];
    /** @type {string[]} */ const unknown = [];
    for (const { id } of SERVICES) {
      const old = ctx.env(id).effective('TRUST_PROXY');
      if (old === undefined) continue;
      found.push(id);
      if (ProxyHops.#UNTRUSTING.includes(old.toLowerCase()) || (behind.has(id) && !ctx.exposed(id))) continue;
      if (!ProxyHops.#count(ctx, id)) unknown.push(id);
    }
    if (unknown.length) {
      throw new ProxyHopsError(`TRUST_PROXY is no longer supported, and the number of reverse proxies in front of ${unknown.join(', ')} cannot be derived. Nothing was changed. `
        + `In ${unknown.map((id) => `${id}/.env`).join(', ')} set TRUST_PROXY_HOPS to that number (1 = one proxy such as a TLS terminator in front) `
        + 'and run the command again; TRUST_PROXY is then removed. If no proxy is in front, delete the TRUST_PROXY line instead.');
    }
    for (const id of found) ctx.env(id).delete('TRUST_PROXY');
    return found;
  }

  /** The count written for a service, `undefined` when there is none. @param {import('./setup-context.js').SetupContext} ctx @param {string} id */
  static #count(ctx, id) {
    const raw = ctx.env(id).effective(ProxyHops.NAME);
    if (raw === undefined || raw === '') return undefined;
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n > ProxyHops.MAX) throw new ProxyHopsError(`${id}/.env: TRUST_PROXY_HOPS must be a whole number from 0 to ${ProxyHops.MAX}`);
    return n;
  }
}
