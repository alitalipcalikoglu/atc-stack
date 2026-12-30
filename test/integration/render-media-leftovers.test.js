import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * A render job whose upload atc-media stored, but whose answer never came back: the job runs again and
 * stores a second file, and the first one is a leftover only its tag points to. The real atc-render
 * removes it through the real atc-media, keeps the file of the job, and with the key `setup` issues it
 * (`readwrite`) it can neither see nor delete a file of somebody else, not even one with the same tag.
 *
 * The clean-up is due five minutes after the upload, a fixed time. The test stops atc-render and moves
 * that moment into the past in its database instead of waiting; everything else is the services' own.
 * Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {string} */ let scratch;
/** @type {import('node:http').Server|null} */ let proxy = null;

before(() => { if (shouldRun) scratch = mkdtempSync(join(tmpdir(), 'render-leftovers-')); });
after(async () => {
  if (!shouldRun) return;
  await stopAll(services);
  proxy?.closeAllConnections();
  proxy?.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** @param {string} id @param {Record<string, string>} env @param {number} port */
async function start(id, env, port) {
  const proc = new ServiceProcess({ name: id, cwd: join(workspaceRoot, id), entry: 'src/index.js', port, env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', ...env } });
  services.push(proc);
  await proc.start();
  return proc;
}

test('a file left in atc-media by a doubtful upload is removed; the job\'s file and those of others stay', { skip }, async () => {
  const [mediaPort, linkPort, renderPort] = [await freePort(), await freePort(), await freePort()];
  const [renderMediaKey, shopKey, adminKey, renderKey] = [randomSecret(), randomSecret(), randomSecret(), randomSecret()];
  const media = await start('atc-media', {
    DB_PATH: join(scratch, 'media.db'), DATA_DIR: join(scratch, 'files'), PUBLIC_BASE_URL: `http://127.0.0.1:${mediaPort}`, SIGNING_SECRET: randomSecret(),
    MEDIA_API_KEYS: `atc-render:${renderMediaKey}:readwrite,shop:${shopKey}:readwrite,harness:${adminKey}:admin`,
  }, mediaPort);

  // The network between the two services: it loses the answer to the first upload.
  let lost = 0;
  proxy = createServer((req, res) => {
    const up = httpRequest({ host: '127.0.0.1', port: mediaPort, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      if (req.method === 'PUT' && lost === 0) {
        lost += 1;
        answer.resume().on('end', () => res.destroy());
        return;
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  await new Promise((done) => proxy?.listen(linkPort, '127.0.0.1', () => done(undefined)));

  const renderEnv = { DB_PATH: join(scratch, 'render.db'), RENDER_API_KEYS: `harness:${renderKey}:readwrite`, MEDIA_URL: `http://127.0.0.1:${linkPort}`, MEDIA_API_KEY: renderMediaKey };
  let render = await start('atc-render', renderEnv, renderPort);
  const call = (/** @type {string} */ base, /** @type {string} */ key, /** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  const files = async (/** @type {string} */ query) => /** @type {{ id: string, tags: string[] }[]} */ ((await (await call(media.baseUrl, adminKey, `/v1/files?${query}`)).json()).items);

  const template = await call(render.baseUrl, renderKey, '/v1/templates', { method: 'POST', body: JSON.stringify({ name: 'note', layout: { blocks: [{ type: 'text', text: 'Hello {{name}}' }] } }) });
  assert.equal(template.status, 201, await template.text());
  const queued = await call(render.baseUrl, renderKey, '/v1/renders', { method: 'POST', body: JSON.stringify({ template: 'note', data: { name: 'Ada' }, store: true }) });
  assert.equal(queued.status, 202);
  const { job: { id } } = await queued.json();
  const job = await waitUntil(async () => {
    const { job: j } = await (await call(render.baseUrl, renderKey, `/v1/renders/${id}`)).json();
    return j.status === 'succeeded' ? j : null;
  }, { timeoutMs: 30_000, message: 'the job to succeed on its second try' });
  assert.equal(lost, 1);
  const stored = await files(`tag=${id}`);
  assert.equal(stored.length, 2, 'the first upload was stored although its answer was lost');

  // Somebody else's file, with the very tag the clean-up looks for.
  const foreign = await call(media.baseUrl, shopKey, `/v1/files?visibility=private&name=shop.pdf&tags=${id}`, { method: 'PUT', body: '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', headers: { 'content-type': 'application/pdf' } });
  assert.equal(foreign.status, 201);
  const theirs = (await foreign.json()).file.id;
  const seen = (await (await call(media.baseUrl, renderMediaKey, '/v1/files?limit=100')).json()).items.map((/** @type {{ id: string }} */ f) => f.id);
  assert.deepEqual(seen.sort(), stored.map((f) => f.id).sort(), 'its key lists its own files only');
  assert.equal((await call(media.baseUrl, renderMediaKey, `/v1/files/${theirs}`)).status, 404);
  assert.equal((await call(media.baseUrl, renderMediaKey, `/v1/files/${theirs}`, { method: 'DELETE' })).status, 404);

  await render.stop();
  const db = new DatabaseSync(renderEnv.DB_PATH);
  const due = db.prepare('UPDATE jobs SET sweep_at = 1 WHERE id = ? AND sweep_at IS NOT NULL').run(id);
  db.close();
  assert.equal(Number(due.changes), 1, 'the job remembers that something may have been left behind');
  render = await start('atc-render', renderEnv, renderPort);

  const left = await waitUntil(async () => {
    const now = await files(`tag=${id}`);
    return now.length === 2 ? now : null;
  }, { timeoutMs: 15_000, message: 'the leftover to be removed' });
  assert.deepEqual((left ?? []).map((f) => f.id).sort(), [job.result.fileId, theirs].sort());
  assert.match(await (await call(render.baseUrl, renderKey, '/metrics')).text(), /^render_job_events_total\{event="swept"\} 1$/m);
});
