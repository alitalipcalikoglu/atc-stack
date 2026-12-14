import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * Bulk redelivery over a real atc-webhook-out process and a real `node:http` receiver: events
 * published while the subscription was paused were never queued; a redelivery window queues exactly
 * those, skips the ones already delivered, pages with a cursor and is idempotent per (subscription,
 * event). Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {import('node:http').Server[]} */ const receivers = [];

after(async () => {
  if (!shouldRun) return;
  await stopAll(services);
  await Promise.all(receivers.map((s) => new Promise((r) => s.close(r))));
});

test('a redelivery window queues the events a paused subscription missed, skips delivered ones and pages by cursor', { skip }, async () => {
  const [port, receiverPort] = [await freePort(), await freePort()];
  /** @type {string[]} */ const received = [];
  const receiver = await new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { raw += c; });
      req.on('end', () => { received.push(JSON.parse(raw).type); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    });
    server.on('error', reject);
    server.listen(receiverPort, '127.0.0.1', () => resolvePromise(server));
  });
  receivers.push(receiver);

  const key = randomSecret();
  const wh = new ServiceProcess({
    name: 'atc-webhook-out', cwd: join(workspaceRoot, 'atc-webhook-out'), entry: 'src/index.js', port,
    env: {
      PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: ':memory:',
      WEBHOOK_API_KEYS: `harness:${key}:readwrite`, SECRETS_KEY: randomSecret(32),
      TARGET_ALLOW_HTTP: 'true', TARGET_ALLOW_PRIVATE: 'true', TARGET_ALLOWED_HOSTS: '127.0.0.1',
      RETRY_SCHEDULE_SEC: '1', POLL_MS: '100', DELIVERY_TIMEOUT_MS: '2000',
    },
  });
  await wh.start();
  services.push(wh);
  const call = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${wh.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' } });
  const json = async (/** @type {Response} */ r) => ({ status: r.status, body: await r.json() });
  const publish = async (/** @type {string} */ type) => {
    const r = await json(await call('/v1/events', { method: 'POST', body: JSON.stringify({ type, data: { type } }) }));
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return r.body;
  };

  const since = new Date(Date.now() - 1000).toISOString();
  const created = await json(await call('/v1/subscriptions', { method: 'POST', body: JSON.stringify({ name: 'orders', url: `http://127.0.0.1:${receiverPort}/hook`, events: ['order.*'] }) }));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const sid = created.body.subscription.id;

  // One event delivered normally, then the subscription is paused and misses three more.
  assert.equal((await publish('order.created')).deliveries, 1);
  await waitUntil(async () => received.includes('order.created'), { timeoutMs: 10_000, message: 'the first event delivered' });
  assert.equal((await call(`/v1/subscriptions/${sid}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) })).status, 200);
  for (const type of ['order.paid', 'order.shipped', 'order.refunded']) assert.equal((await publish(type)).deliveries, 0, `${type}: a paused subscription queues nothing`);
  assert.equal((await publish('invoice.sent')).deliveries, 0, 'not wanted by the subscription at all');
  assert.equal((await call(`/v1/subscriptions/${sid}`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) })).status, 200);

  // Page 1 of the window (limit 2): the delivered event is skipped, the first missed one is queued.
  const page1 = await json(await call(`/v1/subscriptions/${sid}/redeliver`, { method: 'POST', body: JSON.stringify({ since, limit: 2 }) }));
  assert.equal(page1.status, 202, JSON.stringify(page1.body));
  assert.deepEqual({ scanned: page1.body.scanned, queued: page1.body.queued, skipped: page1.body.skipped }, { scanned: 2, queued: 1, skipped: 1 });
  assert.ok(page1.body.nextCursor, 'more events in the window');

  // Page 2 continues from the cursor; the unwanted type is scanned but neither queued nor skipped.
  const page2 = await json(await call(`/v1/subscriptions/${sid}/redeliver`, { method: 'POST', body: JSON.stringify({ since, limit: 1000, cursor: page2Cursor(page1.body) }) }));
  assert.equal(page2.status, 202, JSON.stringify(page2.body));
  assert.deepEqual({ scanned: page2.body.scanned, queued: page2.body.queued, skipped: page2.body.skipped, nextCursor: page2.body.nextCursor }, { scanned: 3, queued: 2, skipped: 0, nextCursor: null });

  await waitUntil(async () => ['order.paid', 'order.shipped', 'order.refunded'].every((t) => received.includes(t)), { timeoutMs: 15_000, message: 'the three missed events delivered through redelivery' });
  assert.equal(received.filter((t) => t === 'order.created').length, 1, 'the already delivered event was not sent twice');
  assert.equal(received.includes('invoice.sent'), false);

  // Idempotent: the whole window again queues nothing new.
  const again = await json(await call(`/v1/subscriptions/${sid}/redeliver`, { method: 'POST', body: JSON.stringify({ since }) }));
  assert.deepEqual({ queued: again.body.queued, skipped: again.body.skipped }, { queued: 0, skipped: 4 });

  // A type filter narrows what counts as wanted (scanned still counts every event of the page); an inverted window is refused.
  const typed = await json(await call(`/v1/subscriptions/${sid}/redeliver`, { method: 'POST', body: JSON.stringify({ since, types: ['order.paid'] }) }));
  assert.deepEqual({ scanned: typed.body.scanned, queued: typed.body.queued, skipped: typed.body.skipped }, { scanned: 5, queued: 0, skipped: 1 });
  const inverted = await json(await call(`/v1/subscriptions/${sid}/redeliver`, { method: 'POST', body: JSON.stringify({ since: new Date().toISOString(), until: since }) }));
  assert.equal(inverted.status, 400);
  assert.equal(inverted.body.error.code, 'INVALID_RANGE');
});

/** The cursor of the next page as the API returned it: an opaque string, passed back unchanged. @param {any} page */
function page2Cursor(page) {
  assert.equal(typeof page.nextCursor, 'string', 'the redeliver cursor is an opaque string, never a number');
  return page.nextCursor;
}
