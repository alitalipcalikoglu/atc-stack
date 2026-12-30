import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { UpgradeJournal } from '../src/upgrade-journal.js';
import { GitWorkspace } from './fixtures/git-workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-rollback-'));
after(() => rmSync(base, { recursive: true, force: true }));

const note = (/** @type {import('node:sqlite').DatabaseSync} */ db) => /** @type {any[]} */ (db.prepare('SELECT text FROM notes ORDER BY text').all()).map((r) => r.text);
const version = (/** @type {import('node:sqlite').DatabaseSync} */ db) => /** @type {any} */ (db.prepare('PRAGMA user_version').get()).user_version;

/** Release 1.0.0 with data, upgraded to 1.1.0, whose atc-geo migrated its database and wrote to it. @param {{ detached?: boolean }} [o] */
async function upgraded(o) {
  const ws = await GitWorkspace.create(base, o);
  const path = join(ws.root, 'atc-notify', '.env');
  const e = EnvFile.load(path);
  // As 1.46 wrote it; setup of the new release changes both.
  writeFileSync(path, e.delete('TRUSTED_PROXIES').set('TRUST_PROXY_HOPS', '0').toString());
  ws.geo((db) => db.exec("CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('old'); PRAGMA user_version = 1"));
  const envs = ws.envs();
  assert.equal(await ws.upgrade(), 0);
  ws.geo((db) => db.exec("INSERT INTO notes VALUES ('new'); PRAGMA user_version = 2"));
  const [snapshot] = readdirSync(join(ws.root, 'backups'));
  ws.reexecs.length = 0;
  ws.lines.length = 0;
  return { ws, envs, dir: join(ws.root, 'backups', snapshot), journal: new UpgradeJournal(ws) };
}

for (const detached of [false, true]) {
  test(`rollback after an upgrade: old code, configuration and data, started by the old stack (${detached ? 'detached' : 'main'})`, async () => {
    const { ws, envs, dir } = await upgraded({ detached });
    assert.notDeepEqual(ws.envs(), envs);
    assert.equal((await ws.rollback(dir)).code, 0);
    assert.deepEqual(ws.heads(), ws.commits['1.0.0']);
    assert.deepEqual(ws.envs(), envs);
    assert.deepEqual(ws.geo((db) => [version(db), note(db)]), [1, ['old']], 'not migrated again');
    assert.deepEqual(ws.reexecs, [['up', '--root', ws.root]]);
    assert.ok(ws.calls.some((c) => c.join(' ') === 'npm run build'), 'the console is built from the old source');
    // The way forward stays open.
    assert.equal(await ws.upgrade(), 0);
    assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
  });
}

test('rollback --dry-run changes nothing', async () => {
  const { ws, dir, journal } = await upgraded();
  const [heads, envs, state] = [ws.heads(), ws.envs(), journal.read()];
  ws.calls.length = 0;
  await ws.rollback(dir, { dryRun: true });
  assert.deepEqual([ws.heads(), ws.envs(), journal.read()], [heads, envs, state]);
  assert.ok(!ws.calls.some((c) => c[1] === 'delete'));
});

