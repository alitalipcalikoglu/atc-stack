import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { freePort, randomSecret, ServiceProcess, stopAll } from './harness.js';

/**
 * v1.39: a gateway route whose `policy` names a token-bucket policy in a real atc-ratelimit, and whose
 * `headers` rules rewrite the request and the response. A burst up to `capacity` reaches the upstream
 * with the rewritten request headers, the next request is refused at the edge with 429 and never
 * reaches the upstream. Runs only with STACK_INTEGRATION=1.
 */
const shouldRun = Boolean(process.env.STACK_INTEGRATION);
const skip = shouldRun ? false : 'set STACK_INTEGRATION=1 to run (spawns real service processes)';
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** @type {ServiceProcess[]} */ const services = [];
/** @type {import('node:http').Server[]} */ const servers = [];
/** @type {string[]} */ const dirs = [];

after(async () => {
  if (!shouldRun) return;
  await stopAll(services);
  for (const s of servers) await new Promise((res) => s.close(() => res(undefined)));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('a token-bucket policy enforced through the gateway lets the burst reach the upstream with rewritten headers, then refuses with 429', { skip }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'stack-integration-'));
  dirs.push(scratch);
  const gatewayKey = randomSecret();
  const harnessKey = randomSecret();

  const rlPort = await freePort();
  const ratelimit = new ServiceProcess({
    name: 'atc-ratelimit', cwd: join(workspaceRoot, 'atc-ratelimit'), entry: 'src/index.js', port: rlPort,
    env: { PATH: process.env.PATH ?? '', PORT: String(rlPort), HOST: '127.0.0.1', LOG_LEVEL: 'info', DB_PATH: join(scratch, 'ratelimit.db'), RATELIMIT_API_KEYS: `atc-gateway:${gatewayKey}:check,harness:${harnessKey}:readwrite` },
  });
  await ratelimit.start();
  services.push(ratelimit);
  const created = await fetch(`${ratelimit.baseUrl}/v1/policies`, {
    method: 'POST', headers: { authorization: `Bearer ${harnessKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'burst', algorithm: 'token_bucket', capacity: 2, refillPerSec: 0.001 }),
  });
  assert.equal(created.status, 201, await created.text());

  /** @type {Record<string, string | string[] | undefined>[]} */ const seen = [];
  const upstreamPort = await freePort();
  const upstream = createServer((req, res) => {
    if (req.url?.startsWith('/burst')) seen.push(req.headers); // the gateway's own health polling hits the upstream too
    res.writeHead(200, { 'content-type': 'application/json', 'x-upstream-secret': 'internal' });
    res.end(JSON.stringify({ ok: true }));
  });
  servers.push(upstream);
  await new Promise((res, rej) => { upstream.once('error', rej); upstream.listen(upstreamPort, '127.0.0.1', () => res(undefined)); });

  const routesPath = join(scratch, 'routes.json');
  writeFileSync(routesPath, JSON.stringify({
    routes: [{
      id: 'burst', pathPrefix: '/burst', upstreams: [`http://127.0.0.1:${upstreamPort}`],
      policy: { name: 'burst', subject: 'ip', failOpen: false },
      headers: { request: { set: { 'x-edge': 'stack' }, remove: ['x-internal'] }, response: { set: { 'x-served-by': 'edge' }, remove: ['x-upstream-secret'] } },
    }],
  }));
  const gwPort = await freePort();
  const gateway = new ServiceProcess({
    name: 'atc-gateway', cwd: join(workspaceRoot, 'atc-gateway'), entry: 'src/index.js', port: gwPort,
    env: { PATH: process.env.PATH ?? '', PORT: String(gwPort), HOST: '127.0.0.1', LOG_LEVEL: 'info', ROUTES_FILE: routesPath, TRUST_PROXY_HOPS: '0', METRICS_TOKEN: randomSecret(), DATA_DIR: join(scratch, 'gateway-data'), RATELIMIT_URL: ratelimit.baseUrl, RATELIMIT_API_KEY: gatewayKey },
  });
  await gateway.start();
  services.push(gateway);

  for (let i = 0; i < 2; i++) {
    const res = await fetch(`${gateway.baseUrl}/burst`, { headers: { 'x-internal': 'leak' } });
    assert.equal(res.status, 200, await res.text());
    assert.equal(res.headers.get('x-served-by'), 'edge', 'response rule set the header');
    assert.equal(res.headers.get('x-upstream-secret'), null, 'response rule removed the upstream header');
  }
  assert.equal(seen.length, 2);
  for (const h of seen) {
    assert.equal(h['x-edge'], 'stack', 'request rule set the header');
    assert.equal(h['x-internal'], undefined, 'request rule removed the client header');
  }

  const denied = await fetch(`${gateway.baseUrl}/burst`);
  assert.equal(denied.status, 429, await denied.text());
  assert.ok(Number(denied.headers.get('retry-after')) > 0, 'the refusal carries Retry-After');
  assert.equal(seen.length, 2, 'the refused request never reached the upstream');
});
