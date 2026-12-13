import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Doctor } from '../src/doctor.js';
import { SERVICES } from '../src/manifest.js';
import { REPOSITORIES } from '../src/repository-catalog.js';

const base = mkdtempSync(join(tmpdir(), 'atc-stack-doctor-'));
after(() => rmSync(base, { recursive: true, force: true }));
const STACK_SRC = join(import.meta.dirname, '..');

/**
 * A complete, consistent workspace: every repository with package.json and node_modules, every
 * service with a .env whose keys agree between issuer and holder; tests then break one thing at a time.
 * @param {string} name @param {(root: string, stackDir: string) => void} [mutate]
 */
function workspace(name, mutate) {
  const root = join(base, name);
  const stackDir = join(root, 'atc-stack');
  mkdirSync(join(stackDir, 'installation-manifests'), { recursive: true });
  writeFileSync(join(stackDir, 'package.json'), JSON.stringify({ version: '1.0.0', engines: { node: '>=22.13' } }));
  writeFileSync(join(stackDir, 'installation-manifests', 'supported.json'), JSON.stringify({ schemaVersion: 1, release: '1.0.0' }));
  for (const { id } of REPOSITORIES) {
    mkdirSync(join(root, id, 'node_modules'), { recursive: true });
    writeFileSync(join(root, id, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  }
  mkdirSync(join(root, 'atc-auth', 'keys'), { recursive: true });
  writeFileSync(join(root, 'atc-auth', 'keys', 'jwt-private.pem'), 'k');
  const secret = (/** @type {string} */ h) => `${h.replace(/-/g, '')}secret`.padEnd(64, '0');
  for (const s of SERVICES) {
    const lines = [`PORT=${s.port}`, 'HOST=0.0.0.0'];
    if (s.keysVar) lines.push(`${s.keysVar}=atc-console:${secret(`${s.id}-console`)}:read,shop-backend:${secret('shop')}`);
    lines.push(`AUDIT_API_KEY=${secret('atc-audit-console')}`);
    writeFileSync(join(root, s.id, '.env'), `${lines.join('\n')}\n`);
  }
  // The console holds every issuer's console key.
  writeFileSync(join(root, 'atc-console', '.env'), `PORT=3004\nHOST=0.0.0.0\n${SERVICES.filter((s) => s.keysVar).map((s) => `${s.id.toUpperCase().replace(/-/g, '_')}_KEY=${secret(`${s.id}-console`)}`).join('\n')}\n`);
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
  const r = await doctor(workspace('healthy')).run();
  assert.equal(r.ok, true, Doctor.table(r.checks));
  assert.deepEqual(r.checks.filter((c) => c.status === 'warn').map((c) => c.name), ['docker']);
  assert.equal(r.checks.find((c) => c.name === 'ports')?.detail, `all ${SERVICES.length} service ports free (stack down)`);
  assert.match(r.checks.find((c) => c.name === 'versions')?.detail ?? '', /every repository at 1\.0\.0 \(the supported release\)/);
});

test('node too old, missing repository, missing .env and low disk fail', async () => {
  const w = workspace('broken', (root) => { rmSync(join(root, 'atc-geo'), { recursive: true }); rmSync(join(root, 'atc-search', '.env')); });
  const r = await doctor(w, { nodeVersion: '20.11.0', freeBytes: () => 512 * 1024 ** 2 }).run();
  assert.equal(r.ok, false);
  const by = Object.fromEntries(r.checks.map((c) => [c.name, c]));
  assert.equal(by.node.status, 'fail');
  assert.match(by.repositories.detail, /missing: atc-geo/);
  assert.match(by.env.detail, /no \.env in atc-search/);
  assert.equal(by.disk.status, 'fail');
});

test('a port held by a process PM2 does not manage fails; the same port under PM2 is fine', async () => {
  const w = workspace('ports');
  const foreign = await doctor(w, { probePort: async (_h, port) => port === 3000 }).run();
  assert.match(foreign.checks.find((c) => c.name === 'ports')?.detail ?? '', /held by a process PM2 does not manage: atc-gateway \(3000\)/);
  assert.equal(foreign.ok, false);
  const ours = await doctor(w, { probePort: async (_h, port) => port === 3000, exec: async (_c, argv) => (argv[1] === 'jlist' ? { code: 0, out: '[{"name":"atc-gateway"}]' } : { code: 0, out: '5.4.0' }) }).run();
  assert.equal(ours.checks.find((c) => c.name === 'ports')?.detail, `1/${SERVICES.length} listening, all under PM2`);
});

test('key expiry: expired fails, within 30 days warns; a holder without the issued secret fails the pair check', async () => {
  const w = workspace('keys', (root) => {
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

  const soon = workspace('keys-soon', (root) => writeFileSync(join(root, 'atc-media', '.env'), `PORT=3003\nHOST=0.0.0.0\nMEDIA_API_KEYS=atc-console:${'a'.repeat(64)}:read@2026-12-20\n`));
  writeFileSync(join(soon.root, 'atc-console', '.env'), `PORT=3004\nMEDIA_API_KEY=${'a'.repeat(64)}\n`);
  const r2 = await doctor(soon).run();
  assert.equal(r2.checks.find((c) => c.name === 'key expiry')?.status, 'warn');
});

test('mixed versions warn and name the odd repository', async () => {
  const w = workspace('versions', (root) => writeFileSync(join(root, 'atc-flags', 'package.json'), JSON.stringify({ version: '0.9.0' })));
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
