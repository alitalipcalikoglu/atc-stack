import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { KeyRotation } from '../src/key-rotation.js';
import { SERVICES } from '../src/manifest.js';
import { McpConfig } from '../src/mcp-config.js';
import { SetupContext } from '../src/setup-context.js';
import { Stack } from '../src/stack.js';

/** A `--public --host 10.0.0.5` install built from the services' real `.env.example` files, then edited by an operator. */
const workspace = resolve(new URL('../..', import.meta.url).pathname);
const base = mkdtempSync(join(tmpdir(), 'atc-rotate-'));
after(() => rmSync(base, { recursive: true, force: true }));

async function install() {
  const root = mkdtempSync(join(base, 'ws-'));
  const stackDir = join(root, 'atc-stack');
  mkdirSync(stackDir);
  for (const s of SERVICES) {
    mkdirSync(join(root, s.id));
    copyFileSync(join(workspace, s.id, '.env.example'), join(root, s.id, '.env.example'));
  }
  const ctx = new SetupContext({ root, host: '10.0.0.5', local: false, run: async () => {} });
  const mcp = new McpConfig({ stackDir });
  await ctx.compute({ prepare: false });
  const mcpEnv = mcp.issue(ctx, { readOnly: false });
  ctx.save((path, text) => writeFileSync(path, text));
  mcp.write(mcpEnv);
  // What an operator does afterwards: own values, a comment, an external caller, no trailing newline.
  const edit = (/** @type {string} */ id, /** @type {(text: string) => string} */ fn) => {
    const path = join(root, id, '.env');
    writeFileSync(path, fn(readFileSync(path, 'utf8')));
  };
  edit('atc-media', (t) => `# operator note: do not touch\n${t.replace(/^PUBLIC_BASE_URL=.*$/m, 'PUBLIC_BASE_URL=https://media.mysite.com').replace(/^(MEDIA_API_KEYS=.*)$/m, `$1,shop:${'5'.repeat(64)}:read@2027-01-31`)}`);
  edit('atc-scheduler', (t) => t.replace(/^(TARGET_KEYS=.*)$/m, `$1,crm:${'7'.repeat(64)}@https://crm.example`).replace(/\n$/, ''));
  edit('atc-console', (t) => t.replace(/^COOKIE_SECURE=.*$/m, 'COOKIE_SECURE=true'));
  return { root, stackDir };
}

/** Every generated file's text, by path relative to the workspace. @param {string} root */
function snapshotFiles(root) {
  const paths = [...SERVICES.map((s) => `${s.id}/.env`), 'atc-stack/mcp.env', 'atc-stack/.mcp.json'];
  return new Map(paths.filter((p) => existsSync(join(root, p))).map((p) => [p, readFileSync(join(root, p), 'utf8')]));
}

/** `file:VARIABLE` for every assignment that differs; fails when anything but an assignment's value differs. */
function changedVariables(/** @type {Map<string, string>} */ before, /** @type {Map<string, string>} */ after) {
  /** @type {string[]} */ const out = [];
  for (const [path, text] of before) {
    const a = text.split('\n');
    const b = /** @type {string} */ (after.get(path)).split('\n');
    assert.equal(b.length, a.length, `${path}: same number of lines and same trailing newline`);
    a.forEach((line, i) => {
      if (line === b[i]) return;
      const name = /^\s*"?([A-Z_0-9]+)"?\s*[=:]/.exec(line)?.[1] ?? '';
      assert.ok(name && b[i].includes(name), `${path}: line ${i + 1} is not a changed value`);
      out.push(`${path}:${name}`);
    });
  }
  return out.sort();
}

const env = (/** @type {string} */ root, /** @type {string} */ id) => EnvFile.load(join(root, id, '.env')).toObject();
const secretOf = (/** @type {string} */ root, /** @type {string} */ id, /** @type {string} */ holder) => {
  const s = /** @type {any} */ (SERVICES.find((x) => x.id === id));
  return SetupContext.keyEntries(env(root, id)[s.keysVar]).find((k) => k.holder === holder)?.secret;
};
const stackFor = (/** @type {{ root: string, stackDir: string }} */ i) => new Stack({ ...i, log: () => {}, exec: async () => { throw new Error('rotate runs no commands'); } });

test('rotating one key changes exactly the issuer list and the holder variable on a --public install', async () => {
  const i = await install();
  const before = snapshotFiles(i.root);
  const r = await stackFor(i).rotateKey({ issuer: 'atc-media', holder: 'atc-gateway' });
  assert.deepEqual(changedVariables(before, snapshotFiles(i.root)), ['atc-gateway/.env:MEDIA_API_KEY', 'atc-media/.env:MEDIA_API_KEYS']);
  assert.deepEqual([r.changed.sort(), r.unmanaged], [['atc-gateway', 'atc-media'], []]);
  assert.equal(env(i.root, 'atc-gateway').MEDIA_API_KEY, secretOf(i.root, 'atc-media', 'atc-gateway'));
  for (const p of ['atc-gateway/.env', 'atc-media/.env']) assert.equal(statSync(join(i.root, p)).mode & 0o777, 0o600, p);
});

