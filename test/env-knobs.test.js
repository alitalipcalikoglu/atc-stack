import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { EnvFile } from '../src/env-file.js';
import { EnvKnobs } from '../src/env-knobs.js';
import { SERVICES } from '../src/manifest.js';
import { SetupContext } from '../src/setup-context.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

const WORKSPACE = join(import.meta.dirname, '..', '..');
const present = SERVICES.every((s) => existsSync(join(WORKSPACE, s.id, '.env.example')));
const base = mkdtempSync(join(tmpdir(), 'atc-stack-knobs-'));
after(() => rmSync(base, { recursive: true, force: true }));

/** A workspace holding only each service's `.env.example` (and the console wrapper file the manifest checks for). */
function examples() {
  const root = join(base, 'examples');
  for (const s of SERVICES) {
    mkdirSync(join(root, s.id), { recursive: true });
    copyFileSync(join(WORKSPACE, s.id, '.env.example'), join(root, s.id, '.env.example'));
  }
  writeFileSync(join(root, 'atc-console', 'server.mjs'), '');
  return root;
}

test('every key of every .env.example is set by the manifest, listed as a knob, or host-only; knob defaults equal the example', { skip: !present && 'sibling repositories are not checked out' }, async () => {
  const root = examples();
  const ctx = new SetupContext({ root, host: '127.0.0.1', local: true, run: async () => {} });
  for (const s of SERVICES) await s.prepare?.(ctx);
  for (const s of SERVICES) {
    const example = EnvFile.load(join(root, s.id, '.env.example'));
    const manifest = new Set([...Object.keys(ctx.insecureUrls()), ...Object.keys(s.env(ctx)), ...(s.keysVar ? [s.keysVar] : [])]);
    const knobs = EnvKnobs.defaults(s.id);
    for (const k of example.keys()) {
      if (EnvKnobs.HOST_ONLY.includes(k) || EnvKnobs.DERIVED.includes(k) || manifest.has(k)) { assert.equal(k in knobs, false, `${s.id}: ${k} is set elsewhere, drop it from src/env-knobs.js`); continue; }
      assert.ok(k in knobs, `${s.id}: ${k} is in .env.example but neither set by src/manifest.js nor listed in src/env-knobs.js (add it with the example's default, or to HOST_ONLY with a reason)`);
      assert.equal(knobs[k], example.get(k), `${s.id}: default of ${k} drifted from .env.example`);
    }
    for (const k of Object.keys(knobs)) assert.ok(example.has(k), `${s.id}: ${k} is in src/env-knobs.js but no longer in .env.example`);
  }
});

test('compute writes a missing knob with its default and never touches a key the .env already has, empty included', async () => {
  const root = join(base, 'compute');
  for (const s of SERVICES) mkdirSync(join(root, s.id), { recursive: true });
  writeFileSync(join(root, 'atc-console', 'server.mjs'), '');
  const geo = Object.keys(EnvKnobs.defaults('atc-geo'));
  assert.ok(geo.includes('MAX_BATCH') && geo.includes('DEFAULT_LANG'));
  for (const s of SERVICES) writeFileSync(join(root, s.id, '.env'), s.id === 'atc-geo' ? 'MAX_BATCH=7\nDEFAULT_LANG=\n' : '');
  const ctx = new SetupContext({ root, host: '127.0.0.1', local: true, run: async () => {} });
  await ctx.compute();
  const env = ctx.env('atc-geo');
  assert.equal(env.get('MAX_BATCH'), '7');
  assert.equal(env.get('DEFAULT_LANG'), '');
  for (const k of geo.filter((x) => x !== 'MAX_BATCH' && x !== 'DEFAULT_LANG')) assert.equal(env.get(k), EnvKnobs.defaults('atc-geo')[k], `${k} gets its default`);
});

/** Knobs whose written default differs, on purpose, from what the service does without the variable. */
const DIFFERS = /** @type {Record<string, string>} */ ({
  'atc-auth JWT_PRIVATE_KEY_PATH': 'required by the service, which has no default; the stack generates the key there',
});

test('a knob\'s default is what the service does without the variable, unless the difference has a stated reason', { skip: !present && 'sibling repositories are not checked out' }, async () => {
  const ws = WorkspaceFixture.create(base);
  await ws.stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
  const cwd = process.cwd();
  /** @type {string[]} */ const differs = [];
  try {
    for (const s of SERVICES) {
      process.chdir(join(ws.root, s.id)); // relative paths in a .env belong to the service's folder
      const { Config } = await import(pathToFileURL(join(WORKSPACE, s.id, 'src', 'config.js')).href);
      const env = EnvFile.load(join(ws.root, s.id, '.env')).toObject();
      for (const [k, v] of Object.entries(env)) assert.equal(/^(["']).*\1$/.test(v), false, `${s.id} ${k}: the value the service reads is itself wrapped in quotes`);
      const written = Config.fromEnv({ ...env });
      for (const k of Object.keys(EnvKnobs.defaults(s.id))) {
        const { [k]: _, ...without } = env;
        let same = false;
        try { same = isDeepStrictEqual(written, Config.fromEnv(without)); } catch { /* required: no default at all */ }
        if (!same) differs.push(`${s.id} ${k}`);
      }
    }
  } finally {
    process.chdir(cwd);
  }
  assert.deepEqual(differs.sort(), Object.keys(DIFFERS).sort());
});

for (const command of /** @type {const} */ (['setup', 'up'])) {
  test(`${command}: a default a release changed moves once, an operator's value stays`, async () => {
    const ws = WorkspaceFixture.create(base);
    /** @type {string[]} */ const lines = [];
    ws.stack.log = (l) => lines.push(l);
    await ws.stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
    const path = join(ws.root, 'atc-notify', '.env');
    const read = () => { const e = EnvFile.load(path); return [e.get('MAX_ATTEMPTS'), e.get('LOCK_TTL_MS'), e.get('SOFT_BOUNCE_WINDOW_DAYS')]; };
    const write = (/** @type {string} */ attempts, /** @type {string} */ ttl) => writeFileSync(path, EnvFile.load(path).delete('SOFT_BOUNCE_WINDOW_DAYS').set('MAX_ATTEMPTS', attempts).set('LOCK_TTL_MS', ttl).toString());
    const run = () => (command === 'setup' ? ws.stack.setup() : ws.stack.up({ readyTimeoutMs: 0 }));
    assert.deepEqual(read(), ['16', '30000', '30']);
    assert.ok(!lines.some((l) => l.includes('old default')), 'a new file has nothing to move');

    write('8', '120000');
    await run();
    assert.deepEqual(read(), ['16', '30000', '30']);
    assert.equal(lines.filter((l) => /^atc-notify: .*(MAX_ATTEMPTS|LOCK_TTL_MS) moves from the old default/.test(l)).length, 2);

    // Written after the move, the old number is a decision.
    writeFileSync(path, EnvFile.load(path).set('MAX_ATTEMPTS', '8').toString());
    await run();
    assert.deepEqual(read(), ['8', '30000', '30']);

    write('5', '90000');
    await run();
    assert.deepEqual(read(), ['5', '90000', '30']);
  });
}
