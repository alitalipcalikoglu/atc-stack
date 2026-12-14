import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { EnvKnobs } from '../src/env-knobs.js';
import { SERVICES } from '../src/manifest.js';
import { SetupContext } from '../src/setup-context.js';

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
      if (EnvKnobs.HOST_ONLY.includes(k) || manifest.has(k)) { assert.equal(k in knobs, false, `${s.id}: ${k} is set elsewhere, drop it from src/env-knobs.js`); continue; }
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
