import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const VALIDATE = join(import.meta.dirname, '..', 'openapi-validation', 'validate.mjs');
const base = mkdtempSync(join(tmpdir(), 'atc-stack-contract-'));
after(() => rmSync(base, { recursive: true, force: true }));

/**
 * One service `atc-geo` with a two-route spec; `declared` is what the route file lists, `internal`
 * the allowlist. Returns the validator's exit code and output.
 * @param {string} name @param {{ method: string, path: string }[]} declared @param {Record<string, unknown>} [internal]
 */
function run(name, declared, internal = {}) {
  const root = join(base, name);
  mkdirSync(join(root, 'atc-geo'), { recursive: true });
  mkdirSync(join(root, 'routes'));
  writeFileSync(join(root, 'atc-geo', 'openapi.yaml'), [
    'openapi: 3.1.0', 'info: { title: t, version: "1" }', 'paths:',
    '  /v1/a:', '    get: { operationId: geoA, responses: { "200": { description: ok } } }',
    '  /v1/b:', '    get: { operationId: geoB, responses: { "200": { description: ok } } }', '',
  ].join('\n'));
  writeFileSync(join(root, 'routes', 'atc-geo.json'), JSON.stringify({ service: 'atc-geo', routes: declared }));
  writeFileSync(join(root, 'internal.json'), JSON.stringify(internal));
  const r = spawnSync(process.execPath, [VALIDATE, 'atc-geo'], { encoding: 'utf8', env: { ...process.env, ATC_VALIDATE_ROOT: root, ATC_VALIDATE_ROUTES: join(root, 'routes'), ATC_VALIDATE_INTERNAL: join(root, 'internal.json') } });
  return { code: r.status, out: r.stdout };
}

const A = { method: 'GET', path: '/v1/a' };
const B = { method: 'GET', path: '/v1/b' };

test('contract gate: a spec route the manifest does not declare fails (it used to warn)', () => {
  const r = run('undeclared', [A]);
  assert.equal(r.code, 1);
  assert.match(r.out, /extra in spec .*: GET \/v1\/b/);
});

test('contract gate: a declared route missing from the spec fails; a complete manifest passes', () => {
  assert.equal(run('missing', [A, B, { method: 'POST', path: '/v1/c' }]).code, 1);
  assert.equal(run('complete', [A, B]).code, 0);
});

test('contract gate: the internal allowlist admits a route only with a reason, and a stale entry fails', () => {
  assert.equal(run('allowed', [A], { 'atc-geo': [{ method: 'GET', path: '/v1/b', reason: 'operator-only diagnostics route' }] }).code, 0);
  const noReason = run('no-reason', [A], { 'atc-geo': [{ method: 'GET', path: '/v1/b', reason: '' }] });
  assert.equal(noReason.code, 1);
  assert.match(noReason.out, /need a reason/);
  const stale = run('stale', [A, B], { 'atc-geo': [{ method: 'GET', path: '/v1/gone', reason: 'was removed long ago' }] });
  assert.equal(stale.code, 1);
  assert.match(stale.out, /not in the spec: GET \/v1\/gone/);
});
