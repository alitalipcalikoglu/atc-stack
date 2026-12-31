import { createPublicKey } from 'node:crypto';
import { EnvFile } from './env-file.js';
import { InstallMode } from './install-mode.js';
import { SERVICES } from './manifest.js';
import { SetupContext } from './setup-context.js';
import { TrustedProxies } from './trusted-proxies.js';

/**
 * @typedef {(name: string) => string|null} ConfigReader  A configuration file (`atc-geo/.env`), or null when there is none.
 * @typedef {'keep'|'old'} CredentialMode  Where keys that protect stored data were replaced: `keep`: they
 *   go back, everything else in use stays; `old`: the whole saved configuration comes back.
 * @typedef {ReturnType<typeof SetupContext.parseKey>} Key
 */

/**
 * The configuration an older release goes on with after a rollback. It is the one in use now, minus what
 * the upgrade did to it: `saved` is the configuration before the upgrade, `written` what the upgrade
 * wrote, `live` what is there now. Only what still is as the upgrade wrote it goes back, so whatever an
 * operator changed since stays, whether this class knows the variable or not.
 *
 * What goes back never widens anything either. Of a key only the form of its rights does, when that
 * grants nothing it cannot do now; a key or name that is gone stays gone; credentials, limits per key,
 * listening addresses and the settings a local installation loosens stay as they are.
 *
 * Keys that protect stored data ({@link DATA}) have to fit the data that comes back. Where they do not,
 * and where a variable was set that the older release may not know, nobody can decide here: they are
 * named, and the rollback stops. No method returns a value except {@link merge}, in its `texts`.
 */
