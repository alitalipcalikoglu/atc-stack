import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll } from './harness.js';

/**
 * Dead-letter queues over a real atc-queue process: a message that dies in a queue with a
 * `deadLetterQueue` moves there as a ready message that remembers its origin, the nack that killed it
 * answers with the message where it now sits, and "redrive back" returns it to the origin queue with
 * its attempts reset. Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];

after(async () => { if (shouldRun) await stopAll(services); });

test('a dead message moves to the dead-letter queue with its origin and redrive back returns it to the origin queue', { skip }, async () => {
  const port = await freePort();
  const key = randomSecret();
  const queue = new ServiceProcess({
    name: 'atc-queue', cwd: join(workspaceRoot, 'atc-queue'), entry: 'src/index.js', port,
    env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: ':memory:', QUEUE_API_KEYS: `harness:${key}:admin`, REAP_MS: '200' },
  });
  await queue.start();
  services.push(queue);
  const q = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${queue.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' } });
  const json = async (/** @type {Response} */ r) => ({ status: r.status, body: await r.json() });

  assert.equal((await q('/v1/queues/jobs-dlq', { method: 'PUT', body: JSON.stringify({ description: 'dead letters of jobs' }) })).status, 201);
  const missing = await json(await q('/v1/queues/jobs', { method: 'PUT', body: JSON.stringify({ maxAttempts: 1, deadLetterQueue: 'nope' }) }));
  assert.equal(missing.status, 400, 'a dead-letter queue must exist');
  assert.equal((await q('/v1/queues/jobs', { method: 'PUT', body: JSON.stringify({ maxAttempts: 1, deadLetterQueue: 'jobs-dlq' }) })).status, 201);

  const enq = await json(await q('/v1/queues/jobs/messages', { method: 'POST', body: JSON.stringify({ body: { n: 1 } }) }));
  assert.equal(enq.status, 201, JSON.stringify(enq.body));
  const id = enq.body.message.id;
  const pulled = await json(await q('/v1/queues/jobs/pull', { method: 'POST', body: JSON.stringify({ max: 1 }) }));
  assert.equal(pulled.body.messages[0].id, id);

  // The nack that kills the message answers 200 with the message as it now sits in the DLQ.
  const nack = await json(await q(`/v1/queues/jobs/messages/${id}/nack`, { method: 'POST', body: JSON.stringify({ leaseToken: pulled.body.messages[0].leaseToken, dead: true, error: 'poison' }) }));
  assert.equal(nack.status, 200, JSON.stringify(nack.body));
  assert.equal(nack.body.outcome, 'dead');
  assert.deepEqual([nack.body.message.queue, nack.body.message.state, nack.body.message.attempts], ['jobs-dlq', 'ready', 0]);
  assert.deepEqual({ queue: nack.body.message.meta.origin.queue, reason: nack.body.message.meta.origin.reason, attempts: nack.body.message.meta.origin.attempts, lastError: nack.body.message.meta.origin.lastError }, { queue: 'jobs', reason: 'nack', attempts: 1, lastError: 'poison' });

  // It left the origin queue entirely: no dead letter there, one ready message in the DLQ.
  const originDead = await json(await q('/v1/queues/jobs/messages?state=dead'));
  assert.equal(originDead.body.items.length, 0, 'dead messages leave a queue that has a DLQ');
  const dlqReady = await json(await q('/v1/queues/jobs-dlq/messages?state=ready'));
  assert.deepEqual(dlqReady.body.items.map((/** @type {any} */ m) => m.id), [id]);
  const stats = await json(await q('/v1/queues/jobs'));
  assert.equal(stats.body.queue.deadLetterQueue, 'jobs-dlq');

  // Redrive back: the DLQ returns it to its origin as a fresh ready message that remembers the trip.
  const back = await json(await q('/v1/queues/jobs-dlq/redrive', { method: 'POST', body: JSON.stringify({ all: true, back: true }) }));
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual({ redriven: back.body.redriven, skipped: back.body.skipped }, { redriven: 1, skipped: 0 });
  const returned = await json(await q(`/v1/queues/jobs/messages/${id}`));
  assert.equal(returned.status, 200, JSON.stringify(returned.body));
  assert.deepEqual([returned.body.message.queue, returned.body.message.state, returned.body.message.attempts, returned.body.message.meta.redrivenFrom], ['jobs', 'ready', 0, 'jobs-dlq']);
  assert.equal((await json(await q('/v1/queues/jobs-dlq/messages?state=ready'))).body.items.length, 0);

  // Nothing left to send back: an idempotent second call reports zero.
  const again = await json(await q('/v1/queues/jobs-dlq/redrive', { method: 'POST', body: JSON.stringify({ all: true, back: true }) }));
  assert.deepEqual({ redriven: again.body.redriven, skipped: again.body.skipped }, { redriven: 0, skipped: 0 });

  // A queue that serves as a dead-letter queue cannot be deleted while a queue points at it.
  const del = await json(await fetch(`${queue.baseUrl}/v1/queues/jobs-dlq`, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } }));
  assert.equal(del.status, 409, JSON.stringify(del.body));
});
