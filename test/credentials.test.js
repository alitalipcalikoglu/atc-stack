import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Credentials } from '../src/credentials.js';
import { EnvFile } from '../src/env-file.js';
import { SERVICES } from '../src/manifest.js';

const hex = (/** @type {string} */ c) => c.repeat(64);

/** Both configurations as `.env` text per service. @param {Record<string, string>} saved @param {Record<string, string>} live */
const of = (saved, live) => new Credentials({ saved: (n) => saved[n.replace('/.env', '')] ?? null, live: (n) => live[n.replace('/.env', '')] ?? null });
/** One variable after a merge. @param {Credentials} c @param {'keep'|'old'} mode @param {string} id @param {string} name @param {boolean} [anchorsKept] */
const merged = (c, mode, id, name, anchorsKept = false) => {
  const m = c.merge(mode, { anchorsKept });
  return EnvFile.parse(m.texts.get(`${id}/.env`) ?? c.saved(`${id}/.env`) ?? '').get(name);
};

test('what setup of the newer release writes is no difference and does not go into the older configuration', () => {
  const c = of(
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:write\nADMIN_KEYS=atc-console`, 'atc-scheduler': `TARGET_KEYS=atc-geo:${hex('b')}`, 'atc-status': 'ALERT_HOOK_SECRET=\nPOLL_MS=1' },
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:readwrite:enduser,atc-render:${hex('c')}:readwrite\nADMIN_KEYS=atc-console,atc-render`, 'atc-scheduler': `TARGET_KEYS=atc-geo:${hex('b')},atc-render:${hex('d')}`, 'atc-status': `ALERT_HOOK_SECRET=${hex('e')}\nPOLL_MS=2` },
  );
  assert.deepEqual(c.differences(), { access: [], data: [] });
  assert.equal(c.merge('keep', { anchorsKept: false }).texts.size, 0);
});

test('differences: replaced, removed, expiring, narrowed and added keys, and lists of names', () => {
  const c = of(
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:write,shop:${hex('b')}:admin,blog:${hex('c')}:read\nADMIN_KEYS=shop,atc-console\nSIGNING_SECRET=${hex('d')}`, 'atc-geo': `GEO_API_KEYS=atc-gateway:${hex('e')}:read` },
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:write@2027-01-31,shop:${hex('b')}:read,new:${hex('f')}:read\nADMIN_KEYS=atc-console\nSIGNING_SECRET=${hex('1')}\nSIGNING_SECRET_PREVIOUS=${hex('d')}`, 'atc-geo': `GEO_API_KEYS=atc-gateway:${hex('2')}:read` },
  );
  const { access, data } = c.differences();
  assert.deepEqual([access.sort(), data], [[
    'atc-geo: key "atc-gateway" was replaced', 'atc-media: ADMIN_KEYS', 'atc-media: SIGNING_SECRET', 'atc-media: SIGNING_SECRET_PREVIOUS',
    'atc-media: key "atc-gateway" got another expiry', 'atc-media: key "blog" was removed', 'atc-media: key "new" was added', 'atc-media: key "shop" got other rights',
  ], []]);
  assert.equal(merged(c, 'keep', 'atc-media', 'MEDIA_API_KEYS'), `atc-gateway:${hex('a')}:write@2027-01-31,shop:${hex('b')}:read,new:${hex('f')}:read`);
  assert.equal(merged(c, 'keep', 'atc-media', 'ADMIN_KEYS'), 'atc-console');
  assert.equal(merged(c, 'keep', 'atc-media', 'SIGNING_SECRET_PREVIOUS'), hex('d'));
  assert.equal(c.merge('old', { anchorsKept: false }).texts.size, 0);
});

