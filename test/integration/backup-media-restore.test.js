import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll, waitUntil } from './harness.js';

/**
 * atc-backup restores a backup from its atc-media copy when the local file is lost. Real processes,
 * real SQLite source database. Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {string} */ let scratch;

before(() => { if (shouldRun) scratch = mkdtempSync(join(tmpdir(), 'backup-media-restore-')); });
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

test('a backup whose local file is lost is restored from its media copy into a scratch destination', { skip }, async () => {
  const source = join(scratch, 'source.db');
  const db = new DatabaseSync(source);
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES ('one'), ('two')");
  db.close();
  mkdirSync(join(scratch, 'files'));
  const [mediaPort, backupPort] = [await freePort(), await freePort()];
  const mediaKey = randomSecret();
  const backupKey = randomSecret();
  const media = await start('atc-media', {
    MEDIA_API_KEYS: `harness:${mediaKey}`, SIGNING_SECRET: randomSecret(32), DATA_DIR: join(scratch, 'files'),
    PUBLIC_BASE_URL: `http://127.0.0.1:${mediaPort}`, CORS_ORIGINS: '', ALLOWED_TYPES: 'application/vnd.sqlite3,application/gzip,application/vnd.atc-backup',
  }, mediaPort);
  const backupDir = join(scratch, 'backups');
  const restoreDir = join(scratch, 'restores');
  const backup = await start('atc-backup', {
    BACKUP_API_KEYS: `harness:${backupKey}:admin`, BACKUP_SOURCES: `src=${source}`, BACKUP_DIR: backupDir, RESTORE_DIR: restoreDir,
    BACKUP_INTERVAL_MIN: '0', MEDIA_URL: media.baseUrl, MEDIA_API_KEY: mediaKey, ALLOW_INSECURE_URLS: 'true',
  }, backupPort);

  const b = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) => fetch(`${backup.baseUrl}${path}`, { ...init, headers: { authorization: `Bearer ${backupKey}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });

  const created = await b('/v1/sources/src/backups', { method: 'POST', body: '{}' });
  const made = await created.json();
  assert.equal(created.status, 201, JSON.stringify(made));
  const id = made.backup.id;
  await waitUntil(async () => (await (await b(`/v1/backups/${id}`)).json()).backup.copy?.status === 'stored', { timeoutMs: 15_000, message: 'the media copy of the backup stored' });

  // The local file is lost: remove everything under BACKUP_DIR.
  for (const entry of readdirSync(backupDir)) rmSync(join(backupDir, entry), { recursive: true, force: true });

  const local = await b(`/v1/backups/${id}/restore`, { method: 'POST', body: JSON.stringify({ target: 'from-local.db' }) });
  assert.notEqual(local.status, 200, 'the local restore cannot work without the local file');
  assert.equal(existsSync(join(restoreDir, 'from-local.db')), false);

  const restored = await b(`/v1/backups/${id}/restore`, { method: 'POST', body: JSON.stringify({ target: 'from-media.db', from: 'media' }) });
  const result = await restored.text();
  assert.equal(restored.status, 200, result);
  const copy = new DatabaseSync(join(restoreDir, 'from-media.db'), { readOnly: true });
  try {
    assert.deepEqual(copy.prepare('SELECT v FROM t ORDER BY id').all().map((r) => r.v), ['one', 'two']);
  } finally { copy.close(); }
});
