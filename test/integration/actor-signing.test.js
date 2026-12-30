import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { EnvFile } from '../../src/env-file.js';
import { SetupContext } from '../../src/setup-context.js';
import { WorkspaceFixture } from '../fixtures/workspace.js';
import { freePort, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * A real console, atc-content, atc-flags and atc-audit, wired with the keys and signing secrets
 * `setup` writes: the signed-in admin is who the services record, a bare `X-Actor` from the
 * console's key is refused, and a signature made for one service is worth nothing at another.
 */
const skip = process.env.STACK_INTEGRATION ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(import.meta.dirname, '..', '..', '..');
const scratch = mkdtempSync(join(tmpdir(), 'atc-actor-'));
const { ActorToken } = await import(pathToFileURL(join(workspaceRoot, 'atc-content', 'node_modules', '@atc-web', 'atc-service-core', 'src', 'actor.js')).href);
/** @type {ServiceProcess[]} */ const procs = [];
after(async () => {
  await stopAll(procs);
  rmSync(scratch, { recursive: true, force: true });
});

/** @param {string} name @param {string} entry @param {number} port @param {Record<string, string>} env @param {string} [cwd] */
async function start(name, entry, port, env, cwd = join(workspaceRoot, name)) {
  const proc = new ServiceProcess({ name, cwd, entry, port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: ':memory:', ...env } });
  procs.push(proc);
  return proc.start();
}

/** The console's checkout with its real sources and build, and a database of its own. */
function consoleDir() {
  const real = join(workspaceRoot, 'atc-console');
  const dir = join(scratch, 'atc-console');
  mkdirSync(dir);
  for (const name of ['src', 'node_modules', 'build']) symlinkSync(join(real, name), join(dir, name), 'dir');
  for (const name of ['server.mjs', 'openapi.yaml', 'package.json']) cpSync(join(real, name), join(dir, name));
  return dir;
}

