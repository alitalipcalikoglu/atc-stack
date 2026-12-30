import { BlockList, isIP, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

/**
 * One entry of `TRUSTED_PROXIES`. The services check the list with `ProxyChain` of
 * `atc-service-core`; this class applies the same rules before anything is written, so a value a
 * service would refuse never reaches a restart, and says what an accepted entry covers.
 * `test/proxy-list.test.js` holds both to one case table.
 */
export class ProxyList {
  /** Widest ranges a service accepts. */
  static MIN_PREFIX = Object.freeze({ 4: 8, 6: 7 });
  /** The address of Docker's default bridge on a host that never changed it. */
  static DOCKER_BRIDGE = '172.17.0.1';
  static #BRIDGE = /^(docker\d*|br-|podman|cni|virbr|vmenet|bridge\d)/;

  /**
   * The entries of a value, or an error naming the first one a service would refuse.
   * @param {string|undefined} value
   * @returns {{ entries: { text: string, family: 4|6, address: string, prefix: number }[], error: string|null }}
   */
  static parse(value) {
    const entries = [];
    for (const text of (value ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const m = /^([^/%]+)(?:\/(\d{1,3}))?$/.exec(text);
      const family = /** @type {0|4|6} */ (m ? isIP(m[1]) : 0);
      if (!m || family === 0) return { entries, error: `"${text}" is not an IP address or CIDR range (host names are not resolved)` };
      const { address, mapped } = ProxyList.#canonical(m[1]);
      const kind = isIPv4(address) ? 4 : 6;
      const width = kind === 4 ? 32 : 128;
      const prefix = m[2] === undefined ? width : Number(m[2]) - (mapped ? 96 : 0);
      if (prefix > width || prefix < ProxyList.MIN_PREFIX[kind]) return { entries, error: `"${text}" is wider than /${ProxyList.MIN_PREFIX[kind]} or its prefix is longer than /${width}` };
      const value_ = ProxyList.#value(address);
      if (value_ === 0n) return { entries, error: `"${text}" is the unspecified address, which no proxy connects from` };
      const shift = BigInt(width - prefix);
      if ((value_ >> shift) << shift !== value_) return { entries, error: `"${text}" is an address inside a /${prefix} range; write the address alone, or the range's first address` };
      entries.push({ text, family: /** @type {4|6} */ (kind), address, prefix });
    }
    return { entries, error: null };
  }

  /**
   * What is risky about the accepted entries of a value: an address or range that holds a container
   * bridge (whatever reaches a published port can arrive from it), and a range so wide that clients
   * live in it. One sentence each, starting with the entry.
   * @param {string|undefined} value
   * @param {readonly string[]} [bridges] Addresses of the container bridges on this host.
   * @returns {string[]}
   */
  static risks(value, bridges = ProxyList.bridges()) {
    return ProxyList.parse(value).entries.flatMap(({ text, family, address, prefix }) => {
      const type = family === 4 ? 'ipv4' : 'ipv6';
      const covers = new BlockList();
      covers.addSubnet(address, prefix, type);
      const bridge = bridges.find((b) => isIP(b) === family && covers.check(b, type));
      if (bridge) return [`${text} holds the container bridge ${bridge}: connections to a published port can arrive from it, so an outside caller could name any address`];
      return ProxyList.#wide(address, family, prefix) ? [`${text} is a wide range: every client inside it can name any address; list the proxies alone`] : [];
    });
  }

  /** Addresses of container bridges: Docker's default one, the generated compose network's, and the bridge interfaces of this host. */
  static bridges() {
    const local = Object.entries(networkInterfaces()).filter(([name]) => ProxyList.#BRIDGE.test(name)).flatMap(([, list]) => (list ?? []).map((a) => a.address.split('%')[0]));
    return [...new Set([ProxyList.DOCKER_BRIDGE, '172.30.0.1', ...local])];
  }

  /**
   * Private ranges are where clients and containers live, so more than a /24 (IPv6: /64) is wide
   * there. A CDN publishes public ranges up to /12 (IPv6: /28). Loopback has no outside.
   * @param {string} address @param {4|6} family @param {number} prefix
   */
  static #wide(address, family, prefix) {
    const within = (/** @type {string} */ net, /** @type {number} */ bits) => {
      const list = new BlockList();
      list.addSubnet(net, bits, family === 4 ? 'ipv4' : 'ipv6');
      return list.check(address, family === 4 ? 'ipv4' : 'ipv6');
    };
    if (family === 4) {
      if (within('127.0.0.0', 8)) return false;
      const inner = within('10.0.0.0', 8) || within('172.16.0.0', 12) || within('192.168.0.0', 16) || within('100.64.0.0', 10) || within('169.254.0.0', 16);
      return prefix < (inner ? 24 : 12);
    }
    return prefix < (within('fc00::', 7) || within('fe80::', 10) ? 64 : 28);
  }

  /** @param {string} text */
  static #canonical(text) {
    if (isIPv4(text)) return { address: text, mapped: false };
    const v6 = new URL(`http://[${text}]/`).hostname.slice(1, -1);
    const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
    if (!m) return { address: v6, mapped: false };
    const [high, low] = [parseInt(m[1], 16), parseInt(m[2], 16)];
    return { address: `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`, mapped: true };
  }

  /** The numeric value of a canonical address. @param {string} text */
  static #value(text) {
    if (isIPv4(text)) return text.split('.').reduce((n, part) => (n << 8n) | BigInt(part), 0n);
    const [head, tail] = text.split('::').map((s) => (s === '' ? [] : s.split(':')));
    const groups = tail === undefined ? head : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
    return groups.reduce((n, group) => (n << 16n) | BigInt(`0x${group}`), 0n);
  }
}
