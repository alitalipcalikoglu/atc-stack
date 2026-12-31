// Deterministic tool-count / default-deny tests. An operation existing in a spec must never become
// a tool just by being there -- only src/tools/index.mjs's explicit array does that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolResult } from '../src/output.mjs';
import { TOOLS } from '../src/tools/index.mjs';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '../src/config.mjs';
import { buildServer } from '../src/server.mjs';
import { POLICY } from '../tool-policy.mjs';
import { HAND_WRITTEN_OPERATIONS } from '../src/tools/hand-written.mjs';
import { withoutSecrets } from '../src/tools/overrides.mjs';
import catalog from '../tool-catalog.json' with { type: 'json' };

const HAND_TOOL_NAMES = [
  'atc-stack.status',
  'atc-flags.evaluate',
  'atc-geo.ip.lookup',
  'atc-media.files.get',
  'atc-notify.messages.list',
  'atc-notify.messages.create',
  'atc-notify.messages.get',
  'atc-shortlink.links.create',
  'atc-ratelimit.check',
  'atc-search.query',
];
// Every other tool is named after the operation it calls, exactly as tool-policy.mjs lists it.
const EXPECTED_TOOL_NAMES = [...HAND_TOOL_NAMES, ...Object.values(POLICY).flatMap((p) => p.tools).filter((id) => !HAND_WRITTEN_OPERATIONS.has(id))].sort();
const EXPECTED_COUNT = 193;

test('exposed tools are exactly the hand-written ones plus the policy\'s operations (count pinned)', () => {
  const actual = TOOLS.map((t) => t.name).sort();
  assert.deepEqual(actual, EXPECTED_TOOL_NAMES, 'the exposed tool set changed -- change tool-policy.mjs and regenerate deliberately, not accidentally');
  assert.equal(actual.length, EXPECTED_COUNT, 'tool count changed -- update EXPECTED_COUNT deliberately');
});

test('tool names are globally unique', () => {
  const names = TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
});

test('every tool has a non-empty description, an inputSchema object, and annotations', () => {
  for (const t of TOOLS) {
    assert.ok(t.description && t.description.length > 20, `${t.name}: description too short/missing`);
    assert.equal(typeof t.inputSchema, 'object');
    assert.ok(t.annotations && typeof t.annotations.readOnlyHint === 'boolean', `${t.name}: missing readOnlyHint annotation`);
  }
});

test('no tool is destructive: destructiveHint is false everywhere and no name is a delete/purge/refund/cancel/restore/revoke/rotate/reset', () => {
  for (const t of TOOLS) {
    assert.equal(t.annotations.destructiveHint, false, `${t.name} must declare destructiveHint:false`);
    assert.doesNotMatch(t.name, /\.(delete|purge|clear|refund|cancel|restore|revoke|rotate|reset|redrive)/i, `${t.name} looks destructive`);
  }
});

test('read-only annotation matches the operation: GET operations are read-only; writes are POST/PUT/PATCH and never DESTRUCTIVE or HIGH_RISK in the catalog', () => {
  const byId = new Map(catalog.entries.map((e) => [e.operationId, e]));
  for (const t of TOOLS) {
    if (t.name === 'atc-stack.status') continue;
    for (const id of t.operations) {
      const e = /** @type {any} */ (byId.get(id));
      assert.ok(e, `${t.name}: ${id} is not in the catalog`);
      if (e.method === 'GET') assert.equal(t.annotations.readOnlyHint, true, `${t.name} reads (${e.method}) and must be readOnlyHint:true`);
      assert.notEqual(e.method, 'DELETE', `${t.name} calls a DELETE`);
      if (!t.annotations.readOnlyHint) {
        assert.ok(!e.flags.includes('DESTRUCTIVE') && !e.flags.includes('HIGH_RISK'), `${t.name} writes and is flagged ${e.flags.join(',')}`);
      }
    }
  }
  const ratelimit = TOOLS.find((t) => t.name === 'atc-ratelimit.check');
  assert.equal(ratelimit?.annotations.readOnlyHint, true, 'the rate-limit check is a peek');
});

