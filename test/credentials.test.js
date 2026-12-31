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

/**
 * The configuration before the upgrade, as the upgrade left it, and now; `.env` text per service.
 * @param {Record<string, string>} saved @param {Record<string, string>} written @param {Record<string, string>} live @param {string[]} [edited]
 */
const of = (saved, written, live, edited) => {
  const [a, b, c] = [saved, written, live].map((t) => (/** @type {string} */ n) => t[n.replace('/.env', '')] ?? null);
  return new Credentials({ saved: a, written: b, live: c, edited });
};
/** One variable after a merge. @param {Credentials} c @param {string} id @param {string} name @param {{ anchorsKept?: boolean, dataBack?: boolean }} [o] */
const merged = (c, id, name, { anchorsKept = false, dataBack = false } = {}) =>
  EnvFile.parse(c.merge({ anchorsKept, dataBack }).texts.get(`${id}/.env`) ?? c.live(`${id}/.env`) ?? '').get(name);

test('without a change since, the older configuration is back as it was', () => {
  const saved = { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:write:enduser\nADMIN_KEYS=atc-console\nTRUST_PROXY_HOPS=1\nHOST=127.0.0.1`, 'atc-status': 'ALERT_HOOK_SECRET=\nPOLL_MS=1' };
  const written = { 'atc-media': `MEDIA_API_KEYS=atc-gateway:${hex('a')}:readwrite:enduser,atc-render:${hex('c')}:readwrite\nADMIN_KEYS=atc-console,atc-render\nHOST=127.0.0.1\nTRUSTED_PROXIES=127.0.0.1`, 'atc-status': `ALERT_HOOK_SECRET=${hex('e')}\nPOLL_MS=2` };
  const { texts, ...rest } = of(saved, written, written).merge({ anchorsKept: false, dataBack: false });
  for (const id of /** @type {('atc-media'|'atc-status')[]} */ (['atc-media', 'atc-status'])) assert.deepEqual({ ...EnvFile.parse(/** @type {string} */ (texts.get(`${id}/.env`))).toObject() }, { ...EnvFile.parse(saved[id]).toObject() });
  assert.deepEqual(rest, { services: [], unknown: [], data: [], problems: [], notes: [], replacedData: [] });
});

test('what was changed since stays, on both sides and in its own notation', () => {
  const saved = {
    'atc-notify': `NOTIFY_API_KEYS=shop:${hex('a')},blog:${hex('b')}\nKEY_DAILY_LIMIT=shop=500\nDAILY_SEND_LIMIT=100\nMAX_ATTEMPTS=8\nLOCK_TTL_MS=1`,
    'atc-media': `MEDIA_API_KEYS=shop:${hex('c')}:admin,atc-geo:${hex('d')}\nADMIN_KEYS=shop\nKEY_QUOTA_BYTES=shop:9000\nSIGNING_SECRET=${hex('1')}`,
  };
  const written = { ...saved, 'atc-notify': saved['atc-notify'].replace('ATTEMPTS=8', 'ATTEMPTS=16').replace('MS=1', 'MS=2') };
  const live = {
    'atc-notify': `NOTIFY_API_KEYS=shop:${hex('a')}\nKEY_DAILY_LIMIT=shop=5\nDAILY_SEND_LIMIT=10\nMAX_ATTEMPTS=16\nLOCK_TTL_MS=3`,
    'atc-media': `MEDIA_API_KEYS=shop:${hex('c')}:admin,atc-geo:${hex('e')}@2027-01-31\nADMIN_KEYS=\nKEY_QUOTA_BYTES=shop:2000\nSIGNING_SECRET=${hex('2')}\nSIGNING_SECRET_PREVIOUS=${hex('1')}`,
  };
  const c = of(saved, written, live);
  const env = (/** @type {string} */ text) => ({ ...EnvFile.parse(text).toObject() });
  const { texts, unknown } = c.merge({ anchorsKept: false, dataBack: false });
  assert.deepEqual(env(/** @type {string} */ (texts.get('atc-notify/.env'))), { ...env(live['atc-notify']), MAX_ATTEMPTS: '8' }, 'only the default the release moved goes back');
  assert.equal(texts.has('atc-media/.env'), false);
  assert.deepEqual(unknown, [{ id: 'atc-media', name: 'SIGNING_SECRET_PREVIOUS' }], 'set since: the caller asks the older code');
});

test('an edit between two runs of an interrupted upgrade counts as one', () => {
  const [saved, live] = [{ 'atc-geo': 'RATE_LIMIT_MAX=100\nX=1' }, { 'atc-geo': 'RATE_LIMIT_MAX=5\nX=2' }];
  const reader = (/** @type {Record<string, string>} */ t) => (/** @type {string} */ n) => t[n.replace('/.env', '')] ?? null;
  assert.deepEqual(Credentials.edits(reader({ 'atc-geo': 'RATE_LIMIT_MAX=100\nX=2' }), reader(live)), ['atc-geo/.env:RATE_LIMIT_MAX']);
  const c = of(saved, live, live, ['atc-geo/.env:RATE_LIMIT_MAX']);
  assert.deepEqual([merged(c, 'atc-geo', 'RATE_LIMIT_MAX'), merged(c, 'atc-geo', 'X')], ['5', '1']);
});

test('hops counted for one address do not come back for another', () => {
  const c = of({ 'atc-geo': 'HOST=127.0.0.1\nTRUST_PROXY_HOPS=1' }, { 'atc-geo': 'HOST=127.0.0.1' }, { 'atc-geo': 'HOST=0.0.0.0' });
  assert.deepEqual([merged(c, 'atc-geo', 'HOST'), merged(c, 'atc-geo', 'TRUST_PROXY_HOPS')], ['0.0.0.0', undefined]);
});

test('replaced keys that protect stored data are named, and go back only when asked', () => {
  const saved = { 'atc-auth': `MFA_SECRETS_KEY=${hex('a')}`, 'atc-console': `SECRETS_KEY=${hex('b')}` };
  const swapped = of(saved, saved, { 'atc-auth': `MFA_SECRETS_KEY=${hex('c')}`, 'atc-console': `SECRETS_KEY=${hex('d')}` });
  assert.deepEqual(swapped.merge({ anchorsKept: false, dataBack: false }).data, ['atc-auth: MFA_SECRETS_KEY', 'atc-console: SECRETS_KEY']);
  assert.equal(merged(swapped, 'atc-auth', 'MFA_SECRETS_KEY'), hex('c'));
  assert.equal(merged(swapped, 'atc-auth', 'MFA_SECRETS_KEY', { dataBack: true }), hex('a'));
  assert.deepEqual(swapped.merge({ anchorsKept: false, dataBack: true }).replacedData, ['atc-auth: MFA_SECRETS_KEY', 'atc-console: SECRETS_KEY']);

  const rotated = of(saved, saved, { 'atc-auth': saved['atc-auth'], 'atc-console': `SECRETS_KEY=${hex('d')}\nSECRETS_PREVIOUS_KEY=${hex('b')}` });
  assert.deepEqual(rotated.merge({ anchorsKept: false, dataBack: false }).data, []);
  assert.equal(merged(rotated, 'atc-console', 'SECRETS_KEY', { dataBack: true }), hex('d'), 'reads the older data too');

  const old = { 'atc-audit': 'ANCHOR_PRIVATE_KEY_PATH=./keys/a.pem' };
  const paths = of(old, old, { 'atc-audit': 'ANCHOR_PRIVATE_KEY_PATH=./keys/b.pem\nANCHOR_PREVIOUS_PUBLIC_KEY_PATH=./keys/a.pub' });
  assert.equal(merged(paths, 'atc-audit', 'ANCHOR_PRIVATE_KEY_PATH', { anchorsKept: true }), './keys/b.pem');
  assert.equal(merged(paths, 'atc-audit', 'ANCHOR_PRIVATE_KEY_PATH', { dataBack: true }), './keys/a.pem');
});

test('backup keys: every key that opens an existing backup stays, whichever configuration is chosen', () => {
  const saved = { 'atc-backup': `BACKUP_KEYS=k1:${hex('a')}` };
  const c = of(saved, saved, { 'atc-backup': `BACKUP_KEYS=k1:${hex('a')},k2:${hex('b')}\nBACKUP_ACTIVE_KEY=k2` });
  assert.equal(merged(c, 'atc-backup', 'BACKUP_ACTIVE_KEY'), 'k2');
  const old = EnvFile.parse(c.restored().texts.get('atc-backup/.env') ?? '');
  assert.equal(old.get('BACKUP_ACTIVE_KEY'), 'k1');
  for (const keys of [merged(c, 'atc-backup', 'BACKUP_KEYS'), old.get('BACKUP_KEYS')]) assert.equal(keys, `k1:${hex('a')},k2:${hex('b')}`);
  const clash = of(saved, saved, { 'atc-backup': `BACKUP_KEYS=k1:${hex('b')}` });
  for (const { problems } of [clash.merge({ anchorsKept: false, dataBack: false }), clash.restored()]) assert.match(problems[0], /same id "k1"/);
});

test('fitsAnchors: only the public half of that very key', () => {
  const pair = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const [a, b] = [pair(), pair()];
  assert.equal(Credentials.fitsAnchors(a.privateKey, a.publicKey), true);
  assert.equal(Credentials.fitsAnchors(a.privateKey, b.publicKey), false);
  assert.equal(Credentials.fitsAnchors(a.privateKey, `${b.publicKey}${a.publicKey}`), true, 'one of several rotated-out keys');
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

test('rights the upgrade changed go back only where that allows no more than now', () => {
  /** issuer, rights before the upgrade, rights it wrote, rights after the rollback */
  const rows = /** @type {[string, string, string, string][]} */ ([
    ['atc-geo', '', 'readwrite', ''], // the default role, written out
    ['atc-geo', 'read', 'admin', 'read'],
    ['atc-geo', 'admin', 'read', 'read'],
    ['atc-geo', 'read', 'write', 'write'], // neither contains the other
    ['atc-webhook-out', 'publish', 'write', 'publish'],
    ['atc-webhook-out', 'publish', 'read', 'read'],
    ['atc-ratelimit', 'check', 'readwrite', 'check'],
    ['atc-ratelimit', 'check', 'write', 'write'],
    ['atc-content', 'read:a+b', 'read:a', 'read:a'],
    ['atc-content', 'read:a', 'read:a+b', 'read:a'],
    ['atc-content', 'read', 'read:a', 'read:a'], // no list: everything
    ['atc-content', 'admin:a', 'read:a+b', 'read:a+b'], // role down, scope up
    ['atc-content', 'read:a+b', 'admin:a', 'admin:a'],
    ['atc-media', 'readwrite', 'readwrite:enduser', 'readwrite:enduser'], // the flag limits
    ['atc-media', 'readwrite:enduser', 'readwrite', 'readwrite:enduser'],
    ['atc-auth', 'readwrite:proxy', 'readwrite', 'readwrite'], // the flag adds
    ['atc-auth', 'readwrite', 'readwrite:proxy', 'readwrite'],
    ['atc-auth', 'readwrite', 'readwrite:later', 'readwrite:later'], // unknown: could do either
    ['atc-geo', 'later', 'read', 'read'],
  ]);
  for (const [issuer, before, wrote, after_] of rows) {
    const name = /** @type {string} */ (SetupContext.service(issuer).keysVar);
    const text = (/** @type {string} */ rights, key = hex('a')) => ({ [issuer]: `${name}=atc-gateway:${key}${rights && `:${rights}`}` });
    const row = `${issuer} ${before || '-'} -> ${wrote}`;
    const c = of(text(before), text(wrote), text(wrote));
    assert.equal(merged(c, issuer, name), text(after_)[issuer].split('=')[1], row);
    assert.equal(c.merge({ anchorsKept: false, dataBack: false }).notes.length, Number(after_ === wrote), `${row}: said`);
    // Rotated since: the same rights, never the old secret. Limited since: exactly as it is.
    assert.equal(merged(of(text(before), text(wrote), text(wrote, hex('b'))), issuer, name), text(after_, hex('b'))[issuer].split('=')[1], `${row}, rotated`);
    assert.equal(merged(of(text(before), text(before), text(wrote)), issuer, name), text(wrote)[issuer].split('=')[1], `${row}, by hand`);
  }
});

test('whatever was changed after the upgrade: no key, right, limit or relaxation is wider after the rollback', async () => {
  const base = mkdtempSync(join(tmpdir(), 'atc-credentials-'));
  try {
    const { root, stack } = WorkspaceFixture.create(base);
    await stack.setup({ adminPassword: 'a-long-enough-password-for-the-test' });
    stack.mcpConfig({ readOnly: false });
    const upgraded = Object.fromEntries(SERVICES.map((s) => [s.id, { ...EnvFile.load(join(root, s.id, '.env')).toObject() }]));
    let seed = 20261230;
    const random = () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32; };
    const pick = (/** @type {readonly any[]} */ list) => list[Math.floor(random() * list.length)];
    const chance = (/** @type {number} */ p) => random() < p;
    const rights = (/** @type {string} */ id) => pick(['', 'read', 'write', 'readwrite', 'admin', ...(id === 'atc-content' ? ['read:a', 'read:a+b', 'admin:b'] : id === 'atc-media' ? ['readwrite:enduser'] : id === 'atc-auth' ? ['readwrite:proxy'] : [])]);
    const secret = () => Array.from({ length: 64 }, () => pick([...'0123456789abcdef'])).join('');
    const entries = (/** @type {string|undefined} */ v) => (v ?? '').split(',').filter(Boolean);
    const name = (/** @type {string} */ e) => e.split(/[:=]/)[0];
    const text = (/** @type {Record<string, Record<string, string>>} */ envs) => Object.fromEntries(Object.entries(envs).map(([id, e]) => [id, Object.entries(e).map(([k, v]) => `${k}=${v}`).join('\n')]));
    const numbers = (/** @type {Record<string, string>} */ e) => Object.keys(e).filter((n) => /^\d+$/.test(e[n]) && n !== 'PORT');

    /** Change one thing of a service, as an operator or an upgrade might. @param {string} id @param {Record<string, string>} e */
    const change = (id, e) => {
      const v = SERVICES.find((s) => s.id === id)?.keysVar;
      const keys = entries(v && e[v]);
      const i = Math.floor(random() * keys.length);
      const kind = pick(['role', 'rotate', 'remove', 'add', 'number', 'drop', 'relax', 'host', 'limit', 'names', 'new']);
      if (['role', 'rotate', 'remove'].includes(kind) && keys.length) {
        const [h, old, ...rest] = keys[i].split(':');
        const next = { role: [[h, old, rights(id)].filter(Boolean).join(':')], rotate: [[h, secret(), ...rest].join(':')], remove: [] }[/** @type {'role'|'rotate'|'remove'} */ (kind)];
        e[/** @type {string} */ (v)] = [...keys.slice(0, i), ...next, ...keys.slice(i + 1)].join(',');
      } else if (kind === 'add' && v) e[v] = [...keys, [`app${Math.floor(random() * 1e6)}`, secret(), rights(id)].filter(Boolean).join(':')].join(',');
      else if (kind === 'number' && numbers(e).length) e[pick(numbers(e))] = String(Math.floor(random() * 1e6));
      else if (kind === 'drop' && numbers(e).length) delete e[pick(numbers(e))];
      else if (kind === 'relax') e[pick(['COOKIE_SECURE', 'TARGET_ALLOW_HTTP', 'TARGET_ALLOW_PRIVATE', 'ALLOW_INSECURE_URLS'])] = pick(['true', 'false']);
      else if (kind === 'host') e.HOST = pick(['127.0.0.1', '0.0.0.0', '10.0.0.5']);
      else if (kind === 'limit' && keys.length) {
        const [n, sep] = id === 'atc-notify' ? ['KEY_DAILY_LIMIT', '='] : ['KEY_QUOTA_BYTES', ':'];
        const h = name(keys[i]);
        e[n] = [...entries(e[n]).filter((x) => name(x) !== h), `${h}${sep}${1024 + Math.floor(random() * 1e6)}`].join(',');
      } else if (kind === 'names' && keys.length) e.ADMIN_KEYS = keys.filter(() => chance(0.5)).map(name).join(',');
      else if (kind === 'new') e[`NEW_${Math.floor(random() * 1e6)}`] = '1';
    };

    let edits = 0;
    for (let round = 0; round < 400; round += 1) {
      // The upgrade runs backwards from a real installation, so that `written` is what setup writes.
      const [saved, live] = [structuredClone(upgraded), structuredClone(upgraded)];
      for (const s of SERVICES) {
        while (chance(0.5)) change(s.id, saved[s.id]);
        if (chance(0.3)) { delete saved[s.id].TRUSTED_PROXIES; saved[s.id].TRUST_PROXY_HOPS = '1'; }
        while (chance(0.5)) { change(s.id, live[s.id]); edits += 1; }
      }
      const { texts, unknown } = of(text(saved), text(upgraded), text(live)).merge({ anchorsKept: false, dataBack: false });
      for (const s of SERVICES) {
        const now = live[s.id];
        const after_ = { ...EnvFile.parse(texts.get(`${s.id}/.env`) ?? text(live)[s.id]).toObject() };
        const at = `round ${round}, ${s.id}`;
        const [keys, before] = [after_, now].map((e) => SetupContext.keyEntries(s.keysVar ? e[s.keysVar] : ''));
        for (const k of keys) {
          const was = before.find((x) => x.holder === k.holder);
          assert.ok(was && was.secret === k.secret && was.expires === k.expires, `${at}: ${k.holder} is a key in use`);
          assert.ok(Credentials.within(s.id, k, was), `${at}: ${k.holder} may do more`);
        }
        for (const n of Credentials.LIMITS) for (const x of entries(now[n])) if (keys.some((k) => k.holder === name(x))) assert.ok(entries(after_[n]).includes(x), `${at}: ${n} of ${name(x)}`);
        for (const n of Credentials.NAMES) for (const x of entries(after_[n])) assert.ok(entries(now[n]).includes(x), `${at}: ${n} gained ${x}`);
        for (const n of Credentials.REACH) assert.equal(after_[n], now[n], `${at}: ${n}`);
        if (after_.TRUST_PROXY_HOPS) assert.equal(after_.HOST, saved[s.id].HOST, `${at}: hops for another address`);
        // Everything else somebody touched is as it is now, and named when the older configuration had no such variable.
        for (const n of new Set([...Object.keys(now), ...Object.keys(upgraded[s.id])])) {
          if (now[n] === upgraded[s.id][n] || n === s.keysVar || Credentials.LISTS.includes(n)) continue;
          assert.equal(after_[n], now[n], `${at}: ${n} was changed since`);
          if (now[n] && saved[s.id][n] === undefined) assert.ok(unknown.some((u) => u.id === s.id && u.name === n), `${at}: ${n} is new`);
        }
      }
    }
    assert.ok(edits > 5_000, String(edits));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