test('rollback refuses a dirty repository, a damaged snapshot and an unknown commit before stopping anything', async () => {
  const { ws, dir } = await upgraded();
  ws.calls.length = 0;
  writeFileSync(join(ws.dir('atc-media'), 'CHANGES'), 'mine');
  await assert.rejects(ws.rollback(dir), /nothing was changed: atc-media has uncommitted changes/);
  ws.git('atc-media', 'checkout', '-q', 'CHANGES');
  const manifest = readFileSync(join(dir, 'manifest.json'), 'utf8');
  const other = join(ws.root, 'backups', 'other');
  writeFileSync(join(dir, 'manifest.json'), manifest.replace(/"sha256": "../, '"sha256": "zz'));
  await assert.rejects(ws.rollback(dir), /checksum mismatch/);
  writeFileSync(join(dir, 'manifest.json'), manifest);
  // Without the journal of that upgrade the snapshot itself says where the code was.
  new UpgradeJournal(ws).clear();
  writeFileSync(join(dir, 'manifest.json'), manifest.replace(ws.commits['1.0.0']['atc-geo'], 'f'.repeat(40)));
  await assert.rejects(ws.rollback(dir), /atc-geo does not have commit ffffffffffff/);
  assert.ok(!existsSync(other) && !ws.calls.some((c) => c[1] === 'delete'));
  assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
});

test('a snapshot of an older stack, without commits, goes to the release tag', async () => {
  const { ws, dir } = await upgraded();
  new UpgradeJournal(ws).clear();
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  delete manifest.code;
  for (const e of manifest.entries) e.packageVersion = '1.0.0';
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  await ws.rollback(dir);
  assert.deepEqual(ws.heads(), ws.commits['1.0.0']);
});

test('data the old code cannot open: everything is put back, and the upgrade can still be rolled back', async () => {
  const { ws, dir, journal } = await upgraded();
  const [heads, envs, state] = [ws.heads(), ws.envs(), journal.read()];
  const manifest = readFileSync(join(dir, 'manifest.json'), 'utf8');
  // Taken while the database was at the new schema already.
  const wrong = (await ws.stack.backup({ dir: join(ws.root, 'backups', 'wrong') })).dir;
  const doc = JSON.parse(readFileSync(join(wrong, 'manifest.json'), 'utf8'));
  doc.code = JSON.parse(manifest).code;
  writeFileSync(join(wrong, 'manifest.json'), JSON.stringify(doc));
  /** @type {any[]} */ const ups = [];
  ws.stack.up = async (o) => { ups.push(o); return { rows: [], failed: [], ok: true }; };
  await assert.rejects(ws.rollback(wrong), /no data was changed: schema 2 is newer than this build supports \(1\).*newer release is in place again/s);
  assert.deepEqual([ws.heads(), ws.envs(), journal.read()], [heads, envs, state]);
  assert.equal(ws.git('atc-geo', 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.deepEqual(ws.geo(note), ['new', 'old']);
  assert.equal(ups.length, 1);
  assert.equal(ws.reexecs.length, 0);
});

test('an interrupted rollback leaves everything stopped and continues; upgrade waits for it', async () => {
  const { ws, envs, dir } = await upgraded();
  ws.stack.splitRunning = async () => true;
  const real = ws.exec;
  let offline = true;
  // Dependencies cannot be installed: neither the way back nor the way back from it works.
  ws.exec = async (cwd, argv, o) => (offline && argv[1] === 'ci' && basename(cwd) === 'atc-media' ? { code: 1, out: 'offline' } : real(cwd, argv, o));
  /** @type {any[]} */ const ups = [];
  ws.stack.up = async (o) => { ups.push(o); return { rows: [], failed: [], ok: true }; };
  await assert.rejects(ws.rollback(dir), /offline.*Every service is stopped.*run the same command again/s);
  assert.deepEqual(ups, []);
  await assert.rejects(ws.upgrade(), /a rollback is unfinished/);
  await assert.rejects(ws.rollback((await ws.stack.backup({ dir: join(ws.root, 'backups', 'b') })).dir), /is unfinished; finish that one first/);
  offline = false;
  ws.stack.splitRunning = async () => false;
  await ws.rollback(dir);
  assert.deepEqual(ws.heads(), ws.commits['1.0.0']);
  assert.deepEqual(ws.envs(), envs);
  assert.deepEqual(ws.geo((db) => [version(db), note(db)]), [1, ['old']]);
  assert.deepEqual(ws.reexecs, [['up', '--root', ws.root, '--split-workers']]);
});

test('a database created by the newer release is moved aside, so the old code starts', async () => {
  const ws = await GitWorkspace.create(base);
  await ws.upgrade();
  ws.geo((db) => db.exec('CREATE TABLE notes (text TEXT); PRAGMA user_version = 2'));
  const [snapshot] = readdirSync(join(ws.root, 'backups'));
  await ws.rollback(join(ws.root, 'backups', snapshot));
  const data = readdirSync(join(ws.root, 'atc-geo', 'data'));
  assert.ok(!data.includes('geo.db') && data.some((f) => f.startsWith('geo.db.before-restore-')), String(data));
  assert.ok(ws.lines.some((l) => /atc-geo: .*schema 2, this release knows 1/.test(l)));
});

test('a port that stays open stops the rollback with everything as it was', async () => {
  const { ws, dir } = await upgraded();
  const heads = ws.heads();
  ws.stack.busyPorts = async () => [{ id: 'atc-geo', host: '127.0.0.1', port: 3012 }];
  ws.stack.up = async () => ({ rows: [], failed: [], ok: false });
  await assert.rejects(ws.rollback(dir), /atc-geo still listens on 127\.0\.0\.1:3012.*not every service is ready/s);
  assert.deepEqual(ws.heads(), heads);
});