test('atc-auth is read-only and filtered; atc-console has no business tool', () => {
  const auth = TOOLS.filter((t) => t.name.startsWith('atc-auth.'));
  assert.deepEqual(auth.map((t) => t.name).sort(), ['atc-auth.events.list', 'atc-auth.sessions.list', 'atc-auth.users.get', 'atc-auth.users.list']);
  for (const t of auth) assert.equal(t.annotations.readOnlyHint, true, t.name);
  assert.ok(!TOOLS.some((t) => t.name.startsWith('atc-console.')));
  assert.deepEqual(withoutSecrets({ user: { id: 'u1', passwordHash: 'x', totpSecret: 'y', passwordChangedAt: 't', sessions: [{ id: 's', refreshTokenHash: 'z', recoveryCodes: ['a'] }] } }),
    { user: { id: 'u1', passwordChangedAt: 't', sessions: [{ id: 's' }] } });
});

test('payments create requires an idempotency key; render always stores and never returns bytes', () => {
  const pay = TOOLS.find((t) => t.name === 'atc-payments.payments.create');
  assert.equal(z.object(/** @type {any} */ (pay).inputSchema).safeParse({ amount: 100, currency: 'eur' }).success, false);
  assert.equal(z.object(/** @type {any} */ (pay).inputSchema).safeParse({ amount: 100, currency: 'eur', idempotencyKey: 'order-1-pay' }).success, true);
  // Off-session charges and manual capture move or hold money without a browser step: never through the tool.
  for (const k of ['customerId', 'paymentMethodId', 'capture']) assert.ok(pay && !(k in pay.inputSchema), `${k} must not be a tool input`);
  assert.equal(z.object(/** @type {any} */ (pay).inputSchema).strict().safeParse({ amount: 100, currency: 'eur', idempotencyKey: 'order-1-pay', paymentMethodId: 'pm_abcdefgh' }).success, false);
  const render = TOOLS.find((t) => t.name === 'atc-render.render.create');
  assert.ok(render && !('store' in render.inputSchema));
});

test('ratelimit policy patch cannot change the algorithm; shortlink patch and create never take a domain or a password', () => {
  const get = (/** @type {string} */ n) => TOOLS.find((t) => t.name === n);
  const rl = get('atc-ratelimit.policies.patch');
  assert.ok(rl && !('algorithm' in rl.inputSchema) && 'capacity' in rl.inputSchema);
  const patch = get('atc-shortlink.links.patch');
  for (const k of ['domain', 'password']) assert.ok(patch && !(k in patch.inputSchema), `links.patch must not take ${k}`);
  assert.ok(patch && 'utm' in patch.inputSchema && 'targets' in patch.inputSchema);
  const create = get('atc-shortlink.links.create');
  for (const k of ['domain', 'password']) assert.ok(create && !(k in create.inputSchema), `links.create must not take ${k}`);
  // links.batch items carry password, domain and webhookUrl; omit cannot reach nested items, so the whole tool stays out.
  for (const id of ['atc-ratelimit.subjects.resetMany', 'atc-ratelimit.blocks.delete', 'atc-ratelimit.blocks.set', 'atc-shortlink.links.exportClicks', 'atc-shortlink.links.batch']) {
    assert.ok(!TOOLS.some((t) => t.operations.includes(id)), `${id} must stay excluded`);
  }
});

test('every tool\'s inputSchema is a valid zod raw shape that rejects an obviously malformed input', () => {
  for (const t of TOOLS) {
    const schema = z.object(t.inputSchema);
    // An empty object is invalid for every tool that has at least one required field; tools with
    // zero required fields (atc-stack.status) must accept it.
    const result = schema.safeParse({});
    const hasRequiredField = Object.values(t.inputSchema).some((s) => !s.isOptional());
    if (hasRequiredField) assert.equal(result.success, false, `${t.name}: empty input should be rejected (it has required fields)`);
    else assert.equal(result.success, true, `${t.name}: has no required fields, empty input should be accepted`);
  }
});

