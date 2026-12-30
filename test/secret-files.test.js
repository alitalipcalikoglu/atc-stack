import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { Config as BackupConfig } from '../../atc-backup/src/config.js';
import { EnvFile } from '../src/env-file.js';
import { BACKUP_TREES, SERVICES } from '../src/manifest.js';
import { Release } from '../src/release.js';
import { SecretFile } from '../src/secret-file.js';
import { SetupContext } from '../src/setup-context.js';
import { Stack } from '../src/stack.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const workspace = resolve(new URL('../..', import.meta.url).pathname);
const base = mkdtempSync(join(tmpdir(), 'atc-secrets-'));
after(() => rmSync(base, { recursive: true, force: true }));
const mode = (/** @type {string} */ path) => statSync(path).mode & 0o777;

const secretFiles = (/** @type {string} */ root) => [...SERVICES.map((s) => join(root, s.id, '.env')), join(root, 'atc-gateway', 'routes.json'), join(root, 'atc-console', 'services.json'), join(root, 'atc-stack', 'mcp.env'), join(root, 'atc-stack', '.mcp.json')];

test('setup writes every secret-bearing file owner-only, and setup and up fix existing ones', async () => {
  const { root, stack } = WorkspaceFixture.create(base);
  await stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
  for (const path of secretFiles(root)) assert.equal(mode(path), 0o600, path);

  for (const path of secretFiles(root)) chmodSync(path, 0o644);
  await stack.setup();
  for (const path of secretFiles(root)) assert.equal(mode(path), 0o600, `after setup: ${path}`);

  for (const path of secretFiles(root)) chmodSync(path, 0o644);
  await stack.up({ readyTimeoutMs: 0 });
  for (const path of secretFiles(root)) assert.equal(mode(path), 0o600, `after up: ${path}`);
});

test('MEDIA_COPY_EXCLUDE names media\'s own storage tree, keeps operator ids, and atc-backup accepts it', async () => {
  const { root } = WorkspaceFixture.create(base);
  const compute = async () => {
    const ctx = new SetupContext({ root, host: '127.0.0.1', local: true, run: async () => {} });
    await ctx.compute({ prepare: false });
    return ctx;
  };
  const first = await compute();
  assert.equal(first.env('atc-backup').get('MEDIA_COPY_EXCLUDE'), 'atc-media-files');
  assert.ok(Object.keys(BACKUP_TREES).includes('atc-media-files'));
  const config = BackupConfig.fromEnv(first.env('atc-backup').toObject());
  assert.deepEqual(config.media?.exclude, ['atc-media-files']);

  writeFileSync(join(root, 'atc-backup', '.env'), 'MEDIA_COPY_EXCLUDE=atc-auth-keys\n');
  assert.equal((await compute()).env('atc-backup').get('MEDIA_COPY_EXCLUDE'), 'atc-media-files,atc-auth-keys');
});

test('SecretFile: replaces through a temp file, 0600, keeps a symlinked target linked, leaves nothing behind', () => {
  const dir = mkdtempSync(join(base, 'sf-'));
  writeFileSync(join(dir, 'real.env'), 'A=1\n', { mode: 0o644 });
  symlinkSync(join(dir, 'real.env'), join(dir, '.env'));
  SecretFile.write(join(dir, '.env'), 'A=2\n');
  assert.ok(lstatSync(join(dir, '.env')).isSymbolicLink());
  assert.equal(readFileSync(join(dir, 'real.env'), 'utf8'), 'A=2\n');
  assert.equal(mode(join(dir, 'real.env')), 0o600);
  assert.deepEqual(readdirSync(dir).sort(), ['.env', 'real.env']);
});

test('EnvFile.mapValues changes only the mapped values, once each, byte for byte otherwise', () => {
  const text = '# A=comment\r\nA=stale\n  B = keep \r\nexport A=old # why\r\nC=1';
  assert.equal(EnvFile.mapValues(text, (name, value) => (name === 'A' ? 'new' : value)), '# A=comment\r\n  B = keep \r\nexport A=new # why\r\nC=1');
});

test('release docker check mounts a container-readable copy of an owner-only config file', () => {
  const dir = mkdtempSync(join(base, 'copy-'));
  writeFileSync(join(dir, 'routes.json'), '{}', { mode: 0o600 });
  const copy = Release.containerCopy(join(dir, 'routes.json'), join(dir, 'copy.json'));
  assert.deepEqual([readFileSync(copy, 'utf8'), mode(copy)], ['{}', 0o644]);
});

