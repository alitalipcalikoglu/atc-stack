import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../../src/env-file.js';
import { SetupContext } from '../../src/setup-context.js';
import { WorkspaceFixture } from '../fixtures/workspace.js';
import { freePort, ServiceProcess, stopAll } from './harness.js';

/**
 * A real gateway in front of a real atc-auth, each with the `TRUST_PROXY_HOPS` and keys `setup`
 * writes: the address auth records for a login is the client's, whatever the client put into
 * `X-Forwarded-For` or `X-Client-IP` itself, also when auth's port is reachable directly.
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
  const proc = new ServiceProcess({ name, cwd: join(workspaceRoot, name), entry: 'src/index.js', port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', ...env } });
  procs.push(proc);
  return proc.start();
}

for (const { name, proxies, install, hops, forwarded, seen, direct } of [
  // Nothing in front of the gateway: the client's own header is worthless.
  { name: 'loopback', proxies: '0', install: {}, hops: '1', forwarded: '198.51.100.66', seen: '127.0.0.1', direct: null },
  // One proxy in front, which appends the client it saw (203.0.113.9) to what the client wrote.
  { name: 'proxied', proxies: '1', install: {}, hops: '2', forwarded: '198.51.100.66, 203.0.113.9', seen: '203.0.113.9', direct: null },
  // --public: auth is reachable without the gateway, so it trusts no header; a forged one changes nothing.
  { name: 'public', proxies: '1', install: { host: '10.9.8.7', local: false }, hops: '0', forwarded: '198.51.100.66, 203.0.113.9', seen: '203.0.113.9', direct: '127.0.0.1' },
]) {
  test(`${name}: a client-written X-Forwarded-For does not change the address atc-auth records`, { skip }, async () => {
    const ws = WorkspaceFixture.create(scratch);
    const password = 'a-long-enough-password-for-the-test';
    await ws.stack.setup({ ...install, adminPassword: password });
    if (proxies !== '0') {
      const path = join(ws.root, 'atc-gateway', '.env');
      writeFileSync(path, EnvFile.load(path).set('TRUST_PROXY_HOPS', proxies).toString());
      await ws.stack.setup(install);
    }
    const written = (/** @type {string} */ id) => EnvFile.load(join(ws.root, id, '.env')).toObject();
    const [authEnv, gatewayEnv] = [written('atc-auth'), written('atc-gateway')];
    assert.equal(authEnv.TRUST_PROXY_HOPS, hops);

    const ports = { notify: await freePort(), auth: await freePort(), gateway: await freePort() };
    const url = (/** @type {keyof typeof ports} */ n) => `http://127.0.0.1:${ports[n]}`;
    const keyPath = join(scratch, `jwt-${name}.pem`);
    writeFileSync(keyPath, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const notifyKey = String(authEnv.NOTIFY_API_KEY);
    await start('atc-notify', ports.notify, { DB_PATH: ':memory:', NOTIFY_API_KEYS: `atc-auth:${notifyKey}`, SMTP_URL: 'json:', SMTP_FROM: 'Harness <harness@example.test>' });
    await start('atc-auth', ports.auth, {
      DB_PATH: ':memory:', AUTH_API_KEYS: String(authEnv.AUTH_API_KEYS), TRUST_PROXY_HOPS: String(authEnv.TRUST_PROXY_HOPS),
      JWT_PRIVATE_KEY_PATH: keyPath, JWT_ISSUER: url('gateway'), JWT_AUDIENCE: 'app', APP_NAME: 'Harness',
      VERIFY_URL_TEMPLATE: 'https://example.test/verify?token={token}', RESET_URL_TEMPLATE: 'https://example.test/reset?token={token}',
      NOTIFY_URL: url('notify'), NOTIFY_API_KEY: notifyKey,
    });

    const routes = JSON.parse(readFileSync(join(ws.root, 'atc-gateway', 'routes.json'), 'utf8'));
    const { policy: _policy, ...route } = routes.routes.find((/** @type {any} */ r) => r.id === 'auth-public');
    const routesPath = join(scratch, `routes-${name}.json`);
    writeFileSync(routesPath, JSON.stringify({ jwt: { ...routes.jwt, issuer: url('gateway'), jwksUrl: `${url('auth')}/.well-known/jwks.json` }, routes: [{ ...route, upstreams: [url('auth')] }] }));
    await start('atc-gateway', ports.gateway, { ROUTES_FILE: routesPath, AUTH_API_KEY: String(gatewayEnv.AUTH_API_KEY), TRUST_PROXY_HOPS: String(gatewayEnv.TRUST_PROXY_HOPS) });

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

    if (direct) {
      // Straight to auth's port, with a real key that is not the gateway's: the socket address counts.
      const bypass = await fetch(`${url('auth')}/v1/auth/login`, { method: 'POST', headers: { ...headers, ...forged }, body: JSON.stringify(account) });
      assert.equal(bypass.status, 200, await bypass.text());
      assert.equal(await lastLogin(), direct);
    }
  });
}
