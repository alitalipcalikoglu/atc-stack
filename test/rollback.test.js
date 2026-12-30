import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { Upgrade } from '../src/upgrade.js';
import { UpgradeJournal } from '../src/upgrade-journal.js';
import { GitWorkspace } from './fixtures/git-workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-rollback-'));
after(() => rmSync(base, { recursive: true, force: true }));

const note = (/** @type {import('node:sqlite').DatabaseSync} */ db) => /** @type {any[]} */ (db.prepare('SELECT text FROM notes ORDER BY text').all()).map((r) => r.text);
const version = (/** @type {import('node:sqlite').DatabaseSync} */ db) => /** @type {any} */ (db.prepare('PRAGMA user_version').get()).user_version;

/** Release 1.0.0 with data, upgraded to 1.1.0, whose atc-geo migrated its database and wrote to it. @param {{ detached?: boolean, strictGateway?: boolean }} [o] */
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
  new UpgradeJournal(ws).remove();
  writeFileSync(join(dir, 'manifest.json'), manifest.replace(ws.commits['1.0.0']['atc-geo'], 'f'.repeat(40)));
  await assert.rejects(ws.rollback(dir), /atc-geo does not have commit ffffffffffff/);
  assert.ok(!existsSync(other) && !ws.calls.some((c) => c[1] === 'delete'));
  assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
});

