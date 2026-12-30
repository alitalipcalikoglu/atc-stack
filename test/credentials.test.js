import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Credentials } from '../src/credentials.js';
import { EnvFile } from '../src/env-file.js';
import { SERVICES } from '../src/manifest.js';
import { SetupContext } from '../src/setup-context.js';
import { WorkspaceFixture } from './fixtures/workspace.js';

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
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:write:enduser\nADMIN_KEYS=atc-console`, 'atc-scheduler': `TARGET_KEYS=atc-geo:${hex('b')}`, 'atc-status': 'ALERT_HOOK_SECRET=\nPOLL_MS=1' },
    { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:readwrite:enduser,atc-render:${hex('c')}:readwrite\nADMIN_KEYS=atc-console,atc-render`, 'atc-scheduler': `TARGET_KEYS=atc-geo:${hex('b')},atc-render:${hex('d')}`, 'atc-status': `ALERT_HOOK_SECRET=${hex('e')}\nPOLL_MS=2` },
  );
  assert.deepEqual(c.differences(), { access: [], data: [], wider: ['atc-media: key "atc-gateway" got wider rights'] });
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
    'atc-media: key "atc-gateway" got another expiry', 'atc-media: key "blog" was removed', 'atc-media: key "new" was added', 'atc-media: key "shop" got narrower or other rights',
  ], []]);
  assert.equal(merged(c, 'keep', 'atc-media', 'MEDIA_API_KEYS'), `atc-gateway:${hex('a')}:write@2027-01-31,shop:${hex('b')}:read,new:${hex('f')}:read`);
  assert.equal(merged(c, 'keep', 'atc-media', 'ADMIN_KEYS'), 'atc-console');
  assert.equal(merged(c, 'keep', 'atc-media', 'SIGNING_SECRET_PREVIOUS'), hex('d'));
  assert.equal(c.merge('old', { anchorsKept: false }).texts.size, 0);
});

