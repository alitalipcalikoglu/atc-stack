import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ProxyList } from '../src/proxy-list.js';

const shared = join(import.meta.dirname, '..', '..', 'atc-service-core', 'test', 'fixtures', 'proxy-cases.json');

test('accepts and refuses exactly the lists of the services\' own case table', { skip: !existsSync(shared) && 'sibling repositories are not checked out' }, () => {
  const { valid, invalid } = JSON.parse(readFileSync(shared, 'utf8')).lists;
  assert.ok(valid.length > 3 && invalid.length > 10);
  for (const [list, canonical] of valid) {
    const { entries, error } = ProxyList.parse(list.join(', '));
    assert.equal(error, null, list.join());
    assert.deepEqual([...new Set(entries.map((e) => (e.prefix === (e.family === 4 ? 32 : 128) ? e.address : `${e.address}/${e.prefix}`)))], canonical);
  }
  for (const text of invalid) assert.match(ProxyList.parse(`127.0.0.1,${text}`).error ?? 'accepted', new RegExp(`^"${text.replace(/[.*/]/g, '\\$&')}"`), text);
});

test('risks: container bridges and ranges clients live in, not single proxies, loopback or a CDN\'s ranges', () => {
  const bridges = ['172.17.0.1', '172.30.0.1', 'fd00:1::1'];
  for (const fine of ['', '127.0.0.1,::1', '127.0.0.0/8', '10.0.0.5', '192.168.1.0/24', '104.16.0.0/13', '2606:4700::/32', '172.30.0.10', 'fd00:2::/64']) assert.deepEqual(ProxyList.risks(fine, bridges), [], fine);
  for (const bridge of ['172.17.0.1', '172.16.0.0/12', '172.30.0.0/24', '::ffff:172.17.0.1', 'fd00:1::/64']) assert.match(ProxyList.risks(bridge, bridges).join(), /holds the container bridge/, bridge);
  for (const wide of ['10.0.0.0/8', '192.168.0.0/16', '100.64.0.0/10', '52.0.0.0/8', 'fc00:2::/32']) assert.match(ProxyList.risks(wide, bridges).join(), /is a wide range/, wide);
});
