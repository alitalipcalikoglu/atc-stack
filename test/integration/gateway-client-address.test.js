import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../../src/env-file.js';
import { SetupContext } from '../../src/setup-context.js';
import { WorkspaceFixture } from '../fixtures/workspace.js';
import { freePort, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * A real gateway in front of a real atc-auth and a real atc-content, each with the `TRUSTED_PROXIES` and
 * keys `setup` writes. Auth is told the client by `X-Client-IP`, content by `X-Forwarded-For`: both
 * record the client's address, whatever the client put into those headers itself, and on their own
 * ports the address a caller connects from.
 */
const skip = process.env.STACK_INTEGRATION ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(import.meta.dirname, '..', '..', '..');
const scratch = mkdtempSync(join(tmpdir(), 'atc-client-address-'));
/** @type {ServiceProcess[]} */ const procs = [];
after(async () => {
  await stopAll(procs);
  rmSync(scratch, { recursive: true, force: true });
});

/** @param {string} name @param {number} port @param {Record<string, string>} env */
async function start(name, port, env) {
  const proc = new ServiceProcess({ name, cwd: join(workspaceRoot, name), entry: 'src/index.js', port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '0.0.0.0', LOG_LEVEL: 'info', ...env } });
  procs.push(proc);
  return proc.start();
}

/** An address of this host that is not loopback: a caller that uses it is not the gateway on loopback. */
const lan = Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

