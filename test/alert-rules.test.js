import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { SERVICES } from '../src/manifest.js';

const stack = resolve(import.meta.dirname, '..');

test('every metric the alert rules and OBSERVABILITY.md name is one a service exposes', () => {
  const source = SERVICES.map((s) => join(stack, '..', s.id, 'src')).filter((d) => existsSync(d))
    .concat(join(stack, '..', 'atc-service-core', 'src'))
    .flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(d, f), 'utf8'))).join('\n');
  const rules = readFileSync(join(stack, 'docs/prometheus/alerts.yml'), 'utf8');
  const docs = readFileSync(join(stack, 'docs/OBSERVABILITY.md'), 'utf8');
  const names = new Set([
    ...[...rules.matchAll(/^ +expr: (.*)$/gm)].flatMap(([, expr]) => expr.replace(/\{[^}]*\}/g, '').match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []),
    ...[...docs.matchAll(/^\| (?:`|[A-Z]).*$/gm)].flatMap(([row]) => row.match(/\b(?:audit|auth|backup|events|gateway|payments|queue|render|status|webhook)_[a-z_]+\b/g) ?? []),
  ]);
  assert.ok(names.size > 20, [...names].join(' '));
  assert.deepEqual([...names].filter((n) => !source.includes(n)), []);
});
