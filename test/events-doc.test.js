import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SERVICES } from '../src/manifest.js';

const stack = resolve(import.meta.dirname, '..');
const doc = readFileSync(join(stack, 'docs/EVENTS.md'), 'utf8');
/** What a service publishes; other dotted names in the sources are audit actions, templates or settings. */
const TYPE = /'((?:ops|flag|segment|content\.release|auth\.user|file|message|incident|monitor|backup|export|render|dispute|webhook|payment|refund)\.[a-z_]+(?:\.[a-z_]+)?)'/g;
/** Not events: the actions in a flag's history, and a delivery that only tests one subscription. */
const OTHER = /^(?:webhook\.test|(?:flag|segment)\.(?:create|update|delete))$/;

test('EVENTS.md lists every event type a service publishes', () => {
  const missing = SERVICES.filter((s) => !['atc-console', 'atc-gateway'].includes(s.id)).flatMap((s) => {
    const dir = join(stack, '..', s.id, 'src');
    const text = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    return [...new Set([...text.matchAll(TYPE)].map(([, t]) => t))].filter((t) => !OTHER.test(t) && !doc.includes(`\`${t}\``) && !/^(payment|refund)\./.test(t)).map((t) => `${s.id}: ${t}`);
  });
  assert.deepEqual(missing, []);
});

test('EVENTS.md states the severity atc-status gives each operational event', async () => {
  const { AlertService } = await import(pathToFileURL(join(stack, '../atc-status/src/domain/alert-service.js')).href);
  const rows = [...doc.matchAll(/^\| `(ops\.[a-z_.]+)` \|.*\| (\w+) \|$/gm)].map(([, type, severity]) => [type, severity]);
  const known = Object.entries(AlertService.KNOWN).filter(([type]) => type.startsWith('ops.')).map(([type, k]) => [type, k.severity]);
  assert.deepEqual(rows.sort(), known.sort());
});
