import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ServiceAddress } from '../src/service-address.js';
import { Stack } from '../src/stack.js';

const root = mkdtempSync(join(tmpdir(), 'stack-address-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** @param {string} id @param {string} text */
const env = (id, text) => { mkdirSync(join(root, id), { recursive: true }); writeFileSync(join(root, id, '.env'), text); };

test('service address: bind host, port and scheme come from the .env', () => {
  assert.equal(ServiceAddress.of(root, 'atc-geo').url, 'http://127.0.0.1:3012', 'before setup wrote one');
  env('atc-geo', 'HOST=0.0.0.0\nPORT=4100\n');
  assert.equal(ServiceAddress.of(root, 'atc-geo').url, 'http://127.0.0.1:4100');
  env('atc-geo', 'HOST=::1\nPORT=4100\nTLS_CERT_PATH=/x.pem\n');
  assert.equal(ServiceAddress.of(root, 'atc-geo').url, 'https://[::1]:4100');
});

test('a service with its own certificate is asked over https: waitReady and status see it ready', async (t) => {
  const [cert, key] = [join(root, 'cert.pem'), join(root, 'key.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=geo.example.com'], { stdio: 'ignore' });
  let ready = 200;
  const server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => { res.statusCode = req.url === '/ready' ? ready : 200; res.end('{"version":"1.2.3"}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  t.after(() => server.close());
  env('atc-geo', `HOST=127.0.0.1\nPORT=${/** @type {import('node:net').AddressInfo} */ (server.address()).port}\nTLS_CERT_PATH=${cert}\nTLS_KEY_PATH=${key}\n`);
  const stack = new Stack({ root, log: () => {}, fetch: /** @type {typeof fetch} */ (async () => { throw new TypeError('not over http'); }) });
  const [row] = await stack.waitReady(5_000, ['atc-geo']);
  assert.deepEqual([row.id, row.ok, row.url.startsWith('https://')], ['atc-geo', true, true]);
  assert.equal((await stack.status()).find((r) => r.id === 'atc-geo')?.ok, true);
  const info = (await stack.matrix()).find((r) => r.id === 'atc-geo');
  assert.equal(info?.infoOk && info.version, '1.2.3');
  ready = 503;
  assert.equal((await stack.waitReady(600, ['atc-geo']))[0].ok, false, 'a service that is not ready stays so');
});
