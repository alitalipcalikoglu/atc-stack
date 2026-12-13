import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * An XLSX export lands in atc-media: the stack lists the spreadsheet MIME type in media's
 * ALLOWED_TYPES (manifest `withDataTypes`) and the export worker uploads under that type.
 * Real processes. Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {string} */ let scratch;

before(() => { if (shouldRun) scratch = mkdtempSync(join(tmpdir(), 'export-xlsx-')); });
after(async () => { if (!shouldRun) return; await stopAll(services); rmSync(scratch, { recursive: true, force: true }); });

/** @param {string} id @param {Record<string, string>} env @param {number} port */
async function start(id, env, port) {
  const proc = new ServiceProcess({
    name: id, cwd: join(workspaceRoot, id), entry: 'src/index.js', port,
    env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: ':memory:', ...env },
  });
  await proc.start();
  services.push(proc);
  return proc;
}

test('an xlsx export is stored in media under the spreadsheet type', { skip }, async () => {
  mkdirSync(join(scratch, 'files'));
  const [mediaPort, exportPort] = [await freePort(), await freePort()];
  const mediaKey = randomSecret();
  const exportKey = randomSecret();
  const media = await start('atc-media', {
    MEDIA_API_KEYS: `harness:${mediaKey}`, SIGNING_SECRET: randomSecret(32), DATA_DIR: join(scratch, 'files'),
    PUBLIC_BASE_URL: `http://127.0.0.1:${mediaPort}`, CORS_ORIGINS: '', ALLOWED_TYPES: `text/csv,${XLSX},application/gzip`,
  }, mediaPort);
  const exporter = await start('atc-export', {
    EXPORT_API_KEYS: `harness:${exportKey}:admin`, MEDIA_URL: media.baseUrl, MEDIA_API_KEY: mediaKey,
    SOURCE_MEDIA_URL: media.baseUrl, SOURCE_MEDIA_API_KEY: mediaKey, SPOOL_DIR: join(scratch, 'spool'), POLL_MS: '100',
  }, exportPort);

  const e = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${exporter.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${exportKey}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });

  const created = await e('/v1/exports', { method: 'POST', body: JSON.stringify({ source: 'atc-media', format: 'xlsx' }) });
  const body = await created.json();
  assert.equal(created.status, 202, JSON.stringify(body));
  const id = body.export.id;

  const job = await waitUntil(async () => {
    const j = (await (await e(`/v1/exports/${id}`)).json()).export;
    if (j.status === 'failed') assert.fail(`export failed: ${JSON.stringify(j.error)}`);
    return j.status === 'succeeded' ? j : null;
  }, { timeoutMs: 20_000, message: 'the xlsx export to finish' });
  assert.match(String(job.file?.name), /\.xlsx$/, JSON.stringify(job.file));

  const list = await fetch(`${media.baseUrl}/v1/files?limit=50`, { headers: { authorization: `Bearer ${mediaKey}` } });
  const listBody = await list.json();
  assert.equal(list.status, 200, JSON.stringify(listBody));
  const stored = listBody.items.find((/** @type {{ name?: string, originalName?: string }} */ f) => (f.name ?? f.originalName) === job.file.name);
  assert.ok(stored, `media holds ${job.file.name}: ${JSON.stringify(listBody)}`);
  assert.equal(JSON.stringify(stored).includes(XLSX), true, `media stored the file as ${XLSX}: ${JSON.stringify(stored)}`);
});