test('a snapshot of an older stack, without commits, goes to the release tag', async () => {
  const { ws, dir } = await upgraded();
  new UpgradeJournal(ws).remove();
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

/** Every secret of a configuration, to prove that a message names none of them. @param {Record<string, string>} envs */
const secrets = (envs) => new Set(Object.values(envs).flatMap((t) => t.match(/[0-9a-f]{64}/g) ?? []));
const keyOf = (/** @type {string} */ env, /** @type {string} */ name, /** @type {string} */ holder) => (EnvFile.parse(env).get(name) ?? '').split(',').find((k) => k.startsWith(`${holder}:`));

test('keys changed since the upgrade stay as they are now, on both sides', async () => {
  const { ws, envs, dir, journal } = await upgraded();
  await ws.stack.rotateKey({ issuer: 'atc-media', holder: 'atc-gateway', all: false });
  await ws.stack.rotateKey({ issuer: 'atc-geo', holder: 'atc-mcp', all: false });
  const path = join(ws.root, 'atc-notify', '.env');
  const e = EnvFile.load(path);
  const list = (e.get('NOTIFY_API_KEYS') ?? '').split(',').filter((k) => !k.startsWith('atc-export:'));
  writeFileSync(path, e.set('NOTIFY_API_KEYS', [...list, `partner:${'p'.repeat(40)}:send`].join(',')).set('SMTP_URL', 'smtp://me:new-password@mail.example').toString());
  const now = ws.envs();

  assert.equal((await ws.rollback(dir)).code, 0);
  const after = ws.envs();
  assert.equal(keyOf(after['atc-media'], 'MEDIA_API_KEYS', 'atc-gateway'), keyOf(now['atc-media'], 'MEDIA_API_KEYS', 'atc-gateway'));
  assert.equal(EnvFile.parse(after['atc-gateway']).get('MEDIA_API_KEY'), EnvFile.parse(now['atc-gateway']).get('MEDIA_API_KEY'));
  assert.equal(keyOf(after['atc-notify'], 'NOTIFY_API_KEYS', 'atc-export'), undefined, 'a removed key stays removed');
  assert.ok(keyOf(after['atc-notify'], 'NOTIFY_API_KEYS', 'partner'));
  assert.match(after['atc-notify'], /new-password/);
  assert.match(after['atc-notify'], /TRUST_PROXY_HOPS=0/, 'what the upgrade changed is undone');
  assert.equal(after['atc-search'], envs['atc-search']);
  const mcp = readFileSync(join(ws.stackDir, 'mcp.env'), 'utf8') + readFileSync(join(ws.stackDir, '.mcp.json'), 'utf8');
  const [old, current] = [envs, now].map((c) => /** @type {string} */ (keyOf(c['atc-geo'], 'GEO_API_KEYS', 'atc-mcp')).split(':')[1]);
  assert.ok(!mcp.includes(old) && mcp.split(current).length === 3);
  const said = ws.lines.join('\n');
  for (const s of [...secrets(now), ...secrets(envs), 'new-password', 'p'.repeat(40)]) assert.ok(!said.includes(s), 'no secret in a message');
  assert.ok(!existsSync(journal.dir), 'the copies are gone');
});

test('--old-credentials brings the old ones back, and says so', async () => {
  const { ws, envs, dir } = await upgraded();
  await ws.stack.rotateKey({ issuer: 'atc-media', holder: 'atc-gateway', all: false });
  await ws.rollback(dir, { credentials: 'old' });
  assert.deepEqual(ws.envs(), envs);
  assert.ok(ws.lines.some((l) => /THE CREDENTIALS OF THAT TIME COME BACK/.test(l)));
});

test('a rollback choice of credentials survives an interruption, and no key is rotated meanwhile', async () => {
  const { ws, dir } = await upgraded();
  await ws.stack.rotateKey({ issuer: 'atc-media', holder: 'atc-gateway', all: false });
  const now = ws.envs();
  const real = ws.stack.down;
  let killed = true;
  const restore = ws.exec;
  // Killed while the stack checkout moves back: configuration and data are the old ones already.
  ws.exec = async (cwd, argv, o) => (killed && basename(cwd) === 'atc-stack' && argv[1] === 'checkout' ? { code: 1, out: 'killed' } : restore(cwd, argv, o));
  await assert.rejects(ws.rollback(dir, { credentials: 'keep' }), /killed/);
  await assert.rejects(ws.stack.rotateKey({ issuer: 'atc-media', holder: 'atc-gateway', all: false }), /a rollback is unfinished/);
  await assert.rejects(ws.rollback(dir, { credentials: 'old' }), /was started with --keep-credentials and continues that way/);
  killed = false;
  ws.stack.down = real;
  await ws.rollback(dir);
  assert.equal(keyOf(ws.envs()['atc-media'], 'MEDIA_API_KEYS', 'atc-gateway'), keyOf(now['atc-media'], 'MEDIA_API_KEYS', 'atc-gateway'));
});

test('a key the older code does not accept stops the rollback before the data, and everything is put back', async () => {
  const { ws, dir } = await upgraded();
  const path = join(ws.root, 'atc-media', '.env');
  const e = EnvFile.load(path);
  const secret = 'f'.repeat(40);
  writeFileSync(path, e.set('MEDIA_API_KEYS', `${e.get('MEDIA_API_KEYS')},app:${secret}:readwrite:newflag`).toString());
  const now = ws.envs();
  mkdirSync(join(ws.root, 'atc-media', 'src'), { recursive: true });
  writeFileSync(join(ws.root, 'atc-media', 'src', 'config.js'), "export class Config { static fromEnv(env = process.env) { const bad = env.MEDIA_API_KEYS.split(',').find((k) => k.includes('newflag')); if (bad) throw new TypeError(`unknown flag in ${bad}`); } }\n");
  const real = ws.exec;
  ws.exec = async (cwd, argv, o) => {
    if (argv[0] !== 'node') return real(cwd, argv, o);
    const r = spawnSync(process.execPath, argv.slice(1), { cwd, encoding: 'utf8' });
    return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` };
  };
  ws.stack.up = async () => ({ rows: [], failed: [], ok: true });
  await assert.rejects(ws.rollback(dir, { credentials: 'keep' }), (err) => {
    const { message } = /** @type {Error} */ (err);
    assert.ok(!message.includes(secret) && !ws.lines.join('\n').includes(secret));
    return /no data was changed: the older atc-media does not accept the configuration.*TypeError: unknown flag.*--old-credentials/s.test(message);
  });
  assert.deepEqual([ws.envs(), ws.heads(), ws.geo(note)], [now, ws.commits['1.1.0'], ['new', 'old']]);
});

test('the kept configuration is private, ignored by git, and removed when it is not needed', async () => {
  const { ws, dir, journal } = await upgraded();
  const files = readdirSync(journal.dir, { recursive: true, withFileTypes: true });
  assert.ok(files.length > 20);
  for (const f of files) assert.equal(statSync(join(f.parentPath, f.name)).mode & 0o777, f.isDirectory() ? 0o700 : 0o600, f.name);
  assert.equal(statSync(journal.dir).mode & 0o777, 0o700);
  execFileSync('git', ['init', '-q'], { cwd: ws.root });
  assert.equal(execFileSync('git', ['status', '--porcelain', '--', '.atc-upgrade'], { cwd: ws.root, encoding: 'utf8' }), '');
  rmSync(join(ws.root, '.git'), { recursive: true });

  await ws.stack.backup({ keep: 5 });
  assert.ok(journal.read(), 'its snapshot is still there');
  await ws.stack.backup({ keep: 1 });
  assert.ok(!existsSync(dir) && !existsSync(journal.dir), 'pruned with its snapshot');

  const other = await upgraded();
  assert.equal(new Upgrade({ root: other.ws.root, stackDir: other.ws.stackDir, stack: other.ws.stack }).accept(), true);
  assert.ok(!existsSync(other.journal.dir) && existsSync(other.dir));
});

/** Give an existing key other rights. @param {GitWorkspace} ws @param {string} id @param {string} name @param {string} holder @param {string} rights */
function rights(ws, id, name, holder, rights) {
  const path = join(ws.root, id, '.env');
  const e = EnvFile.load(path);
  writeFileSync(path, e.set(name, (e.get(name) ?? '').split(',').map((k) => (k.startsWith(`${holder}:`) ? `${k.split(':').slice(0, 2).join(':')}:${rights}` : k)).join(',')).toString());
}

test('rights narrowed since the upgrade stay narrow, on the issuing side and for the MCP server', async () => {
  const { ws, dir } = await upgraded();
  // The MCP server had write access before the upgrade.
  const kept = join(ws.root, '.atc-upgrade', 'config', 'atc-stack', 'mcp.env');
  writeFileSync(kept, readFileSync(kept, 'utf8').replace('READ_ONLY=true', 'READ_ONLY=false'));
  rights(ws, 'atc-search', 'SEARCH_API_KEYS', 'atc-console', 'read:products');
  assert.equal((await ws.rollback(dir, {})).code, 0);
  assert.match(keyOf(ws.envs()['atc-search'], 'SEARCH_API_KEYS', 'atc-console') ?? '', /:read:products$/);
  assert.match(readFileSync(join(ws.stackDir, 'mcp.env'), 'utf8'), /^STACK_MCP_READ_ONLY=true$/m);
});

test('an older release that would drop a limit, or whose start widens a key, is not trusted', async () => {
  const { ws, dir } = await upgraded();
  rights(ws, 'atc-search', 'SEARCH_API_KEYS', 'atc-console', 'read:products');
  const now = ws.envs();
  mkdirSync(join(ws.root, 'atc-search', 'src'), { recursive: true });
  const config = join(ws.root, 'atc-search', 'src', 'config.js');
  // Reads the role and says nothing about the list behind it.
  writeFileSync(config, "export class Config { static fromEnv(env = process.env) { return { apiKeys: env.SEARCH_API_KEYS.split(',').map((k) => k.split(':')).map(([id, secret, role]) => ({ id, secret, role: role || 'readwrite' })) }; } }\n");
  const real = ws.exec;
  ws.exec = async (cwd, argv, o) => {
    if (argv[0] !== 'node') return real(cwd, argv, o);
    const r = spawnSync(process.execPath, argv.slice(1), { cwd, encoding: 'utf8' });
    return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` };
  };
  ws.stack.up = async () => ({ rows: [], failed: [], ok: true });
  await assert.rejects(ws.rollback(dir, { credentials: 'keep' }), /no data was changed: the older atc-search does not know the rights of key "atc-console" and would give it others/);
  assert.deepEqual(ws.envs(), now);

  rmSync(config);
  ws.reexec = () => rights(ws, 'atc-search', 'SEARCH_API_KEYS', 'atc-console', 'admin');
  assert.equal((await ws.rollback(dir, { credentials: 'keep' })).code, 1);
  assert.ok(ws.lines.some((l) => /WARNING: while starting.*atc-search: key "atc-console"/.test(l)));
});

/** @param {GitWorkspace} ws @param {string} id @param {Record<string, string>} values */
function edit(ws, id, values) {
  const path = join(ws.root, id, '.env');
  const e = EnvFile.load(path);
  for (const [k, v] of Object.entries(values)) e.set(k, v);
  writeFileSync(path, e.toString());
}

test('what cannot be decided stops the rollback with its name, before anything changes', async () => {
  const { ws, envs, dir, journal } = await upgraded();
  edit(ws, 'atc-auth', { MFA_SECRETS_KEY: 'c'.repeat(64) });
  edit(ws, 'atc-geo', { LIMIT_OF_TOMORROW: '5' });
  const [now, heads] = [ws.envs(), ws.heads()];
  ws.calls.length = 0;
  await ws.rollback(dir, { dryRun: true });
  assert.ok(ws.lines.some((l) => /the rollback will be refused: .*LIMIT_OF_TOMORROW/.test(l)));
  await assert.rejects(ws.rollback(dir), (err) => {
    const { message } = /** @type {Error} */ (err);
    assert.match(message, /nothing was changed: atc-geo: LIMIT_OF_TOMORROW was set since.*atc-auth: MFA_SECRETS_KEY.*--keep-credentials.*--old-credentials/s);
    return !message.includes('c'.repeat(64));
  });
  await assert.rejects(ws.rollback(dir, { credentials: 'keep' }), /LIMIT_OF_TOMORROW/, 'that choice is about keys only');
  assert.deepEqual([ws.envs(), ws.heads(), journal.read()?.kind], [now, heads, 'upgrade']);
  assert.ok(!ws.calls.some((c) => c[1] === 'delete'), 'no service was stopped');

  const path = join(ws.root, 'atc-geo', '.env');
  writeFileSync(path, EnvFile.load(path).delete('LIMIT_OF_TOMORROW').toString());
  assert.equal((await ws.rollback(dir, { credentials: 'keep' })).code, 0);
  assert.equal(EnvFile.parse(ws.envs()['atc-auth']).get('MFA_SECRETS_KEY'), EnvFile.parse(envs['atc-auth']).get('MFA_SECRETS_KEY'));
  assert.match(readFileSync(join(journal.dir, 'replaced', 'atc-auth', '.env'), 'utf8'), /c{64}/, 'what was written since can still be read');
});

test('limits lowered since the upgrade stay, also when the upgrade was run again in between', async () => {
  const ws = await GitWorkspace.create(base);
  const path = join(ws.root, 'atc-notify', '.env');
  writeFileSync(path, EnvFile.load(path).delete('TRUSTED_PROXIES').set('TRUST_PROXY_HOPS', '0').toString());
  const { up } = ws.stack;
  ws.stack.up = async () => { throw new Error('killed'); };
  await assert.rejects(ws.upgrade(), /killed/);
  edit(ws, 'atc-notify', { DAILY_SEND_LIMIT: '7' });
  ws.stack.up = up;
  // What a process killed while it wrote the file leaves behind.
  const left = join(ws.root, 'atc-notify', '.env.atc-tmp-0123456789ab');
  writeFileSync(left, 'A_KEY=1');
  assert.equal(await ws.upgrade(), 0);
  assert.ok(!existsSync(left));
  edit(ws, 'atc-notify', { KEY_DAILY_LIMIT: 'atc-auth=3' });
  edit(ws, 'atc-media', { KEY_QUOTA_BYTES: 'atc-gateway:2048' });
  const [snapshot] = readdirSync(join(ws.root, 'backups'));
  assert.equal((await ws.rollback(join(ws.root, 'backups', snapshot))).code, 0);
  const [notify, media] = ['atc-notify', 'atc-media'].map((id) => EnvFile.parse(ws.envs()[id]));
  assert.deepEqual([notify.get('DAILY_SEND_LIMIT'), notify.get('KEY_DAILY_LIMIT'), media.get('KEY_QUOTA_BYTES')], ['7', 'atc-auth=3', 'atc-gateway:2048']);
  assert.deepEqual([notify.get('TRUST_PROXY_HOPS'), notify.get('TRUSTED_PROXIES')], ['0', undefined]);
});

/**
 * Run with the process dead after its n-th change of a file: from then on nothing is written and no
 * command runs, clean-up included. @param {GitWorkspace} ws @param {number} at @param {() => Promise<unknown>} run
 * @returns {Promise<string[]>} the files changed
 */
async function killedAfter(ws, at, run) {
  const names = /** @type {const} */ (['renameSync', 'writeFileSync', 'rmSync', 'cpSync', 'mkdirSync']);
  const real = Object.fromEntries(names.map((n) => [n, fs[n]]));
  const { exec } = ws;
  const roots = [ws.root, fs.realpathSync(ws.root)];
  /** @type {string[]} */ const changed = [];
  const dead = () => changed.length >= at;
  for (const n of names) {
    /** @type {any} */ (fs)[n] = (/** @type {any[]} */ ...args) => {
      if (dead()) throw new Error('killed');
      const target = String(n === 'renameSync' || n === 'cpSync' ? args[1] : args[0]);
      const there = n !== 'rmSync' || existsSync(target);
      const r = /** @type {any} */ (real[n])(...args);
      const root = roots.find((x) => target.startsWith(`${x}/`));
      if (there && n !== 'mkdirSync' && root) changed.push(target.slice(root.length + 1));
      return r;
    };
  }
  ws.exec = ws.stack.exec = async (cwd, argv, o) => { if (dead()) throw new Error('killed'); return exec(cwd, argv, o); };
  syncBuiltinESMExports();
  try {
    await run().catch((err) => { if (!dead()) throw err; });
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
    ws.exec = ws.stack.exec = exec;
  }
  return changed;
}

test('killed after any change of the configuration, a rollback ends with the one it decided on', async () => {
  const { ws, dir, journal } = await upgraded();
  await ws.stack.rotateKey({ issuer: 'atc-media', holder: 'atc-gateway', all: false });
  edit(ws, 'atc-notify', { DAILY_SEND_LIMIT: '7' });
  const copy = `${ws.root}-copy`;
  const again = (/** @type {string} */ from, /** @type {string} */ to) => { rmSync(to, { recursive: true, force: true }); execFileSync('cp', ['-a', from, to]); };
  again(ws.root, copy);
  /** @returns {Record<string, string>} */
  const files = () => ({ ...ws.envs(), routes: existsSync(join(ws.root, 'atc-gateway', 'routes.json')) ? routes(ws) : 'moved aside by the restore' });
  const before = files();
  for (const [first, other] of /** @type {['old'|'keep'|undefined, 'old'|'keep'][]} */ ([['old', 'keep'], ['keep', 'old'], [undefined, 'old']])) {
    again(copy, ws.root);
    const changes = await killedAfter(ws, Infinity, () => ws.rollback(dir, { credentials: first }));
    const wanted = files();
    assert.equal(wanted['atc-media'] === before['atc-media'], first !== 'old');
    assert.notDeepEqual(wanted, before);

    const inUse = changes.flatMap((c, i) => (/^atc-[a-z-]+\/(\.env|routes\.json|services\.json)$/.test(c) ? [i] : []));
    const target = changes.indexOf('.atc-upgrade/target');
    const recorded = changes.indexOf('.atc-upgrade/state.json', target);
    assert.ok(target >= 0 && recorded > target && inUse.length && inUse[0] > recorded, changes.join(' '));
    // Every change of a file in use, what comes right before and after them, and the ones that decide.
    for (const at of new Set([1, target, target + 1, recorded, recorded + 1, inUse[0], ...inUse.map((i) => i + 1), inUse[inUse.length - 1] + 2, inUse[inUse.length - 1] + 3])) {
      again(copy, ws.root);
      const where = `${first ?? 'no choice'}, after ${changes[at - 1]} (${at})`;
      await killedAfter(ws, at, () => ws.rollback(dir, { credentials: first }));
      const started = journal.read()?.kind === 'rollback';
      assert.equal(started, at > recorded, where);
      const now = files();
      if (started) {
        await assert.rejects(ws.rollback(dir, { credentials: other }), /continues that way/, where);
        assert.deepEqual(files(), now, where);
      } else assert.deepEqual(now, before, `${where}: nothing was decided, nothing was changed`);
      assert.equal((await ws.rollback(dir, started ? {} : { credentials: first })).code, 0, where);
      assert.deepEqual(files(), wanted, where);
    }
  }
  rmSync(copy, { recursive: true, force: true });
});

test('a change made while a rollback is interrupted is not overwritten', async () => {
  const { ws, dir } = await upgraded();
  const { down } = ws.stack;
  ws.stack.down = () => new Promise(() => {});
  void ws.rollback(dir);
  await new Promise((done) => { const wait = () => (ws.lines.includes('stopping every service') ? done(undefined) : setTimeout(wait, 20)); wait(); });
  ws.stack.down = down;
  edit(ws, 'atc-notify', { DAILY_SEND_LIMIT: '3' });
  await assert.rejects(ws.rollback(dir), /atc-notify\/\.env changed after the rollback was interrupted/);
  assert.equal(EnvFile.parse(ws.envs()['atc-notify']).get('DAILY_SEND_LIMIT'), '3');
});

/** The routes, read and written. @param {GitWorkspace} ws @param {(routes: any[]) => any[]} [change] */
function routes(ws, change) {
  const path = join(ws.root, 'atc-gateway', 'routes.json');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  if (change) writeFileSync(path, JSON.stringify({ ...doc, routes: change(doc.routes) }));
  return readFileSync(path, 'utf8');
}

test('routes and services stay as they are now, and the snapshot does not bring the older ones back', async () => {
  const { ws, dir } = await upgraded();
  const old = routes(ws);
  const now = routes(ws, (list) => list.filter((r) => r.id !== 'auth-signup'));
  const list = join(ws.root, 'atc-console', 'services.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace('http://127.0.0.1:3001', 'https://notify.example'));
  const services = readFileSync(list, 'utf8');
  assert.equal((await ws.rollback(dir)).code, 0);
  assert.deepEqual([routes(ws), readFileSync(list, 'utf8')], [now, services]);
  assert.ok(ws.lines.some((l) => /atc-console\/services\.json, atc-gateway\/routes\.json: stays as it is now/.test(l)));

  const other = await upgraded();
  routes(other.ws, (l) => l.filter((r) => r.id !== 'auth-signup'));
  await other.ws.rollback(other.dir, { credentials: 'old' });
  assert.equal(JSON.parse(routes(other.ws)).routes.length, JSON.parse(old).routes.length);
});

test('routes the older gateway cannot read stop the rollback before anything changes, with the field', async () => {
  const { ws, dir, journal } = await upgraded({ strictGateway: true });
  const real = ws.exec;
  ws.exec = ws.stack.exec = async (cwd, argv, o) => {
    if (argv[0] !== 'node' && argv[0] !== 'tar') return real(cwd, argv, o);
    const r = spawnSync(argv[0] === 'node' ? process.execPath : argv[0], argv.slice(1), { cwd, encoding: 'utf8' });
    return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` };
  };
  const [now, heads, table] = [ws.envs(), ws.heads(), routes(ws)];
  ws.calls.length = 0;
  await assert.rejects(ws.rollback(dir), /nothing was changed: the older atc-gateway cannot read atc-gateway\/routes\.json as it is now \(TypeError: routes\[\d+\]: unknown field "exact"\)/);
  assert.deepEqual([ws.envs(), ws.heads(), routes(ws), journal.read()?.kind], [now, heads, table, 'upgrade']);
  assert.ok(!ws.calls.some((c) => c[0] === 'pm2' && c[1] === 'delete'));
  assert.ok(!existsSync(join(journal.dir, 'code')) && !existsSync(join(journal.dir, 'target')));
  routes(ws, (list) => list.filter((r) => !r.exact));
  assert.equal((await ws.rollback(dir)).code, 0);
  assert.ok(!JSON.parse(routes(ws)).routes.some((/** @type {any} */ r) => r.id === 'auth-signup'));
});