/** Writes that leave the platform: mail, external URLs, Stripe. Kept in step with tools.generate.mjs OPEN_WORLD and the hand-written notify tool. */
const OPEN_WORLD_WRITES = [
  'atc-notify.messages.create',
  'atc-payments.payments.create', 'atc-payments.payments.sync',
  'atc-webhook-out.events.publish', 'atc-webhook-out.subscriptions.create', 'atc-webhook-out.subscriptions.patch',
  'atc-scheduler.jobs.create', 'atc-scheduler.jobs.patch',
  'atc-status.monitors.upsert',
];

test('every write with an external side effect is annotated openWorldHint:true and says so; no other write is', () => {
  const writes = TOOLS.filter((t) => !t.annotations.readOnlyHint);
  const openWorld = writes.filter((t) => t.annotations.openWorldHint).map((t) => t.name).sort();
  assert.deepEqual(openWorld, [...OPEN_WORLD_WRITES].sort());
  for (const t of writes) {
    if (!t.annotations.openWorldHint) continue;
    assert.match(t.description, /external side effect|email for delivery/i, `${t.name} must say that it reaches outside the platform`);
  }
});

test('v1.40: new read and safe-write tools are exposed; destructive, admin-blocking and outbound-provider operations stay excluded', () => {
  const get = (/** @type {string} */ name) => TOOLS.find((t) => t.name === name);
  for (const id of ['atc-content.keys.history', 'atc-content.comments.list', 'atc-content.reviews.list', 'atc-content.releases.diff', 'atc-content.tm.search', 'atc-export.schedules.list', 'atc-export.schedules.get', 'atc-render.jobs.url']) {
    assert.ok(get(id)?.annotations?.readOnlyHint, `${id} must be a read tool`);
  }
  for (const id of ['atc-content.comments.create', 'atc-content.reviews.assign', 'atc-export.schedules.create', 'atc-export.schedules.update', 'atc-search.indexes.synonyms', 'atc-search.indexes.stopwords']) {
    const t = get(id);
    assert.ok(t && !t.annotations.readOnlyHint && !t.annotations.destructiveHint, `${id} must be a non-destructive write tool`);
  }
  for (const id of ['atc-search.indexes.optimize', 'atc-content.comments.delete', 'atc-content.translations.mt', 'atc-content.translations.import', 'atc-export.schedules.delete', 'atc-render.jobs.cancel', 'atc-render.templates.preview']) {
    assert.ok(!TOOLS.some((t) => t.operations.includes(id)), `${id} must stay excluded`);
  }
  assert.ok(get('atc-export.schedules.create')?.description.includes('deleting is not available'));
});

test('the server registers only what the keys can call: read-only mode lists no write tool', async () => {
  const names = async (/** @type {Record<string, string>} */ env) => {
    const { server } = await buildServer(loadConfig(env));
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'allowlist', version: '0.0.0' });
    await Promise.all([server.connect(near), client.connect(far)]);
    const { tools } = await client.listTools();
    await client.close();
    return tools.map((t) => t.name).sort();
  };
  assert.deepEqual(await names({}), EXPECTED_TOOL_NAMES);
  const readOnly = await names({ STACK_MCP_READ_ONLY: 'true' });
  assert.ok(readOnly.includes('atc-stack.status') && readOnly.includes('atc-flags.flags.list'));
  for (const gone of ['atc-flags.flags.create', 'atc-notify.messages.create', 'atc-notify.outbox.listDead', 'atc-media.files.list', 'atc-ratelimit.check']) assert.ok(!readOnly.includes(gone), `${gone} cannot be called with read-only keys`);
});

test('a tool result carries its data as text too, for clients that hand the model only the text', () => {
  const r = toolResult({ status: 200, data: { items: [{ id: 'a' }] }, requestId: 'req_1' });
  assert.equal(r.content[0].text, 'status 200');
  assert.deepEqual(JSON.parse(r.content[1].text), r.structuredContent);
  assert.deepEqual(r.structuredContent, { status: 200, data: { items: [{ id: 'a' }] }, requestId: 'req_1' });
});