test('rotating a key inside a composite value and the MCP files changes only that segment', async () => {
  const i = await install();
  let before = snapshotFiles(i.root);
  await stackFor(i).rotateKey({ issuer: 'atc-queue', holder: 'atc-scheduler' });
  assert.deepEqual(changedVariables(before, snapshotFiles(i.root)), ['atc-queue/.env:QUEUE_API_KEYS', 'atc-scheduler/.env:TARGET_KEYS']);
  assert.ok(env(i.root, 'atc-scheduler').TARGET_KEYS.includes(`atc-queue:${secretOf(i.root, 'atc-queue', 'atc-scheduler')}`));
  assert.ok(env(i.root, 'atc-scheduler').TARGET_KEYS.endsWith(`,crm:${'7'.repeat(64)}@https://crm.example`), 'the operator\'s own target key stays');

  before = snapshotFiles(i.root);
  await stackFor(i).rotateKey({ issuer: 'atc-queue', holder: 'atc-mcp' });
  assert.deepEqual(changedVariables(before, snapshotFiles(i.root)), ['atc-queue/.env:QUEUE_API_KEYS', 'atc-stack/.mcp.json:STACK_MCP_QUEUE_API_KEY', 'atc-stack/mcp.env:STACK_MCP_QUEUE_API_KEY']);
  assert.equal(EnvFile.load(join(i.stackDir, 'mcp.env')).get('STACK_MCP_QUEUE_API_KEY'), secretOf(i.root, 'atc-queue', 'atc-mcp'));
});

test('rotate --all and --expires change the key variables of every holder and nothing else', async () => {
  const i = await install();
  const before = snapshotFiles(i.root);
  const r = await stackFor(i).rotateKey({ issuer: 'atc-media', all: true, expires: '2027-06-30' });
  assert.deepEqual(r.unmanaged, ['shop-backend', 'shop'].filter((h) => r.holders.includes(h)));
  assert.deepEqual(changedVariables(before, snapshotFiles(i.root)), [
    'atc-backup/.env:MEDIA_API_KEY', 'atc-console/.env:MEDIA_API_KEY', 'atc-export/.env:MEDIA_API_KEY', 'atc-export/.env:SOURCE_MEDIA_API_KEY',
    'atc-gateway/.env:MEDIA_API_KEY', 'atc-media/.env:MEDIA_API_KEYS', 'atc-notify/.env:MEDIA_API_KEY', 'atc-render/.env:MEDIA_API_KEY',
    'atc-stack/.mcp.json:STACK_MCP_MEDIA_API_KEY', 'atc-stack/mcp.env:STACK_MCP_MEDIA_API_KEY',
  ]);
  const list = SetupContext.keyEntries(env(i.root, 'atc-media').MEDIA_API_KEYS);
  assert.ok(list.every((k) => k.expires === '2027-06-30'), 'the expiry is set on every rotated key');

  const dated = snapshotFiles(i.root);
  await stackFor(i).rotateKey({ issuer: 'atc-media', holder: 'atc-render', expires: null });
  assert.deepEqual(changedVariables(dated, snapshotFiles(i.root)), ['atc-media/.env:MEDIA_API_KEYS', 'atc-render/.env:MEDIA_API_KEY']);
  assert.equal(SetupContext.keyEntries(env(i.root, 'atc-media').MEDIA_API_KEYS).find((k) => k.holder === 'atc-render')?.expires, null);
});

test('a write that fails leaves issuer and holders on the same secrets and says how to go on', async () => {
  const i = await install();
  const before = snapshotFiles(i.root);
  for (const op of /** @type {const} */ (['stage', 'rename'])) {
    const failing = new KeyRotation({ ...i, _fault: (o, path) => o === op && path.endsWith(join('atc-media', '.env')) });
    await assert.rejects(failing.run({ issuer: 'atc-media', all: true }), (/** @type {Error} */ err) => {
      assert.match(err.message, /no file was changed/);
      assert.match(err.message, /npm run keys -- rotate atc-media --all/);
      assert.equal(/[0-9a-f]{64}/.test(err.message), false, 'no secret in the message');
      return true;
    });
    assert.deepEqual(snapshotFiles(i.root), before);
  }
  for (const s of SERVICES) assert.deepEqual(readdirSync(join(i.root, s.id)).filter((f) => f.includes('atc-tmp')), [], 'no staged secrets left behind');
});

test('when putting a file back fails too, the message names it and running the rotation again repairs both sides', async () => {
  const i = await install();
  // atc-media comes before atc-gateway in the manifest: the issuer is written, the holder is not, and the revert fails.
  const failing = new KeyRotation({ ...i, _fault: (op, path) => (op === 'rename' && path.includes('atc-gateway')) || (op === 'revert' && path.includes('atc-media')) });
  await assert.rejects(failing.run({ issuer: 'atc-media', holder: 'atc-gateway' }), /could not be put back: .*atc-media/);
  assert.notEqual(env(i.root, 'atc-gateway').MEDIA_API_KEY, secretOf(i.root, 'atc-media', 'atc-gateway'), 'precondition: the two sides differ');

  const before = snapshotFiles(i.root);
  await stackFor(i).rotateKey({ issuer: 'atc-media', holder: 'atc-gateway' });
  assert.deepEqual(changedVariables(before, snapshotFiles(i.root)), ['atc-gateway/.env:MEDIA_API_KEY', 'atc-media/.env:MEDIA_API_KEYS']);
  assert.equal(env(i.root, 'atc-gateway').MEDIA_API_KEY, secretOf(i.root, 'atc-media', 'atc-gateway'));
});

test('keys rotate never touches an actor signing secret, on either side', async () => {
  const i = await install();
  const secrets = () => [...['atc-content', 'atc-export', 'atc-flags', 'atc-render'].map((id) => env(i.root, id).ACTOR_SIGNING_KEY),
    ...['CONTENT', 'EXPORT', 'FLAGS', 'RENDER'].map((n) => env(i.root, 'atc-console')[`${n}_ACTOR_SIGNING_KEY`])];
  const before = secrets();
  assert.ok(before.every((v) => /^[0-9a-f]{64}$/.test(v)));
  for (const issuer of ['atc-content', 'atc-export', 'atc-flags', 'atc-render']) await stackFor(i).rotateKey({ issuer, all: true });
  assert.deepEqual(secrets(), before);
});
