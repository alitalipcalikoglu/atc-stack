import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * atc-notify is down while atc-status opens an incident: the alert waits in atc-status, survives a
 * restart of it, and goes out once, after atc-notify is back. The first retry comes after 30 seconds, so
 * this test takes that long.
 * Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {string} */ let scratch;
/** @type {import('node:http').Server|null} */ let target = null;

before(() => { if (shouldRun) scratch = mkdtempSync(join(tmpdir(), 'status-notify-')); });
after(async () => {
  if (!shouldRun) return;
  await stopAll(services);
  target?.closeAllConnections();
  target?.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** @param {string} id @param {Record<string, string>} env @param {number} port */
async function start(id, env, port) {
  const proc = new ServiceProcess({ name: id, cwd: join(workspaceRoot, id), entry: 'src/index.js', port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: join(scratch, `${id}.db`), ...env } });
  services.push(proc);
  await proc.start();
  return proc;
}

test('an incident during an outage of atc-notify ends in one delivered alert', { skip, timeout: 120_000 }, async () => {
  const [notifyPort, statusPort] = [await freePort(), await freePort()];
  const [notifyKey, readerKey, statusKey] = [randomSecret(), randomSecret(), randomSecret()];
  const notifyEnv = { NOTIFY_API_KEYS: `atc-status:${notifyKey}:readwrite,harness:${readerKey}:admin`, SMTP_URL: 'json:', SMTP_FROM: 'atc-web <no-reply@localhost>', WORKER_POLL_MS: '100' };
  const statusEnv = {
    STATUS_API_KEYS: `harness:${statusKey}:admin`, MONITOR_SEEDS: '', TICK_MS: '100',
    NOTIFY_URL: `http://127.0.0.1:${notifyPort}`, NOTIFY_API_KEY: notifyKey, ALERT_EMAILS: 'ops@example.com',
    TARGET_ALLOW_HTTP: 'true', TARGET_ALLOW_PRIVATE: 'true', TARGET_ALLOWED_HOSTS: '127.0.0.1',
  };
  target = createServer((_req, res) => { res.writeHead(500).end(); });
  await new Promise((done) => target?.listen(0, '127.0.0.1', () => done(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (target.address());

  const notify = await start('atc-notify', notifyEnv, notifyPort);
  await notify.stop();
  let status = await start('atc-status', statusEnv, statusPort);
  const s = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${status.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${statusKey}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  const created = await s('/v1/monitors/shop', { method: 'PUT', body: JSON.stringify({ name: 'Shop', url: `http://127.0.0.1:${port}/`, intervalSec: 60, failThreshold: 1 }) });
  assert.equal(created.status, 201, await created.text());
  await s('/v1/monitors/shop/check', { method: 'POST' });

  const incident = () => s('/v1/incidents').then(async (r) => (await r.json()).items[0]);
  await waitUntil(async () => (await incident())?.notifyError, { timeoutMs: 15_000, message: 'the failed alert to be noted on the incident' });
  assert.match((await incident()).notifyError, /^opened: email: /);
  const pending = async () => /status_alert_delivery_pending\{channel="email"\} (\d+)/.exec(await (await s('/metrics')).text())?.[1];
  assert.equal(await pending(), '1');

  await status.stop();
  status = await start('atc-status', statusEnv, statusPort);
  assert.equal(await pending(), '1', 'the alert outlives the process');

  const back = await start('atc-notify', notifyEnv, notifyPort);
  const mails = async () => (await (await fetch(`${back.baseUrl}/v1/messages`, { headers: { authorization: `Bearer ${readerKey}` } })).json()).items ?? [];
  await waitUntil(async () => (await mails()).some((/** @type {any} */ m) => ['sent', 'delivered'].includes(m.status)), { timeoutMs: 60_000, message: 'the alert to be sent once atc-notify is back' });
  assert.equal(await waitUntil(async () => ((await pending()) === '0' ? 'none' : null), { message: 'nothing waiting any more' }), 'none');
  const sent = await mails();
  assert.equal(sent.length, 1, 'one alert, not one per attempt');
  assert.ok(JSON.stringify(sent[0]).includes('ops@example.com'));
  const over = await incident();
  assert.equal(over.notifyError, null);
  assert.equal(over.closedAt, null, 'the incident itself is still open');
});
