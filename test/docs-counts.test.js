import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SERVICES } from '../src/manifest.js';
import { SERVICES as CLIENT_SERVICES } from '../clients/typescript/services.mjs';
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

/**
 * The contract counts, each from the file that is itself checked against the sources: the catalog is
 * generated from every openapi.yaml, the tool count is pinned by mcp's allowlist test.
 */
const catalog = JSON.parse(read('mcp/tool-catalog.json'));
const operations = catalog.totalOperations;
const consoleOperations = catalog.entries.filter((/** @type {{ service: string }} */ e) => e.service === 'atc-console').length;
const tools = Number(/EXPECTED_COUNT = (\d+);/.exec(read('mcp/test/allowlist.test.mjs'))?.[1]);
const clients = CLIENT_SERVICES.length;

test('documented operation, tool and client counts match the generated contracts', () => {
  assert.equal(operations, catalog.entries.length);
  /** Each place that states a count, so a reworded sentence cannot drop out of the check unnoticed. */
  const stated = [
    ['README.md', `${tools} tools, read tools`],
    ['mcp/README.md', `platform's ${clients} generated typed clients`],
    ['mcp/README.md', `${operations} canonical operations, **${tools} tools**`],
    ['mcp/README.md', `classifies all ${operations} operations`],
    ['mcp/src/server.mjs', `platform's ${clients} generated typed clients`],
    ['clients/typescript/README.md', `platform's ${clients} canonical OpenAPI contracts`],
    ['clients/typescript/README.md', `${clients}/${clients} services have a generated client`],
    ['clients/typescript/README.md', `currently ${operations}\noperations`],
    ['PROJECT_STATE.md', `Console: `],
    ['PROJECT_STATE.md', `${consoleOperations} operations. Suite:\n  ${operations} operations.`],
    ['PROJECT_STATE.md', `${clients}/${clients}, ${operations}/${operations} operations`],
    ['PROJECT_STATE.md', `${operations} operations classified, ${tools} tools`],
    ['PROJECT_STATE.md', `All ${consoleOperations} API operations`],
  ];
  for (const [file, text] of stated) assert.ok(read(file).includes(text), `${file} should say "${text.replace('\n', ' ')}"`);
  // And no other figure for the same things anywhere in those files.
  for (const file of new Set(stated.map(([f]) => f))) {
    const body = read(file);
    for (const [, n] of body.matchAll(/(\d+)(?:\/\d+)?\s+(?:canonical\s+|API\s+)?operations\b/g)) assert.ok([operations, consoleOperations].includes(Number(n)), `${file}: stale operation count ${n}`);
    for (const [, n] of body.matchAll(/(\d+)\s+(?:MCP\s+)?tools\b/g)) assert.equal(Number(n), tools, `${file}: stale tool count ${n}`);
    for (const [, n] of body.matchAll(/(\d+)\s+(?:canonical\s+|generated\s+|typed\s+|TypeScript\s+)*(?:clients|OpenAPI contracts)\b/g)) assert.equal(Number(n), clients, `${file}: stale client count ${n}`);
  }
});

test('the newest UPGRADE section states the current operation and tool counts', () => {
  const [, newest = ''] = read('docs/UPGRADE.md').split(/^## /m);
  assert.ok(newest.includes(`${operations} operations, ${tools} tools`), `the first section of docs/UPGRADE.md should say "${operations} operations, ${tools} tools"`);
});
