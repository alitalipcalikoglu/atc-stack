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
 * service. The stack derives it for the services the gateway routes to (the gateway's own count plus
 * one, the gateway itself); everywhere else it is the operator's. The one-time removal of the boolean
 * `TRUST_PROXY` it replaced lives here too: every service refuses to start while that is set.
 */
export class ProxyHops {
  static MAX = 10;

  /** Values of the old boolean that trusted nobody, so no number is lost by dropping them. */
  static #UNTRUSTING = Object.freeze(['', 'false', '0', 'no', 'off']);

  /**
   * Set the derived count on every service the gateway routes to.
   * @param {import('./setup-context.js').SetupContext} ctx
   */
  static derive(ctx) {
    const gateway = ProxyHops.#count(ctx, 'atc-gateway') ?? 0;
    const behind = ctx.gatewayUpstreams();
    if (behind.size && gateway >= ProxyHops.MAX) throw new ProxyHopsError(`atc-gateway/.env: TRUST_PROXY_HOPS=${gateway} leaves no room for the gateway itself; the services behind it take that number plus one, ${ProxyHops.MAX} at most`);
    for (const id of behind) ctx.env(id).set('TRUST_PROXY_HOPS', String(gateway + 1));
  }

  /**
   * Remove `TRUST_PROXY` from every service's `.env` (in memory; the caller writes). A service that
   * trusted a proxy must not end up with 0 hops: behind the gateway the count is derived, a count the
   * operator already wrote stays, and otherwise nothing changes and the number is asked for.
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
      if (ProxyHops.#UNTRUSTING.includes(old.toLowerCase()) || behind.has(id)) continue;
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
    const raw = ctx.env(id).effective('TRUST_PROXY_HOPS');
    if (raw === undefined || raw === '') return undefined;
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n > ProxyHops.MAX) throw new ProxyHopsError(`${id}/.env: TRUST_PROXY_HOPS must be a whole number from 0 to ${ProxyHops.MAX}`);
    return n;
  }
}