test('keys that protect stored data follow it, unless the current ones read it too', () => {
  const swapped = of({ 'atc-auth': `MFA_SECRETS_KEY=${hex('a')}`, 'atc-console': `SECRETS_KEY=${hex('b')}` }, { 'atc-auth': `MFA_SECRETS_KEY=${hex('c')}`, 'atc-console': `SECRETS_KEY=${hex('d')}` });
  assert.deepEqual(swapped.differences(), { access: [], data: ['atc-auth: MFA_SECRETS_KEY', 'atc-console: SECRETS_KEY'] });
  assert.equal(merged(swapped, 'keep', 'atc-auth', 'MFA_SECRETS_KEY'), hex('a'));
  assert.equal(merged(swapped, 'keep', 'atc-console', 'SECRETS_KEY'), hex('b'));
  assert.deepEqual(swapped.merge('keep', { anchorsKept: false }).replacedData, ['atc-auth: MFA_SECRETS_KEY', 'atc-console: SECRETS_KEY']);

  const rotated = of({ 'atc-console': `SECRETS_KEY=${hex('b')}` }, { 'atc-console': `SECRETS_KEY=${hex('d')}\nSECRETS_PREVIOUS_KEY=${hex('b')}` });
  assert.equal(merged(rotated, 'keep', 'atc-console', 'SECRETS_KEY'), hex('d'));
  assert.equal(merged(rotated, 'keep', 'atc-console', 'SECRETS_PREVIOUS_KEY'), hex('b'));
  assert.deepEqual(rotated.merge('keep', { anchorsKept: false }).replacedData, []);
  assert.equal(merged(rotated, 'old', 'atc-console', 'SECRETS_KEY'), hex('b'));

  const paths = of({ 'atc-audit': 'ANCHOR_PRIVATE_KEY_PATH=./keys/a.pem' }, { 'atc-audit': 'ANCHOR_PRIVATE_KEY_PATH=./keys/b.pem\nANCHOR_PREVIOUS_PUBLIC_KEY_PATH=./keys/a.pub' });
  assert.equal(merged(paths, 'keep', 'atc-audit', 'ANCHOR_PRIVATE_KEY_PATH', true), './keys/b.pem');
  assert.equal(merged(paths, 'keep', 'atc-audit', 'ANCHOR_PRIVATE_KEY_PATH', false), './keys/a.pem');
});

test('backup keys: every key that opens an existing backup stays, whichever credentials are chosen', () => {
  const c = of({ 'atc-backup': `BACKUP_KEYS=k1:${hex('a')}` }, { 'atc-backup': `BACKUP_KEYS=k1:${hex('a')},k2:${hex('b')}\nBACKUP_ACTIVE_KEY=k2` });
  for (const [mode, active] of /** @type {['keep'|'old', string][]} */ ([['keep', 'k2'], ['old', 'k1']])) {
    assert.equal(merged(c, mode, 'atc-backup', 'BACKUP_KEYS'), `k1:${hex('a')},k2:${hex('b')}`);
    assert.equal(merged(c, mode, 'atc-backup', 'BACKUP_ACTIVE_KEY'), active);
  }
  const clash = of({ 'atc-backup': `BACKUP_KEYS=k1:${hex('a')}` }, { 'atc-backup': `BACKUP_KEYS=k1:${hex('b')}` });
  assert.match(clash.merge('keep', { anchorsKept: false }).problems[0], /same id "k1"/);
});

test('fitsAnchors: only the public half of that very key', () => {
  const pair = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const [a, b] = [pair(), pair()];
  assert.equal(Credentials.fitsAnchors(a.privateKey, a.publicKey), true);
  assert.equal(Credentials.fitsAnchors(a.privateKey, b.publicKey), false);
  assert.equal(Credentials.fitsAnchors(a.privateKey, null), false);
  assert.equal(Credentials.fitsAnchors('broken', a.publicKey), false);
});

test('every variable of a service that sounds like a credential is one, or is stated here not to be', { skip: !existsSync(join(import.meta.dirname, '..', '..', 'atc-auth', '.env.example')) }, () => {
  const settings = /_(SEC|MIN|DAYS|HOURS|MS|MAX|LIMIT|LENGTH|BYTES|CHECK|URL|HISTORY|HOSTS|PRIVATE|PASSWORDLESS|NAMESPACE|TEMPLATE)$/;
  /** @type {string[]} */ const unknown = [];
  for (const s of SERVICES) {
    const text = readFileSync(join(import.meta.dirname, '..', '..', s.id, '.env.example'), 'utf8');
    for (const [, name] of text.matchAll(/^#?\s?([A-Z][A-Z0-9_]*)=/gm)) {
      if (/SECRET|TOKEN|KEY|PASS|CREDENTIAL/.test(name) && !settings.test(name) && !Credentials.is(name) && !Credentials.OTHER.includes(name)) unknown.push(`${s.id}: ${name}`);
    }
  }
  assert.deepEqual(unknown, []);
});