test('the console signs the admin in as the author at atc-content and atc-flags; unsigned or borrowed signatures are refused', { skip }, async () => {
  const ws = WorkspaceFixture.create(scratch);
  await ws.stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
  const written = (/** @type {string} */ id) => EnvFile.load(join(ws.root, id, '.env')).toObject();
  // Only the variables under test come from setup's files: their URLs point at this machine's fixed ports.
  const take = (/** @type {string} */ id, /** @type {string[]} */ names) => Object.fromEntries(names.map((n) => [n, String(written(id)[n])]));

  const ports = { audit: await freePort(), content: await freePort(), flags: await freePort(), console: await freePort() };
  const url = (/** @type {keyof typeof ports} */ n) => `http://127.0.0.1:${ports[n]}`;
  await start('atc-audit', 'src/index.js', ports.audit, take('atc-audit', ['AUDIT_API_KEYS']));
  const actorNames = ['ACTOR_KEYS', 'ACTOR_SIGNING_KEY', 'AUDIT_API_KEY'];
  await start('atc-content', 'src/index.js', ports.content, { ...take('atc-content', ['CONTENT_API_KEYS', ...actorNames]), AUDIT_URL: url('audit') });
  await start('atc-flags', 'src/index.js', ports.flags, { ...take('atc-flags', ['FLAGS_API_KEYS', ...actorNames]), AUDIT_URL: url('audit') });

  const generated = JSON.parse(readFileSync(join(ws.root, 'atc-console', 'services.json'), 'utf8')).services;
  const at = { 'atc-content': url('content'), 'atc-flags': url('flags') };
  const services = generated.filter((/** @type {any} */ s) => s.id in at).map((/** @type {any} */ s) => ({ ...s, url: at[/** @type {keyof typeof at} */ (s.id)] }));
  const servicesFile = join(scratch, 'services.json');
  writeFileSync(servicesFile, JSON.stringify({ services }));
  const consoleEnv = take('atc-console', services.flatMap((/** @type {any} */ s) => [s.apiKeyEnv, s.actorSigningKeyEnv]));

  const dir = consoleDir();
  const load = (/** @type {string} */ file) => import(pathToFileURL(join(dir, 'src', file)).href);
  const [{ Database }, { PasswordHasher }, { AdminStore }] = await Promise.all([load('db.js'), load('crypto/password.js'), load('store/admin-store.js')]);
  const username = 'signer';
  const password = 'correct horse battery staple 9';
  const db = new Database(join(dir, 'data', 'console.db'));
  new AdminStore(db).create({ username, name: 'Signing Admin', passwordHash: await new PasswordHasher({ logN: 14 }).hash(password), role: 'admin' });
  db.close();
  await start('atc-console', 'server.mjs', ports.console, { ...consoleEnv, SERVICES_FILE: servicesFile, DB_PATH: './data/console.db' }, dir);

  const login = await fetch(`${url('console')}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-console-request': '1' }, body: JSON.stringify({ username, password }) });
  assert.equal(login.status, 200, await login.text());
  const cookie = String(login.headers.get('set-cookie')).split(';')[0];
  const viaConsole = (/** @type {string} */ path, /** @type {object|undefined} */ body) => fetch(`${url('console')}/api/services/${path}`, {
    method: body ? 'POST' : 'GET', headers: { cookie, 'x-console-request': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
  });

  const namespace = await viaConsole('atc-content/atc-content/namespaces', { name: 'signed', defaultLocale: 'en' });
  assert.equal(namespace.status, 201, await namespace.text());
  const flag = await viaConsole('atc-flags/atc-flags/flags', { key: 'signed-flag', kind: 'boolean' });
  assert.equal(flag.status, 201, await flag.text());

  const flagsKey = SetupContext.keyEntries(written('atc-flags').FLAGS_API_KEYS).find((k) => k.holder === 'atc-console')?.secret;
  const contentKey = SetupContext.keyEntries(written('atc-content').CONTENT_API_KEYS).find((k) => k.holder === 'atc-console')?.secret;
  const history = await (await fetch(`${url('flags')}/v1/flags/signed-flag/history`, { headers: { authorization: `Bearer ${flagsKey}`, ...ActorToken.headers(String(consoleEnv.FLAGS_ACTOR_SIGNING_KEY), { actor: username, keyId: 'atc-console', audience: 'atc-flags', role: 'admin' }) } })).text();
  assert.match(history, /"atc-console\/signer"/, 'the flag history names the admin');

  const auditKey = SetupContext.keyEntries(written('atc-audit').AUDIT_API_KEYS).find((k) => k.holder === 'atc-console')?.secret;
  for (const action of ['atc-content.namespace.create', 'atc-flags.flag.create']) {
    const event = await waitUntil(async () => {
      const res = await fetch(`${url('audit')}/v1/events?action=${action}`, { headers: { authorization: `Bearer ${auditKey}` } });
      const text = await res.text();
      assert.equal(res.status, 200, text);
      return JSON.parse(text).items[0];
    }, { timeoutMs: 20_000, message: `the ${action} audit event` });
    assert.match(JSON.stringify(event.actor), /signer/, `${action} is attributed to the admin`);
  }

  const call = async (/** @type {keyof typeof ports} */ service, /** @type {string|undefined} */ key, /** @type {Record<string, string>} */ headers) => {
    const res = await fetch(`${url(service)}${service === 'content' ? '/v1/namespaces' : '/v1/flags'}`, {
      method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(service === 'content' ? { name: 'forged', defaultLocale: 'en' } : { key: 'forged', kind: 'boolean' }),
    });
    return { status: res.status, code: JSON.parse(await res.text()).error?.code };
  };
  const signed = (/** @type {string} */ secret, /** @type {string} */ audience) => ActorToken.headers(secret, { actor: username, keyId: 'atc-console', audience, role: 'admin' });
  assert.deepEqual(await call('content', contentKey, { 'x-actor': username }), { status: 400, code: 'ACTOR_REQUIRED' });
  assert.deepEqual(await call('flags', flagsKey, { 'x-actor': username }), { status: 400, code: 'ACTOR_REQUIRED' });
  const refused = { status: 403, code: 'ACTOR_SIGNATURE_INVALID' };
  assert.deepEqual(await call('flags', flagsKey, signed(String(consoleEnv.CONTENT_ACTOR_SIGNING_KEY), 'atc-content')), refused, 'a signature made for atc-content');
  assert.deepEqual(await call('content', contentKey, signed(String(consoleEnv.FLAGS_ACTOR_SIGNING_KEY), 'atc-flags')), refused, 'a signature made for atc-flags');
  assert.deepEqual(await call('content', contentKey, signed(String(consoleEnv.FLAGS_ACTOR_SIGNING_KEY), 'atc-content')), refused, 'another service\'s secret');
  assert.deepEqual(await call('content', contentKey, signed(String(consoleEnv.CONTENT_ACTOR_SIGNING_KEY), 'atc-flags')), refused, 'another audience');
});
