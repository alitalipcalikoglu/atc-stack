import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SERVICES } from '../src/manifest.js';
import { REPOSITORIES } from '../src/repository-catalog.js';

const read = (/** @type {string} */ p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('documented service counts match the manifest', () => {
  const n = SERVICES.length;
  assert.match(read('README.md'), new RegExp(`for all ${n} HTTP services to report ready`), 'README install:all paragraph');
  assert.match(read('PROJECT_STATE.md'), new RegExp(`${n} independently deployable HTTP services`), 'PROJECT_STATE topology');
  assert.match(read('PROJECT_STATE.md'), new RegExp(`holds ${n + 2} independent repositories`), 'services + service-core + stack');
  for (const s of SERVICES) assert.ok(read('README.md').includes(`| ${s.id} | ${s.port} |`), `${s.id} has its row in the README port/service tables`);
  assert.match(read('README.md'), new RegExp(`acquire the ${REPOSITORIES.length} sibling repositories`), 'README install:all prerequisite paragraph');
  assert.match(read('README.md'), new RegExp(`checks that all ${REPOSITORIES.length + 1} repositories are clean`), 'README release step 2 counts services, service-core and stack');
});

test('every installation manifest the README links to exists', () => {
  const links = [...read('README.md').matchAll(/\]\((installation-manifests\/[^)]+\.json)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 2, 'the README links the supported manifest and the pointer file');
  for (const link of links) assert.ok(existsSync(new URL(`../${link}`, import.meta.url)), `${link} is linked from the README but missing`);
  const supported = JSON.parse(read('installation-manifests/supported.json')).release;
  assert.ok(links.includes(`installation-manifests/v${supported}.json`), 'the README links the manifest supported.json points to');
});