export class Credentials {
  /** Variables whose value encrypts or signs what is stored. @type {Record<string, string[]>} */
  static DATA = {
    'atc-audit': ['ANCHOR_PRIVATE_KEY_PATH', 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH'],
    'atc-auth': ['MFA_SECRETS_KEY'],
    'atc-backup': ['BACKUP_KEYS', 'BACKUP_ACTIVE_KEY'],
    'atc-console': ['SECRETS_KEY', 'SECRETS_PREVIOUS_KEY'],
    'atc-queue': ['PUSH_SECRETS_KEY'],
    'atc-webhook-out': ['SECRETS_KEY'],
  };

  /** Lists of names that get more rights by being on them. */
  static NAMES = ['ACTOR_KEYS', 'ADMIN_KEYS', 'CONTENT_PUBLIC_NAMESPACES', 'READ_ALL_KEYS'];
  /** Limits by key holder. */
  static LIMITS = ['KEY_DAILY_LIMIT', 'KEY_MAX_UPLOAD_BYTES', 'KEY_QUOTA_BYTES'];
  /** Variables merged entry by entry; an entry starts with its name. */
  static LISTS = [...Credentials.NAMES, ...Credentials.LIMITS, 'TARGET_KEYS'];
  /** Where a service listens, and what is loosened because of it. */
  static REACH = ['HOST', 'PORT', 'ALLOW_INSECURE_URLS', ...Object.keys(InstallMode.RELAXED)];
  static FILES = ['JWT_PRIVATE_KEY_PATH', 'JWT_PREVIOUS_PUBLIC_KEY_PATH', 'ANCHOR_PRIVATE_KEY_PATH', 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH'];
  /** Files with access rules, which stay as they are; they name variables of their service. @type {Record<string, string>} */
  static RULES = { 'atc-console': 'atc-console/services.json', 'atc-gateway': 'atc-gateway/routes.json' };
  /** Named like a credential, but none. */
  static OTHER = ['REDACT_KEYS', 'TLS_KEY_PATH'];

  static #NAME = /(^|_)(SECRET|TOKEN|PASSWORD|KEY|KEYS)(_PREVIOUS)?$/;
  /** What each role may do: the `GRANTS` of the services, read from the role's side. @type {Record<string, string[]>} */
  static #ROLES = {
    read: ['read'], check: ['check'], publish: ['publish'], write: ['write', 'publish'],
    readwrite: ['read', 'write', 'readwrite', 'check', 'publish'], admin: ['read', 'write', 'readwrite', 'check', 'publish', 'admin'],
  };
  /** Issuers whose fourth field holds flags, not a list of what the key may touch. @type {Record<string, { adds: string[], limits: string[] }>} */
  static #FLAGS = { 'atc-auth': { adds: ['proxy'], limits: [] }, 'atc-media': { adds: [], limits: ['enduser'] } };

  /**
   * @param {{ saved: ConfigReader, written: ConfigReader, live: ConfigReader, edited?: string[] }} o
   *   `edited`: what {@link edits} found before a resumed upgrade wrote over it
   */
  constructor({ saved, written, live, edited = [] }) {
    this.saved = saved;
    this.written = written;
    this.live = live;
    this.edited = new Set(edited);
  }

  /** @param {string} name @param {string} [value] a URL with a password in it is one too */
  static is(name, value = '') {
    if (Credentials.OTHER.includes(name)) return false;
    return Credentials.#NAME.test(name) || Credentials.NAMES.includes(name) || Credentials.FILES.includes(name) || name === 'SMTP_URL' || /:\/\/[^/@\s]*:[^/@\s]+@/.test(value);
  }

  /** Whether key `a` of an issuer may do nothing that `b` may not. @param {string} issuer @param {Key} a @param {Key} b */
  static within(issuer, a, b) {
    const role = (/** @type {Key} */ k) => Credentials.#ROLES[k.role || 'readwrite'] ?? [k.role];
    if (!role(a).every((x) => role(b).includes(x))) return false;
    const [x, y] = [a, b].map((k) => k.scopes.split('+').filter(Boolean));
    const flags = Credentials.#FLAGS[issuer];
    if (!flags) return !y.length || (x.length > 0 && x.every((s) => y.includes(s)));
    // A flag nobody here knows may add or limit: both have it, or they do not compare.
    return x.every((f) => y.includes(f) || flags.limits.includes(f)) && y.every((f) => x.includes(f) || flags.adds.includes(f));
  }

  /** Variables (`atc-geo/.env:PORT`) that are not as the upgrade wrote them. @param {ConfigReader} written @param {ConfigReader} live @returns {string[]} */
  static edits(written, live) {
    return SERVICES.flatMap((s) => {
      const file = `${s.id}/.env`;
      const [w, l] = [written, live].map((r) => EnvFile.parse(r(file) ?? '').toObject());
      return [...new Set([...Object.keys(w), ...Object.keys(l)])].filter((n) => w[n] !== l[n]).map((n) => `${file}:${n}`);
    });
  }

  /**
   * @param {{ anchorsKept: boolean, dataBack: boolean }} o `anchorsKept`: the anchor key in use verifies
   *   the older anchors too (see {@link fitsAnchors}); `dataBack`: replaced keys that protect stored data go back
   * @returns {{ texts: Map<string, string>, services: string[], unknown: { id: string, name: string }[], data: string[], problems: string[], notes: string[], replacedData: string[] }}
   *   `texts`: the `.env` files that change; `services`: whose `.env` is another one than the older release ran
   *   with; `unknown`: set since, by variables the saved configuration did not have; `data`: replaced keys
   *   that protect stored data; `replacedData`: those that go although what was written since needs them
   */
  merge({ anchorsKept, dataBack }) {
    /** @type {ReturnType<Credentials['merge']>} */
    const out = { texts: new Map(), services: [], unknown: [], data: [], problems: [], notes: [], replacedData: [] };
    for (const s of SERVICES) {
      const file = `${s.id}/.env`;
      const [saved, live] = [this.#env(this.saved, s.id), this.#env(this.live, s.id)];
      if (!saved || !live) continue; // a service the upgrade added, or one taken out since
      const written = this.#env(this.written, s.id) ?? {};
      const named = new Set([...(this.live(Credentials.RULES[s.id] ?? '') ?? '').matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map((m) => m[1]));
      const untouched = (/** @type {string} */ n) => live[n] === written[n] && !this.edited.has(`${file}:${n}`);
      /** @type {Record<string, string|undefined>} */ const next = { ...live };
      /** @type {string[]} */ let dropped = [];
      if (s.keysVar && live[s.keysVar] !== undefined) {
        const keys = Credentials.#keys(s.id, { saved: saved[s.keysVar], written: this.edited.has(`${file}:${s.keysVar}`) ? '' : written[s.keysVar], live: live[s.keysVar] }, out.notes);
        next[s.keysVar] = keys.value;
        dropped = keys.dropped;
      }
      for (const n of new Set([...Object.keys(saved), ...Object.keys(live)])) {
        if (n === s.keysVar || Credentials.DATA[s.id]?.includes(n)) continue;
        // A key this service presents is of no use to a release that does not know it; anything else may be a limit.
        if (saved[n] === undefined && live[n] && !untouched(n) && !n.endsWith('_API_KEY')) out.unknown.push({ id: s.id, name: n });
        if (Credentials.REACH.includes(n)) continue;
        if (Credentials.LISTS.includes(n)) {
          const [a, w] = [saved[n], written[n]].map((v) => Credentials.#list(v).map(Credentials.#name));
          const added = Credentials.LIMITS.includes(n) || !untouched(n) ? [] : w.filter((x) => !a.includes(x));
          if (live[n] !== undefined) next[n] = Credentials.#list(live[n]).filter((x) => ![...added, ...dropped].includes(Credentials.#name(x))).join(',');
        } else if (untouched(n)) {
          const inUse = saved[n] && live[n] && (Credentials.is(n, saved[n]) || [saved[n], live[n]].every((v) => /^https?:/.test(/** @type {string} */ (v))));
          if (!inUse && !named.has(n)) next[n] = saved[n];
        }
      }
      for (const n of TrustedProxies.OLD) if (saved[n] !== undefined && live[n] === undefined && saved.HOST !== live.HOST) {
        delete next[n]; // counted for another address; the older stack derives it again
        out.notes.push(`${s.id}: ${n} does not come back, because HOST is another one now`);
      }
      this.#data(s.id, { saved, live, untouched, next, anchorsKept, dataBack, out });

      const env = EnvFile.parse(/** @type {string} */ (this.live(file)));
      for (const n of new Set([...Object.keys(live), ...Object.keys(next)])) {
        if (next[n] === live[n]) continue;
        if (next[n] === undefined) env.delete(n); else env.set(n, /** @type {string} */ (next[n]));
      }
      if (env.toString() !== EnvFile.parse(/** @type {string} */ (this.live(file))).toString()) out.texts.set(file, env.toString());
      if (Object.keys({ ...saved, ...next }).some((n) => saved[n] !== next[n])) out.services.push(s.id);
    }
    return out;
  }

  /**
   * What the saved configuration needs when all of it comes back: the keys of the backups made since.
   * @returns {{ texts: Map<string, string>, problems: string[] }}
   */
  restored() {
    const [saved, live] = [this.saved, this.live].map((r) => this.#env(r, 'atc-backup'));
    if (!saved || !live || (saved.BACKUP_KEYS ?? '') === (live.BACKUP_KEYS ?? '')) return { texts: new Map(), problems: [] };
    const { keys, clash } = Credentials.#backupKeys(saved, live);
    const env = EnvFile.parse(/** @type {string} */ (this.saved('atc-backup/.env')));
    env.set('BACKUP_KEYS', keys).set('BACKUP_ACTIVE_KEY', saved.BACKUP_ACTIVE_KEY || Credentials.#name(Credentials.#list(saved.BACKUP_KEYS)[0] ?? ''));
    return { texts: new Map([['atc-backup/.env', env.toString()]]), problems: clash };
  }

  /** Backups are not rolled back, so whatever reads one of them stays. @param {Record<string, string>} saved @param {Record<string, string>} live */
  static #backupKeys(saved, live) {
    const [old, now] = [saved, live].map((e) => new Map(Credentials.#list(e.BACKUP_KEYS).map((x) => [Credentials.#name(x), x])));
    const clash = [...old].filter(([k, v]) => now.has(k) && now.get(k) !== v).map(([k]) => `atc-backup: BACKUP_KEYS has another key under the same id "${k}"; give one of them its own id first`);
    return { keys: [...new Map([...old, ...now]).values()].join(','), clash };
  }

  /**
   * Keys that may do more than they should, after something else rewrote the lists.
   * @param {Map<string, string>} texts the files before @param {ConfigReader} now
   * @returns {string[]}
   */
  static widened(texts, now) {
    return SERVICES.flatMap((s) => {
      const [want, is] = [texts.get(`${s.id}/.env`), now(`${s.id}/.env`)].map((t) => SetupContext.keyEntries(t && s.keysVar ? EnvFile.parse(t).get(s.keysVar) : ''));
      if (!want.length) return [];
      return is.filter((k) => !want.some((w) => w.holder === k.holder && Credentials.within(s.id, k, w))).map((k) => `${s.id}: key "${k.holder}"`);
    });
  }

  /** Text without any credential of either configuration, for an error of a program that read them. @param {string} text */
  redact(text) {
    /** @type {Set<string>} */ const secrets = new Set();
    for (const reader of [this.saved, this.live]) for (const s of SERVICES) {
      for (const [name, value] of Object.entries(this.#env(reader, s.id) ?? {})) {
        if (!Credentials.is(name, value)) continue;
        // Where a target key may go is no secret, and a host name taken for one would be cut out of every message.
        for (const part of [value, ...(name === 'TARGET_KEYS' ? value.replace(/@https?:\/\/[^,]*/g, '') : value).split(/[,:@/|\s]+/)]) if (part.length >= 8) secrets.add(part);
      }
    }
    return [...secrets].sort((a, b) => b.length - a.length).reduce((t, x) => t.replaceAll(x, '[redacted]'), text);
  }

  /**
   * Whether anchors signed with an older key verify with one of the previous public keys configured now;
   * the file holds one PEM block per rotation, as atc-audit reads it.
   * @param {string} privatePem @param {string|null} previousPublicPem
   */
  static fitsAnchors(privatePem, previousPublicPem) {
    if (!previousPublicPem) return false;
    const der = (/** @type {string} */ pem) => createPublicKey(pem).export({ type: 'spki', format: 'der' });
    try {
      const own = der(privatePem);
      return (previousPublicPem.match(/-----BEGIN PUBLIC KEY-----[^-]+-----END PUBLIC KEY-----/g) ?? []).some((pem) => own.equals(der(pem)));
    } catch {
      return false;
    }
  }

  /**
   * @param {string} id
   * @param {{ saved: Record<string, string>, live: Record<string, string>, untouched: (name: string) => boolean, next: Record<string, string|undefined>, anchorsKept: boolean, dataBack: boolean, out: ReturnType<Credentials['merge']> }} o
   */
  #data(id, { saved, live, untouched, next, anchorsKept, dataBack, out }) {
    const names = Credentials.DATA[id] ?? [];
    if (names.every((n) => (saved[n] ?? '') === (live[n] ?? ''))) return;
    const back = () => { for (const n of names) next[n] = saved[n]; };
    if (id === 'atc-backup') {
      const { keys, clash } = Credentials.#backupKeys(saved, live);
      out.problems.push(...clash);
      next.BACKUP_KEYS = keys;
      next.BACKUP_ACTIVE_KEY = live.BACKUP_ACTIVE_KEY || Credentials.#name(Credentials.#list(live.BACKUP_KEYS)[0] ?? '');
      out.notes.push('atc-backup: BACKUP_KEYS holds the keys of both, so that every existing backup can be read');
      return;
    }
    if (names.every(untouched)) return back(); // set by the upgrade, for data that does not come back
    if (id === 'atc-audit' ? anchorsKept : id === 'atc-console' && saved.SECRETS_KEY && live.SECRETS_PREVIOUS_KEY === saved.SECRETS_KEY && !saved.SECRETS_PREVIOUS_KEY) {
      out.notes.push(`${id}: ${names[0]} stays the current one, which reads the older data through ${names[1]}`);
      return;
    }
    out.data.push(`${id}: ${names.find((n) => (saved[n] ?? '') !== (live[n] ?? ''))}`);
    if (!dataBack) return;
    back();
    if (id !== 'atc-audit') out.replacedData.push(`${id}: ${names[0]}`);
    out.notes.push(`${id}: ${names.join(', ')} goes back with the data it protects; if it was replaced because it leaked, replace it again`);
  }

  /** @param {ConfigReader} reader @param {string} id @returns {Record<string, string>|null} */
  #env(reader, id) {
    const text = reader(`${id}/.env`);
    return text === null ? null : EnvFile.parse(text).toObject();
  }

  /**
   * The keys in use, without those the upgrade issued, and with the rights the older release wrote where
   * nobody changed them since and they allow no more than now.
   * @param {string} issuer @param {{ saved?: string, written?: string, live: string }} lists @param {string[]} notes
   * @returns {{ value: string, dropped: string[] }}
   */
  static #keys(issuer, { saved, written, live }, notes) {
    const [before, wrote] = [saved, written].map((v) => new Map(Credentials.#list(v).map((x) => [Credentials.#name(x), x])));
    const rights = (/** @type {Key} */ k) => `${k.role}:${k.scopes}`;
    /** @type {string[]} */ const dropped = [];
    const value = Credentials.#list(live).flatMap((entry) => {
      const holder = Credentials.#name(entry);
      const [a, w] = [before.get(holder), wrote.get(holder)];
      if (w === entry && a === undefined) { dropped.push(holder); return []; }
      if (a === undefined || w === undefined) return [entry];
      const [old, by, now] = [a, w, entry].map((x) => SetupContext.parseKey(x));
      if (rights(old) === rights(now) || rights(by) !== rights(now)) return [entry];
      if (Credentials.within(issuer, old, now)) return [SetupContext.formatKey({ ...now, role: old.role, scopes: old.scopes })];
      notes.push(`${issuer}: key "${holder}" keeps its current rights (${[now.role || 'readwrite', now.scopes].filter(Boolean).join(', ')}); the older configuration gave it more or others`);
      return [entry];
    }).join(',');
    return { value, dropped };
  }

  /** The name an entry of a list starts with. @param {string} entry */
  static #name(entry) {
    return /** @type {RegExpExecArray} */ (/^[^:=]*/.exec(entry))[0].trim();
  }

  /** @param {string|undefined} value */
  static #list(value) {
    return (value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  }
}
