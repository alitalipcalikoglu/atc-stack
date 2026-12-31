import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Doctor } from '../src/doctor.js';
import { EnvFile } from '../src/env-file.js';
import { InstallMode } from '../src/install-mode.js';
import { SERVICES } from '../src/manifest.js';
import { REPOSITORIES } from '../src/repository-catalog.js';
import { SetupContext } from '../src/setup-context.js';
import { UpgradeJournal } from '../src/upgrade-journal.js';

const base = mkdtempSync(join(tmpdir(), 'atc-stack-doctor-'));
after(() => rmSync(base, { recursive: true, force: true }));
const STACK_SRC = join(import.meta.dirname, '..');

/**
 * A complete, consistent workspace: every repository with package.json and node_modules, every
 * service with a .env whose keys agree between issuer and holder; tests then break one thing at a time.
 * @param {string} name @param {(root: string, stackDir: string) => void} [mutate]
 */
async function workspace(name, mutate) {
  const root = join(base, name);
  const stackDir = join(root, 'atc-stack');
  mkdirSync(join(stackDir, 'installation-manifests'), { recursive: true });
  writeFileSync(join(stackDir, 'package.json'), JSON.stringify({ version: '1.0.0', engines: { node: '>=22.13' } }));
  writeFileSync(join(stackDir, 'installation-manifests', 'supported.json'), JSON.stringify({ schemaVersion: 1, release: '1.0.0' }));
  for (const { id } of REPOSITORIES) {
    mkdirSync(join(root, id, 'node_modules'), { recursive: true });
    writeFileSync(join(root, id, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  }
  for (const [id, file] of [['atc-auth', 'jwt-private.pem'], ['atc-audit', 'anchor-private.pem']]) {
    mkdirSync(join(root, id, 'keys'), { recursive: true });
    writeFileSync(join(root, id, 'keys', file), 'k', { mode: 0o600 });
  }
  const secret = (/** @type {string} */ h) => `${h.replace(/-/g, '')}secret`.padEnd(64, '0');
  for (const s of SERVICES) {
    const lines = [`PORT=${s.port}`, 'HOST=127.0.0.1'];
    if (s.keysVar) lines.push(`${s.keysVar}=atc-console:${secret(`${s.id}-console`)}:read,shop-backend:${secret('shop')}`);
    lines.push(`AUDIT_API_KEY=${secret('atc-audit-console')}`);
    writeFileSync(join(root, s.id, '.env'), `${lines.join('\n')}\n`);
  }
  // The console holds every issuer's console key.
  writeFileSync(join(root, 'atc-console', '.env'), `PORT=3004\nHOST=0.0.0.0\n${SERVICES.filter((s) => s.keysVar).map((s) => `${s.id.toUpperCase().replace(/-/g, '_')}_KEY=${secret(`${s.id}-console`)}`).join('\n')}\n`);
  // What else the manifest writes, without touching the keys above.
  const ctx = await SetupContext.forInstallation(root, { run: async () => {} }).compute({ prepare: false });
  for (const s of SERVICES) {
    const path = join(root, s.id, '.env');
    const own = EnvFile.load(path);
    for (const k of ctx.env(s.id).keys()) if (!own.has(k)) own.set(k, ctx.env(s.id).get(k) ?? '');
    writeFileSync(path, own.toString());
    chmodSync(path, 0o600);
  }
  mutate?.(root, stackDir);
  return { root, stackDir };
}

/** @param {{ root: string, stackDir: string }} w @param {Partial<ConstructorParameters<typeof Doctor>[0]>} [o] */
function doctor(w, o = {}) {
  return new Doctor({
    ...w,
    exec: async (_cwd, argv) => (argv[0] === 'pm2' && argv[1] === '--version' ? { code: 0, out: '5.4.0\n' } : argv[0] === 'pm2' ? { code: 0, out: '[]' } : { code: 1, out: '' }),
    probePort: async () => false,
    freeBytes: () => 50 * 1024 ** 3,
    nodeVersion: '22.20.0',
    now: () => Date.parse('2026-12-13T12:00:00Z'),
    ...o,
  });
}

test('a healthy workspace passes every check; docker missing is only a warning', async () => {
  const r = await doctor(await workspace('healthy')).run();
  assert.equal(r.ok, true, Doctor.table(r.checks));
  assert.deepEqual(r.checks.filter((c) => c.status === 'warn').map((c) => c.name), ['docker']);
  assert.equal(r.checks.find((c) => c.name === 'ports')?.detail, `all ${SERVICES.length} service ports free (stack down)`);
  assert.match(r.checks.find((c) => c.name === 'versions')?.detail ?? '', /every repository at 1\.0\.0 \(the supported release\)/);
});

test('an interrupted change to a public installation fails until setup finishes it', async () => {
  const w = await workspace('unfinished', (root) => {
    const path = join(root, 'atc-console', '.env');
    const env = EnvFile.load(path);
    InstallMode.recordUnfinished(env, { host: '127.0.0.1', keepHosts: true });
    env.save(path);
  });
  const check = (await doctor(w).run()).checks.find((c) => c.name === 'exposure');
  assert.equal(check?.status, 'fail');
  assert.match(check?.detail ?? '', /npm run setup/);
});

test('a setting of a local installation on a service other hosts can reach fails', async () => {
  const w = await workspace('exposed', (root) => {
    writeFileSync(join(root, 'atc-status', '.env'), `${readFileSync(join(root, 'atc-status', '.env'), 'utf8').replace('HOST=127.0.0.1', 'HOST=0.0.0.0')}TARGET_ALLOW_PRIVATE=true\n`);
  });
  const r = await doctor(w).run();
  assert.equal(r.ok, false);
  const check = r.checks.find((c) => c.name === 'exposure');
  assert.equal(check?.status, 'fail');
  assert.match(check?.detail ?? '', /atc-status \(HOST=0\.0\.0\.0\): TARGET_ALLOW_PRIVATE=true/);
});

test('node too old, missing repository, missing .env and low disk fail', async () => {
  const w = await workspace('broken', (root) => { rmSync(join(root, 'atc-geo'), { recursive: true }); rmSync(join(root, 'atc-search', '.env')); });
  const r = await doctor(w, { nodeVersion: '20.11.0', freeBytes: () => 512 * 1024 ** 2 }).run();
  assert.equal(r.ok, false);
  const by = Object.fromEntries(r.checks.map((c) => [c.name, c]));
  assert.equal(by.node.status, 'fail');
  assert.match(by.repositories.detail, /missing: atc-geo/);
  assert.match(by.env.detail, /no \.env in atc-search/);
  assert.equal(by.disk.status, 'fail');
});

test('a port held by a process PM2 does not manage fails; the same port under PM2 is fine', async () => {
  const w = await workspace('ports');
  const foreign = await doctor(w, { probePort: async (_h, port) => port === 3000 }).run();
  assert.match(foreign.checks.find((c) => c.name === 'ports')?.detail ?? '', /held by a process PM2 does not manage: atc-gateway \(3000\)/);
  assert.equal(foreign.ok, false);
  const ours = await doctor(w, { probePort: async (_h, port) => port === 3000, exec: async (_c, argv) => (argv[1] === 'jlist' ? { code: 0, out: '[{"name":"atc-gateway"}]' } : { code: 0, out: '5.4.0' }) }).run();
  assert.equal(ours.checks.find((c) => c.name === 'ports')?.detail, `1/${SERVICES.length} listening, all under PM2`);
});

test('key expiry: expired fails, within 30 days warns; a holder without the issued secret fails the pair check', async () => {
  const w = await workspace('keys', (root) => {
    const path = join(root, 'atc-media', '.env');
    writeFileSync(path, `PORT=3003\nHOST=0.0.0.0\nMEDIA_API_KEYS=atc-console:${'a'.repeat(64)}:read@2026-12-20,shop-backend:${'b'.repeat(64)}@2026-12-01,atc-render:${'c'.repeat(64)}\n`);
  });
  const r = await doctor(w).run();
  const by = Object.fromEntries(r.checks.map((c) => [c.name, c]));
  assert.equal(by['key expiry'].status, 'fail');
  assert.match(by['key expiry'].detail, /expired: shop-backend on atc-media \(2026-12-01\)/);
  assert.equal(by['key pairs'].status, 'fail');
  assert.match(by['key pairs'].detail, /atc-console on atc-media: the holder's \.env does not carry the secret/);
  assert.match(by['key pairs'].detail, /atc-render on atc-media: the holder's \.env does not carry the secret/);
  assert.doesNotMatch(by['key pairs'].detail, /shop-backend/, 'holders the stack does not know are not checked');

  const soon = await workspace('keys-soon', (root) => writeFileSync(join(root, 'atc-media', '.env'), `PORT=3003\nHOST=0.0.0.0\nMEDIA_API_KEYS=atc-console:${'a'.repeat(64)}:read@2026-12-20\n`));
  writeFileSync(join(soon.root, 'atc-console', '.env'), `PORT=3004\nMEDIA_API_KEY=${'a'.repeat(64)}\n`);
  const r2 = await doctor(soon).run();
  assert.equal(r2.checks.find((c) => c.name === 'key expiry')?.status, 'warn');
});

test('mixed versions warn and name the odd repository', async () => {
  const w = await workspace('versions', (root) => writeFileSync(join(root, 'atc-flags', 'package.json'), JSON.stringify({ version: '0.9.0' })));
  const r = await doctor(w).run();
  const versions = r.checks.find((c) => c.name === 'versions');
  assert.equal(versions?.status, 'warn');
  assert.match(versions?.detail ?? '', /0\.9\.0: atc-flags/);
});

test('the real stack checkout passes the node check and the table has one line per check', async () => {
  const d = new Doctor({ root: join(STACK_SRC, '..'), stackDir: STACK_SRC, exec: async () => ({ code: 1, out: '' }), probePort: async () => false });
  const r = await d.run();
  assert.equal(r.checks.find((c) => c.name === 'node')?.status, 'ok');
  assert.equal(Doctor.table(r.checks).split('\n').length, r.checks.length);
});

test('stack check names the release supported.json carries', async () => {
  const r = await doctor(await workspace('stack-version')).run();
  assert.equal(r.checks.find((c) => c.name === 'stack')?.detail, 'release 1.0.0 (supported.json)');
});

test('clock: a running service more than 2 s off warns and is named; within 2 s is fine; stopped services are skipped', async () => {
  const w = await workspace('clock');
  const now = Date.parse('2026-12-13T12:00:00Z');
  const geo = SERVICES.find((s) => s.id === 'atc-geo')?.port;
  const notify = SERVICES.find((s) => s.id === 'atc-notify')?.port;
  /** @param {Record<number, number>} offsets */
  const fetchWith = (offsets) => /** @type {typeof fetch} */ (/** @type {unknown} */ (async (/** @type {string} */ url) => new Response(null, { headers: { date: new Date(now + (offsets[Number(new URL(url).port)] ?? 0)).toUTCString() } })));
  const probePort = async (/** @type {string} */ _h, /** @type {number} */ port) => port === geo || port === notify;
  const skewed = await doctor(w, { probePort, fetch: fetchWith({ [/** @type {number} */ (geo)]: 7_000 }) }).run();
  const clock = skewed.checks.find((c) => c.name === 'clock');
  assert.equal(clock?.status, 'warn');
  assert.match(clock?.detail ?? '', /atc-geo \+7\.0 s/);
  assert.doesNotMatch(clock?.detail ?? '', /atc-notify/);
  const behind = await doctor(w, { probePort, fetch: fetchWith({ [/** @type {number} */ (notify)]: -3_000 }) }).run();
  assert.match(behind.checks.find((c) => c.name === 'clock')?.detail ?? '', /atc-notify -3\.0 s/);
  const fine = await doctor(w, { probePort, fetch: fetchWith({ [/** @type {number} */ (geo)]: 1_000 }) }).run();
  assert.match(fine.checks.find((c) => c.name === 'clock')?.detail ?? '', /^2 running service\(s\) within 2 s/);
  const none = await doctor(w).run();
  assert.equal(none.checks.find((c) => c.name === 'clock')?.detail, 'no service running, nothing to compare');
});

/** @param {Awaited<ReturnType<typeof workspace>>} w @param {string} name @param {Parameters<typeof doctor>[1]} [o] */
async function check(w, name, o) {
  const found = (await doctor(w, o).run()).checks.find((c) => c.name === name);
  assert.ok(found, name);
  return found;
}

test('variables a .env lacks are named, from the example file and from the manifest, without a value', async () => {
  const w = await workspace('env-keys', (root) => {
    writeFileSync(join(root, 'atc-geo', '.env.example'), 'PORT=1\nNEW_KNOB=5\n');
    const path = join(root, 'atc-notify', '.env');
    const env = EnvFile.load(path);
    env.delete('AUDIT_URL');
    writeFileSync(path, env.toString());
  });
  const c = await check(w, 'env keys');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /atc-notify: AUDIT_URL; /);
  assert.match(c.detail, /atc-geo: NEW_KNOB; run "npm run setup"/);
  assert.doesNotMatch(c.detail, /http/);
});

test('files with secrets that others can reach are named with their mode', async () => {
  const w = await workspace('modes', (root, stackDir) => {
    chmodSync(join(root, 'atc-geo', '.env'), 0o640);
    chmodSync(join(root, 'atc-auth', 'keys', 'jwt-private.pem'), 0o644);
    writeFileSync(join(root, 'atc-auth', 'keys', 'jwt-public.pem'), 'p', { mode: 0o644 });
    writeFileSync(join(stackDir, 'mcp.env'), 'A=b\n', { mode: 0o604 });
  });
  const c = await check(w, 'file modes');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /in atc-geo\/\.env \(0640\), atc-stack\/mcp\.env \(0604\), atc-auth\/keys\/jwt-private\.pem \(0644\);/);
});

test('an interrupted upgrade or rollback fails, a kept configuration is only mentioned', async () => {
  const w = await workspace('journal');
  assert.equal((await check(w, 'upgrade')).detail, 'none unfinished');
  const journal = new UpgradeJournal(w);
  /** @type {import('../src/upgrade-journal.js').JournalState} */
  const state = { version: 1, kind: 'upgrade', snapshot: null, splitWorkers: false, from: {}, to: {}, done: [], config: false, completed: false };
  for (const kind of /** @type {const} */ (['upgrade', 'rollback'])) {
    journal.write({ ...state, kind });
    const c = await check(w, 'upgrade');
    assert.equal(c.status, 'fail');
    assert.ok(c.detail.includes(`"npm run ${kind}"`));
  }
  journal.write({ ...state, completed: true });
  const kept = await check(w, 'upgrade');
  assert.equal(kept.status, 'ok');
  assert.match(kept.detail, /upgrade -- --accept/);
  writeFileSync(journal.path, 'no json');
  assert.equal((await check(w, 'upgrade')).status, 'fail');
});

test('a running service that is not ready, or does not answer, fails; one with its own certificate is asked over https', async () => {
  const w = await workspace('ready');
  const port = (/** @type {string} */ id) => SERVICES.find((s) => s.id === id)?.port;
  const up = [port('atc-geo'), port('atc-flags'), port('atc-search')];
  /** @type {string[]} */ const asked = [];
  /** @param {Record<string, number>} status */
  const answers = (status) => ({
    probePort: async (/** @type {string} */ _h, /** @type {number} */ p) => up.includes(p),
    fetch: /** @type {typeof fetch} */ (async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/ready') asked.push(u.port);
      const code = status[u.port] ?? 200;
      if (!code) throw new TypeError('fetch failed');
      return new Response(null, { status: code });
    }),
  });
  assert.deepEqual(await check(w, 'readiness'), { name: 'readiness', status: 'ok', detail: 'no service running' });
  assert.equal((await check(w, 'readiness', answers({}))).detail, '3 running service(s) ready');
  const bad = await check(w, 'readiness', answers({ [String(port('atc-geo'))]: 503, [String(port('atc-flags'))]: 0 }));
  assert.equal(bad.status, 'fail');
  assert.match(bad.detail, /atc-flags \(no answer\)/);
  assert.match(bad.detail, /atc-geo \(503\)/);

  const path = join(w.root, 'atc-geo', '.env');
  writeFileSync(path, `${readFileSync(path, 'utf8')}TLS_CERT_PATH=/etc/tls/geo.pem\n`);
  asked.length = 0;
  const tls = await check(w, 'readiness', answers({}));
  assert.equal(tls.detail, 'not ready: atc-geo (no answer); "pm2 logs <id>" names the reason', 'asked over https, where nothing answers');
  assert.ok(!asked.includes(String(port('atc-geo'))), 'never over http');
});