for (const { name, host, proxies, forwarded, seen, direct } of [
  // Nothing in front of the gateway: the client's own header is worthless.
  { name: 'loopback', host: '127.0.0.1', proxies: '', forwarded: '198.51.100.66', seen: '127.0.0.1', direct: lan },
  // One proxy in front, on this host, which appends the client it saw (203.0.113.9) to what the client wrote.
  { name: 'proxied', host: '127.0.0.1', proxies: '127.0.0.1', forwarded: '198.51.100.66, 203.0.113.9', seen: '203.0.113.9', direct: lan },
  // --public --host <address>: the gateway connects from that address, everybody else from another one.
  { name: 'public', host: lan, proxies: '127.0.0.1', forwarded: '198.51.100.66, 203.0.113.9', seen: '203.0.113.9', direct: '127.0.0.1' },
]) {
  test(`${name}: the services behind the gateway see the client's address, and a direct caller cannot name another`, { skip: skip || (!host || !direct) && 'this host has no address besides loopback' }, async () => {
    const ws = WorkspaceFixture.create(scratch);
    const password = 'a-long-enough-password-for-the-test';
    await ws.stack.setup({ host, local: host === '127.0.0.1', adminPassword: password });
    const path = join(ws.root, 'atc-gateway', '.env');
    writeFileSync(path, EnvFile.load(path).set('TRUSTED_PROXIES', proxies).toString());
    await ws.stack.setup();
    const written = (/** @type {string} */ id) => EnvFile.load(join(ws.root, id, '.env')).toObject();
    const [authEnv, gatewayEnv, contentEnv] = ['atc-auth', 'atc-gateway', 'atc-content'].map(written);
    assert.equal(contentEnv.TRUSTED_PROXIES, host === '127.0.0.1' ? '127.0.0.1,::1' : host);

    const ports = { notify: await freePort(), auth: await freePort(), content: await freePort(), gateway: await freePort() };
    const url = (/** @type {keyof typeof ports} */ n) => `http://127.0.0.1:${ports[n]}`;
    const keyPath = join(scratch, `jwt-${name}.pem`);
    writeFileSync(keyPath, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const notifyKey = String(authEnv.NOTIFY_API_KEY);
    await start('atc-notify', ports.notify, { DB_PATH: ':memory:', NOTIFY_API_KEYS: `atc-auth:${notifyKey}`, SMTP_URL: 'json:', SMTP_FROM: 'Harness <harness@example.test>' });
    await start('atc-auth', ports.auth, {
      DB_PATH: ':memory:', AUTH_API_KEYS: String(authEnv.AUTH_API_KEYS), TRUSTED_PROXIES: String(authEnv.TRUSTED_PROXIES),
      JWT_PRIVATE_KEY_PATH: keyPath, JWT_ISSUER: url('gateway'), JWT_AUDIENCE: 'app', APP_NAME: 'Harness',
      VERIFY_URL_TEMPLATE: 'https://example.test/verify?token={token}', RESET_URL_TEMPLATE: 'https://example.test/reset?token={token}',
      NOTIFY_URL: url('notify'), NOTIFY_API_KEY: notifyKey,
    });

    const { AUDIT_URL: _u, AUDIT_API_KEY: _k, PORT: _p, HOST: _h, ...own } = contentEnv;
    const content = await start('atc-content', ports.content, { ...own, DB_PATH: ':memory:' });

    // The generated routes, on the test's ports; the address the gateway connects to stays setup's.
    const routes = JSON.parse(readFileSync(join(ws.root, 'atc-gateway', 'routes.json'), 'utf8'));
    const route = (/** @type {string} */ id, /** @type {number} */ port) => {
      const { policy: _policy, ...r } = routes.routes.find((/** @type {any} */ x) => x.id === id);
      return { ...r, upstreams: r.upstreams.map((/** @type {string} */ u) => u.replace(/:\d+$/, `:${port}`)) };
    };
    const routesPath = join(scratch, `routes-${name}.json`);
    writeFileSync(routesPath, JSON.stringify({ jwt: { ...routes.jwt, issuer: url('gateway'), jwksUrl: `${url('auth')}/.well-known/jwks.json` }, routes: [route('auth-public', ports.auth), route('content-bundles', ports.content)] }));
    await start('atc-gateway', ports.gateway, { ROUTES_FILE: routesPath, AUTH_API_KEY: String(gatewayEnv.AUTH_API_KEY), CONTENT_API_KEY: String(gatewayEnv.CONTENT_API_KEY), TRUSTED_PROXIES: String(gatewayEnv.TRUSTED_PROXIES) });

    const key = SetupContext.keyEntries(authEnv.AUTH_API_KEYS).find((k) => k.holder === 'atc-console')?.secret;
    const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
    const account = { email: `address-${name}@example.test`, password };
    const created = await fetch(`${url('auth')}/v1/users`, { method: 'POST', headers, body: JSON.stringify(account) });
    const user = /** @type {any} */ (await created.json()).user;
    assert.equal(created.status, 201);
    const forged = { 'x-forwarded-for': forwarded, 'x-client-ip': '198.51.100.66' };
    const lastLogin = async () => {
      const events = /** @type {any} */ (await (await fetch(`${url('auth')}/v1/users/${user.id}/events?limit=1`, { headers })).json());
      assert.match(events.items[0].type, /login/);
      return events.items[0].ip;
    };

    const login = await fetch(`${url('gateway')}/api/auth/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...forged }, body: JSON.stringify(account) });
    assert.equal(login.status, 200, await login.text());
    assert.equal(await lastLogin(), seen);

    /** The client address content logs for one request. */
    const contentSees = async (/** @type {string} */ base, /** @type {string} */ bundle) => {
      await (await fetch(`${base}/v1/bundles/${bundle}`, { headers: forged })).arrayBuffer();
      const request = await waitUntil(() => content.lines.map((l) => /** @type {any} */ (l.json)).filter((l) => l?.req?.remoteAddress).at(-1), { message: 'content logged no request' });
      content.lines.length = 0;
      return request.req.remoteAddress;
    };
    await new Promise((r) => setTimeout(r, 200));
    content.lines.length = 0;
    assert.equal(await contentSees(`${url('gateway')}/api/content`, 'through'), seen);

    // Straight to the services' ports, with a real key that is not the gateway's: the socket address counts.
    assert.equal(await contentSees(`http://${direct}:${ports.content}`, 'direct'), direct);
    const bypass = await fetch(`http://${direct}:${ports.auth}/v1/auth/login`, { method: 'POST', headers: { ...headers, ...forged }, body: JSON.stringify(account) });
    assert.equal(bypass.status, 200, await bypass.text());
    assert.equal(await lastLogin(), direct);
  });
}
