import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { McpConfig } from '../src/mcp-config.js';
import { SERVICES } from '../src/manifest.js';

/**
 * No tool may be exposed that the `atc-mcp` key cannot call. The role a route needs is read from the
 * owning service's own route declarations (`api.get('/x', { ...admin, …`), checked against the
 * spec's `x-required-role` where it has one.
 */

const WORKSPACE = join(import.meta.dirname, '..', '..');
const present = SERVICES.every((s) => existsSync(join(WORKSPACE, s.id, 'openapi.yaml')));
const skip = !present && 'sibling repositories are not checked out';

/** The platform's role lattice (core `ApiKeyAuth.GRANTS` and the services' own `publish`/`check`); `any` = every valid key. */
const GRANTS = /** @type {Record<string, string[]>} */ ({
  any: ['read', 'write', 'readwrite', 'admin'],
  read: ['read', 'readwrite', 'admin'],
  write: ['write', 'readwrite', 'admin'],
  publish: ['publish', 'write', 'readwrite', 'admin'],
  check: ['check', 'readwrite', 'admin'],
  admin: ['admin'],
});

class RouteRoles {
  /** @type {Map<string, Map<string, string>>} */
  #cache = new Map();

  /** Role the operation's route requires. @param {string} operation */
  of(operation) {
    const service = operation.slice(0, operation.indexOf('.'));
    let roles = this.#cache.get(service);
    if (!roles) this.#cache.set(service, roles = RouteRoles.#load(service));
    const role = roles.get(operation);
    assert.ok(role, `${operation}: no route declaration found in ${service}; teach this test how ${service} declares it`);
    return role;
  }

  /** @param {string} service */
  static #load(service) {
    const root = join(WORKSPACE, service);
    const spec = parse(readFileSync(join(root, 'openapi.yaml'), 'utf8'));
    const http = join(root, 'src', 'http');
    const files = existsSync(http) ? readdirSync(http).filter((f) => f.endsWith('.js')).map((f) => join(http, f)) : [];
    if (existsSync(join(root, 'src', 'app.js'))) files.push(join(root, 'src', 'app.js'));
    /** @type {Map<string, string>} */
    const declared = new Map();
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const starts = [...text.matchAll(/\.(get|post|put|patch|delete)\('(\/[^']*)'/g)];
      starts.forEach((m, i) => {
        // The options of one declaration: up to its handler, or the next declaration.
        const rest = text.slice(m.index + m[0].length, starts[i + 1]?.index);
        const [options] = rest.split(/\basync\b|this\.#\w+\);/);
        const named = /(?:\.\.\.|,\s*)(read|write|admin|publish|check)\b\s*(?=[,}\])])|require\('(\w+)'|#need(\w+)/.exec(options);
        const role = named ? (named[1] ?? named[2] ?? named[3]).toLowerCase() : 'any';
        const key = `${m[1]} ${m[2].replace(/:(\w+)/g, '{}')}`;
        if (!declared.has(key)) declared.set(key, role);
      });
    }
    /** @type {Map<string, string>} */
    const out = new Map();
    for (const [path, item] of Object.entries(/** @type {Record<string, any>} */ (spec.paths))) {
      for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
        const op = item[method];
        if (!op) continue;
        const plain = path.replace(/\{\w+\}/g, '{}');
        const role = declared.get(`${method} ${plain.replace(/^\/v1(?=\/)/, '')}`) ?? declared.get(`${method} ${plain}`);
        if (!role) continue;
        const stated = op['x-required-role'];
        if (stated) assert.equal(role === 'any' ? 'read' : role, stated, `${op.operationId}: the route and x-required-role disagree`);
        out.set(op.operationId, role);
      }
    }
    return out;
  }
}

/** atc-payments lets a `write` key read too (its `ApiKeyAuth.GRANTS`). */
const SERVICE_GRANTS = /** @type {Record<string, Record<string, string[]>>} */ ({ 'atc-payments': { read: ['read', 'write', 'readwrite', 'admin'] } });

/** Whether the atc-mcp key on `service` may call a route needing `role`; `undefined` = role-less key (`readwrite`), `null` = no key. */
function callable(/** @type {string} */ operation, /** @type {string} */ role, /** @type {'full'|'read'} */ mode) {
  const service = operation.slice(0, operation.indexOf('.'));
  const keyRole = McpConfig.ROLES[service][mode];
  return keyRole !== null && (SERVICE_GRANTS[service]?.[role] ?? GRANTS[role]).includes(keyRole ?? 'readwrite');
}

/** @returns {Promise<{ all: any[], readOnly: any[] }>} */
async function exposed() {
  const index = await import(pathToFileURL(join(import.meta.dirname, '..', 'mcp', 'src', 'tools', 'index.mjs')).href);
  const business = (/** @type {any[]} */ tools) => tools.filter((t) => t.name !== 'atc-stack.status');
  return { all: business(index.ToolSet.for({ readOnly: false })), readOnly: business(index.ToolSet.for({ readOnly: true })) };
}

test('every exposed MCP tool is callable with the role the stack issues to atc-mcp', { skip }, async () => {
  const roles = new RouteRoles();
  const denied = [];
  for (const tool of (await exposed()).all) {
    for (const operation of tool.operations) {
      if (!callable(operation, roles.of(operation), 'full')) denied.push(`${operation} needs ${roles.of(operation)}`);
    }
  }
  assert.deepEqual(denied, []);
});

test('read-only mode exposes no write tool and no read the read key cannot call, and hides nothing else', { skip }, async () => {
  const roles = new RouteRoles();
  const { all, readOnly } = await exposed();
  const callableReads = all.filter((t) => t.annotations.readOnlyHint
    && t.operations.every((/** @type {string} */ op) => callable(op, roles.of(op), 'read')));
  assert.deepEqual(readOnly.map((t) => t.name).sort(), callableReads.map((t) => t.name).sort());
});

test('the route-role reader tells admin routes from others', { skip }, () => {
  const roles = new RouteRoles();
  assert.equal(roles.of('atc-media.outbox.listDead'), 'admin');
  assert.equal(roles.of('atc-media.quarantine.list'), 'admin');
  assert.equal(roles.of('atc-notify.outbox.listDead'), 'admin');
  assert.equal(roles.of('atc-search.indexes.integrity'), 'admin');
  assert.equal(roles.of('atc-media.files.list'), 'read');
  assert.equal(roles.of('atc-notify.messages.create'), 'write');
  assert.equal(roles.of('atc-ratelimit.check'), 'check');
});
