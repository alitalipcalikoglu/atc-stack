import { existsSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { EnvFile } from './env-file.js';
import { SetupContext } from './setup-context.js';

/**
 * Where a service of this installation listens, read from its `.env`, and how to ask it something from
 * this host. A service with its own certificate (`TLS_CERT_PATH`) is asked over https without checking
 * the name: the certificate is for its public name, not for this address, and nothing secret is sent.
 */
export class ServiceAddress {
  /** Bind host and port (the manifest port on loopback before setup wrote one); loopback stands in for the wildcard bind. @param {string} root @param {string} id */
  static of(root, id) {
    const path = join(root, id, '.env');
    const env = existsSync(path) ? EnvFile.load(path) : new EnvFile([]);
    const bind = env.get('HOST');
    const host = !bind || bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind;
    const port = Number(env.get('PORT') || SetupContext.port(id));
    const tls = Boolean(env.get('TLS_CERT_PATH'));
    return { host, port, tls, url: `${tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}` };
  }

  /**
   * `GET` of a service's own address. http goes through `plain` (the injected `fetch`).
   * @param {string} url @param {number} timeoutMs @param {typeof fetch} plain @returns {Promise<Response>}
   */
  static get(url, timeoutMs, plain) {
    const signal = AbortSignal.timeout(timeoutMs);
    if (!url.startsWith('https:')) return plain(url, { signal });
    return new Promise((resolve, reject) => {
      const req = request(url, { signal, agent: false, rejectUnauthorized: false }, (res) => {
        /** @type {Buffer[]} */ const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          const status = res.statusCode ?? 502;
          resolve(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers: { date: res.headers.date ?? '' } }));
        });
      });
      req.on('error', reject);
      req.end();
    });
  }
}
