import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { EnvFile } from '../../src/env-file.js';
import { SetupContext } from '../../src/setup-context.js';
import { WorkspaceFixture } from '../fixtures/workspace.js';
import { freePort, ServiceProcess, stopAll } from './harness.js';

/**
 * A real gateway, atc-auth and atc-media with the routes, keys and quota `setup` writes: sign-up and
 * sign-in are the only anonymous way into atc-auth, and users of the gateway's one media key cannot
 * touch each other's files.
 */
const skip = process.env.STACK_INTEGRATION ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(import.meta.dirname, '..', '..', '..');
const scratch = mkdtempSync(join(tmpdir(), 'atc-end-users-'));
/** @type {ServiceProcess[]} */ const procs = [];
/** @type {ServiceProcess} */ let auth;
/** @type {ServiceProcess} */ let media;
/** @type {ServiceProcess} */ let gateway;
/** @type {string} */ let consoleMediaKey;
const password = 'a-long-enough-password-for-the-test';

/** @param {string} name @param {number} port @param {Record<string, string>} env */
async function start(name, port, env) {
  const proc = new ServiceProcess({ name, cwd: join(workspaceRoot, name), entry: 'src/index.js', port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', ...env } });
  procs.push(proc);
  return proc.start();
}

before(async () => {
  if (skip) return;
  const ws = WorkspaceFixture.create(scratch);
  await ws.stack.setup({ adminPassword: password });
  const written = (/** @type {string} */ id) => EnvFile.load(join(ws.root, id, '.env')).toObject();
  const [authEnv, mediaEnv, gatewayEnv] = [written('atc-auth'), written('atc-media'), written('atc-gateway')];
  consoleMediaKey = String(SetupContext.keyEntries(mediaEnv.MEDIA_API_KEYS).find((k) => k.holder === 'atc-console')?.secret);

  const ports = { notify: await freePort(), auth: await freePort(), media: await freePort(), gateway: await freePort() };
  const url = (/** @type {keyof typeof ports} */ n) => `http://127.0.0.1:${ports[n]}`;
  const keyPath = join(scratch, 'jwt.pem');
  writeFileSync(keyPath, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const pick = (/** @type {Record<string, string>} */ from, /** @type {string[]} */ names) => Object.fromEntries(names.map((n) => [n, String(from[n])]));

  await start('atc-notify', ports.notify, { DB_PATH: ':memory:', NOTIFY_API_KEYS: `atc-auth:${authEnv.NOTIFY_API_KEY}`, SMTP_URL: 'json:', SMTP_FROM: 'Harness <harness@example.test>' });
  auth = await start('atc-auth', ports.auth, {
    ...pick(authEnv, ['AUTH_API_KEYS', 'TRUST_PROXY_HOPS', 'NOTIFY_API_KEY']), DB_PATH: ':memory:', JWT_PRIVATE_KEY_PATH: keyPath,
    JWT_ISSUER: url('gateway'), JWT_AUDIENCE: String(authEnv.JWT_AUDIENCE || 'app'), APP_NAME: 'Harness', NOTIFY_URL: url('notify'),
    VERIFY_URL_TEMPLATE: 'https://example.test/verify?token={token}', RESET_URL_TEMPLATE: 'https://example.test/reset?token={token}',
  });
  media = await start('atc-media', ports.media, {
    ...pick(mediaEnv, ['MEDIA_API_KEYS', 'ADMIN_KEYS', 'KEY_QUOTA_BYTES', 'KEY_MAX_UPLOAD_BYTES', 'SIGNING_SECRET', 'ALLOWED_TYPES', 'TRUST_PROXY_HOPS']),
    DB_PATH: ':memory:', DATA_DIR: join(scratch, 'files'), PUBLIC_BASE_URL: url('media'),
  });

  const generated = JSON.parse(readFileSync(join(ws.root, 'atc-gateway', 'routes.json'), 'utf8'));
  const upstream = /** @type {Record<string, string>} */ ({ 'auth-public': url('auth'), 'auth-signup': url('auth'), 'media-user': url('media'), 'media-files': url('media') });
  const routes = generated.routes.filter((/** @type {any} */ r) => upstream[r.id]).map((/** @type {any} */ { policy: _policy, ...r }) => ({ ...r, upstreams: [upstream[r.id]] }));
  assert.equal(routes.length, 4);
  const routesPath = join(scratch, 'routes.json');
  writeFileSync(routesPath, JSON.stringify({ jwt: { ...generated.jwt, issuer: url('gateway'), jwksUrl: `${url('auth')}/.well-known/jwks.json` }, routes }));
  gateway = await start('atc-gateway', ports.gateway, { ROUTES_FILE: routesPath, ...pick(gatewayEnv, ['AUTH_API_KEY', 'MEDIA_API_KEY', 'TRUST_PROXY_HOPS']) });
});

after(async () => {
  await stopAll(procs);
  rmSync(scratch, { recursive: true, force: true });
});

/** A JSON POST through the gateway. @param {string} path @param {unknown} body */
const post = (path, body) => fetch(`${gateway.baseUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Sign up and sign in through the gateway. @param {string} email */
async function signUp(email) {
  const created = await post('/api/auth/v1/users', { email, password });
  assert.equal(created.status, 201, await created.clone().text());
  const login = await post('/api/auth/v1/auth/login', { email, password });
  assert.equal(login.status, 200, await login.clone().text());
  const { user, tokens } = /** @type {any} */ (await login.json());
  return { id: String(user.id), token: String(tokens.accessToken), refresh: String(tokens.refreshToken) };
}

/** A request whose target reaches the gateway byte for byte (`fetch` would normalise it). @param {string} method @param {string} path @returns {Promise<number>} */
const raw = (method, path) => new Promise((done, fail) => {
  const { hostname, port } = new URL(gateway.baseUrl);
  const req = request({ hostname, port, method, path, headers: { 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode ?? 0)); });
  req.on('error', fail);
  req.end(method === 'GET' ? undefined : '{}');
});

const incoming = () => auth.lines.filter((l) => l.json?.msg === 'incoming request').map((l) => String(/** @type {any} */ (l.json).req.url));

test('sign-up, sign-in and refresh work; no spelling of a user-management path reaches atc-auth', { skip }, async () => {
  const user = await signUp('carol@example.test');
  const refreshed = await post('/api/auth/v1/auth/refresh', { refreshToken: user.refresh });
  assert.equal(refreshed.status, 200, await refreshed.text());
  await new Promise((r) => setTimeout(r, 100));
  const seen = incoming().length;

  const id = user.id;
  const attempts = [
    ...['anonymize', 'unlock', 'disable', 'enable', 'sessions/revoke', 'mfa/disable', 'email'].map((a) => `/api/auth/v1/users/${id}/${a}`),
    `/api/auth/v1/users/${id}`, `/api/auth/v1/Users/${id}/anonymize`, `/api/auth/V1/users/${id}/unlock`, `/API/auth/v1/users/${id}/anonymize`,
    `/api/auth/v1/users/${id}/anonymize/`, `/api/auth//v1/users/${id}/anonymize`, `/api/auth/v1//users/${id}/unlock`,
    `/api/auth/v1/auth/../users/${id}/anonymize`, `/api/auth/v1/auth/%2e%2e/users/${id}/anonymize`, `/api/auth/v1/auth/..%2fusers/${id}/anonymize`,
    `/api/auth/v1/auth/..;/users/${id}/anonymize`, `/api/auth/v1/%75sers/${id}/anonymize`, `/api/auth/v1/users%2f${id}%2fanonymize`,
    `/api/auth/v1/users;x/${id}/anonymize`, `/api/auth/v1/users\\${id}\\anonymize`, '/api/auth/v1/users/', '/api/auth/v1/Users',
  ];
  for (const path of attempts) {
    const status = await raw('POST', path);
    assert.ok(status === 404 || status === 400, `${path} answered ${status}`);
  }
  assert.equal(await raw('GET', '/api/auth/v1/users'), 405, 'listing users is not public');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(incoming().slice(seen).filter((u) => u.startsWith('/v1/')), []);
  const login = await post('/api/auth/v1/auth/login', { email: 'carol@example.test', password });
  assert.equal(login.status, 200, 'the account is untouched');
});

test('two users cannot list, read, sign, change, delete or restore each other\'s file; the console\'s admin key sees both', { skip }, async () => {
  const [ana, ben] = [await signUp('ana@example.test'), await signUp('ben@example.test')];
  const as = (/** @type {{ token: string }} */ who, /** @type {string} */ method, /** @type {string} */ path, /** @type {Record<string, string>} */ headers = {}, /** @type {BodyInit|undefined} */ body = undefined) =>
    fetch(`${gateway.baseUrl}/api/media${path}`, { method, headers: { authorization: `Bearer ${who.token}`, ...headers }, body });
  const upload = async (/** @type {{ token: string }} */ who, /** @type {string} */ name, /** @type {string} */ type, /** @type {Buffer} */ bytes) => {
    const res = await as(who, 'PUT', `/v1/files?name=${name}`, { 'content-type': type }, new Uint8Array(bytes));
    assert.equal(res.status, 201, await res.clone().text());
    return String(/** @type {any} */ (await res.json()).file.id);
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4ISd3Qk6OAUIBAB8mBBGFRCvEAAAAAElFTkSuQmCC', 'base64');
  const files = [
    { owner: ana, other: ben, id: await upload(ana, 'ana.png', 'image/png', png) },
    { owner: ben, other: ana, id: await upload(ben, 'ben.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n%%EOF\n')) },
  ];
  const listed = async (/** @type {Response} */ res) => /** @type {any} */ (await res.json()).items.map((/** @type {any} */ f) => f.id);
  for (const { owner, other, id } of files) {
    // A client-written X-User-Id naming the owner changes nothing.
    const spoof = { 'x-user-id': owner.id };
    assert.deepEqual(await listed(await as(owner, 'GET', '/v1/files')), [id]);
    assert.ok(!(await listed(await as(other, 'GET', '/v1/files', spoof))).includes(id));
    assert.ok(!(await listed(await as(other, 'GET', `/v1/files?endUser=${owner.id}`))).includes(id));
    const refused = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {Record<string, string>} */ headers = {}, /** @type {string|undefined} */ body = undefined) =>
      assert.equal((await as(other, method, path, { ...spoof, ...headers }, body)).status, 404, `${method} ${path}`);
    await refused('GET', `/v1/files/${id}`);
    await refused('POST', `/v1/files/${id}/urls`);
    await refused('PATCH', `/v1/files/${id}`, { 'content-type': 'application/json' }, JSON.stringify({ visibility: 'public' }));
    await refused('DELETE', `/v1/files/${id}`);
    assert.equal((await as(other, 'DELETE', `/v1/files/${id}?permanent=true`, spoof)).status, 403, 'removing bytes at once needs an admin key');
    assert.equal((await as(owner, 'DELETE', `/v1/files/${id}`)).status, 204);
    await refused('POST', `/v1/files/${id}/restore`);
    assert.equal((await as(owner, 'POST', `/v1/files/${id}/restore`)).status, 200);
    assert.equal((await as(owner, 'GET', `/v1/files/${id}`)).status, 200);
  }
  const admin = { authorization: `Bearer ${consoleMediaKey}` };
  const all = await listed(await fetch(`${media.baseUrl}/v1/files`, { headers: admin }));
  for (const { id, owner } of files) {
    assert.ok(all.includes(id));
    const file = await fetch(`${media.baseUrl}/v1/files/${id}`, { headers: admin });
    assert.equal(/** @type {any} */ (await file.json()).file.endUser, owner.id);
  }
});