test('keys that protect stored data follow it, unless the current ones read it too', () => {
  const swapped = of({ 'atc-auth': `MFA_SECRETS_KEY=${hex('a')}`, 'atc-console': `SECRETS_KEY=${hex('b')}` }, { 'atc-auth': `MFA_SECRETS_KEY=${hex('c')}`, 'atc-console': `SECRETS_KEY=${hex('d')}` });
  assert.deepEqual(swapped.differences(), { access: [], wider: [], data: ['atc-auth: MFA_SECRETS_KEY', 'atc-console: SECRETS_KEY'] });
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

test('rights: a key never comes back with more than it has now', () => {
  /** issuer, saved rights, rights now, what a rollback writes, how it is reported */
  const rows = /** @type {[string, string, string, string, 'access'|'wider'|null][]} */ ([
    ['atc-geo', 'readwrite', 'readwrite', 'readwrite', null],
    ['atc-geo', '', 'readwrite', '', null], // the default role, written out
    ['atc-geo', 'read', 'admin', 'read', 'wider'],
    ['atc-geo', 'admin', 'read', 'read', 'access'],
    ['atc-geo', '', 'read', 'read', 'access'],
    ['atc-geo', 'read', 'write', 'write', 'access'], // neither contains the other
    ['atc-webhook-out', 'publish', 'write', 'publish', 'wider'],
    ['atc-webhook-out', 'publish', 'read', 'read', 'access'],
    ['atc-ratelimit', 'check', 'readwrite', 'check', 'wider'],
    ['atc-ratelimit', 'check', 'write', 'write', 'access'],
    ['atc-content', 'read:a+b', 'read:a', 'read:a', 'access'],
    ['atc-content', 'read:a', 'read:a+b', 'read:a', 'wider'],
    ['atc-content', 'read', 'read:a', 'read:a', 'access'], // no list: everything
    ['atc-content', 'read:a', 'read', 'read:a', 'wider'],
    ['atc-content', 'admin:a', 'read:a+b', 'read:a+b', 'access'], // role down, scope up
    ['atc-content', 'read:a+b', 'admin:a', 'admin:a', 'access'], // role up, scope down
    ['atc-media', 'readwrite', 'readwrite:enduser', 'readwrite:enduser', 'access'], // the flag limits
    ['atc-media', 'readwrite:enduser', 'readwrite', 'readwrite:enduser', 'wider'],
    ['atc-auth', 'readwrite:proxy', 'readwrite', 'readwrite', 'access'], // the flag adds
    ['atc-auth', 'readwrite', 'readwrite:proxy', 'readwrite', 'wider'],
    ['atc-auth', 'readwrite', 'readwrite:later', 'readwrite:later', 'access'], // unknown: could do either
    ['atc-auth', 'readwrite:later', 'readwrite', 'readwrite', 'access'],
    ['atc-geo', 'later', 'read', 'read', 'access'],
  ]);
  for (const [issuer, before, now, written, reported] of rows) {
    const name = /** @type {string} */ (SetupContext.service(issuer).keysVar);
    const entry = (/** @type {string} */ rights) => `atc-gateway:${hex('a')}${rights && `:${rights}`}`;
    const c = of({ [issuer]: `${name}=${entry(before)}` }, { [issuer]: `${name}=${entry(now)}` });
    const row = `${issuer} ${before || '-'} -> ${now}`;
    const found = c.differences();
    assert.deepEqual([found.access.length, found.wider.length], [Number(reported === 'access'), Number(reported === 'wider')], row);
    assert.equal(merged(c, 'keep', issuer, name), entry(written), row);
    assert.equal(c.merge('keep', { anchorsKept: false }).notes.length, Number(reported === 'access'), `${row}: said`);
  }
});

test('rights on the holding side: names, limits and the read-only MCP server', () => {
  const mcpText = (/** @type {Record<string, string>} */ env) => ({ 'atc-stack/mcp.env': Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(''), 'atc-stack/.mcp.json': `${JSON.stringify({ mcpServers: { 'atc-stack': { env } } }, null, 2)}\n` });
  const saved = {
    'atc-gateway': 'CONTENT_PUBLIC_NAMESPACES=public,press', 'atc-geo': `GEO_API_KEYS=atc-mcp:${hex('a')}:readwrite`,
    'atc-media': `MEDIA_API_KEYS=atc-mcp:${hex('b')},shop:${hex('c')},app:${hex('d')}\nKEY_QUOTA_BYTES=shop:5,app:9`,
    ...mcpText({ STACK_MCP_READ_ONLY: 'false', STACK_MCP_GEO_API_KEY: hex('a'), STACK_MCP_MEDIA_API_KEY: hex('b') }),
  };
  const live = {
    'atc-gateway': 'CONTENT_PUBLIC_NAMESPACES=public', 'atc-geo': `GEO_API_KEYS=atc-mcp:${hex('e')}:read`,
    'atc-media': `MEDIA_API_KEYS=app:${hex('d')}\nKEY_QUOTA_BYTES=app:3`,
    ...mcpText({ STACK_MCP_READ_ONLY: 'true', STACK_MCP_GEO_API_KEY: hex('e') }),
  };
  const c = of(saved, live);
  assert.deepEqual(c.differences().access, ['atc-gateway: CONTENT_PUBLIC_NAMESPACES', 'atc-geo: key "atc-mcp" was replaced', 'atc-geo: key "atc-mcp" got narrower or other rights', 'atc-media: key "atc-mcp" was removed', 'atc-media: key "shop" was removed', 'atc-stack: STACK_MCP_READ_ONLY'].sort((a, b) => SERVICES.findIndex((s) => a.startsWith(`${s.id}:`)) - SERVICES.findIndex((s) => b.startsWith(`${s.id}:`))).sort((a, b) => Number(a.startsWith('atc-stack')) - Number(b.startsWith('atc-stack'))));
  assert.equal(merged(c, 'keep', 'atc-gateway', 'CONTENT_PUBLIC_NAMESPACES'), 'public');
  assert.equal(merged(c, 'keep', 'atc-geo', 'GEO_API_KEYS'), `atc-mcp:${hex('e')}:read`);
  assert.equal(merged(c, 'keep', 'atc-media', 'KEY_QUOTA_BYTES'), 'app:3', 'no limit for a key that is gone, the current one for the other');
  const { texts } = c.merge('keep', { anchorsKept: false });
  const want = { STACK_MCP_READ_ONLY: 'true', STACK_MCP_GEO_API_KEY: hex('e') };
  assert.deepEqual({ ...EnvFile.parse(/** @type {string} */ (texts.get('atc-stack/mcp.env'))).toObject() }, want);
  assert.deepEqual(JSON.parse(/** @type {string} */ (texts.get('atc-stack/.mcp.json'))).mcpServers['atc-stack'].env, want);
  // The other way round the older, read-only server comes back: that takes rights away.
  const back = of(live, saved).merge('keep', { anchorsKept: false }).texts;
  assert.equal(EnvFile.parse(back.get('atc-stack/mcp.env') ?? live['atc-stack/mcp.env']).get('STACK_MCP_READ_ONLY'), 'true');
});

test('every key setup issues belongs to a holder known to be the stack\'s own', async () => {
  const base = mkdtempSync(join(tmpdir(), 'atc-credentials-'));
  try {
    const { stack } = WorkspaceFixture.create(base);
    await stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
    stack.mcpConfig({ readOnly: false });
    const holders = [...new Set(stack.listKeys().map((k) => k.holder))];
    assert.ok(holders.length > 10);
    assert.deepEqual(holders.filter((h) => !Credentials.isStackHolder(h)), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
