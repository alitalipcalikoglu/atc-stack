import { createPublicKey } from 'node:crypto';
import { EnvFile } from './env-file.js';
import { SERVICES } from './manifest.js';
import { McpConfig } from './mcp-config.js';
import { SetupContext } from './setup-context.js';

/**
 * @typedef {(name: string) => string|null} ConfigReader  A configuration file (`atc-geo/.env`), or null when there is none.
 * @typedef {'keep'|'old'} CredentialMode  `keep`: the credentials in use now stay; `old`: the saved ones come back.
 * @typedef {ReturnType<typeof SetupContext.parseKey>} Key
 */

/**
 * Compares and merges the credentials of a kept configuration with those in use, for a rollback: a
 * key that was rotated, revoked or limited since must not come back unnoticed. Differences are named
 * by service and variable or key holder; no method returns or logs a value except {@link merge}.
 *
 * Three kinds of variables:
 * - what an issuer accepts (`*_API_KEYS`), compared key by key;
 * - every other credential, on the side that presents or signs with it;
 * - keys that protect stored data ({@link DATA}). They have to fit the data that comes back, so they
 *   follow it, except where the newer keys can read the older data as well.
 *
 * What `setup` of the newer release generated (a key for one of the stack's own services, a random
 * secret for a variable that was empty) is no difference: the older release has no use for it.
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

  /** Names of keys with more rights: no secrets, but whoever was taken off must stay off. */
  static NAMES = ['ACTOR_KEYS', 'ADMIN_KEYS'];
  /** `name:secret` lists on the presenting side. */
  static MAPS = ['BACKUP_KEYS', 'TARGET_KEYS'];
  static FILES = ['JWT_PRIVATE_KEY_PATH', 'JWT_PREVIOUS_PUBLIC_KEY_PATH', 'ANCHOR_PRIVATE_KEY_PATH', 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH'];
  /** Named like a credential, but none. */
  static OTHER = ['REDACT_KEYS', 'TLS_KEY_PATH'];

  static #NAME = /(^|_)(SECRET|TOKEN|PASSWORD|KEY|KEYS)(_PREVIOUS)?$/;
  /** What `setup` generates. */
  static #GENERATED = /^[0-9a-f]{64}$/;
  static #STACK_HOLDERS = new Set([...SERVICES.map((s) => s.id), McpConfig.HOLDER]);

  /** @param {{ saved: ConfigReader, live: ConfigReader }} o */
  constructor({ saved, live }) {
    this.saved = saved;
    this.live = live;
  }

  /** @param {string} name @param {string} [value] a URL with a password in it is one too */
  static is(name, value = '') {
    if (Credentials.OTHER.includes(name)) return false;
    return Credentials.#NAME.test(name) || Credentials.FILES.includes(name) || name === 'SMTP_URL' || /:\/\/[^/@\s]*:[^/@\s]+@/.test(value);
  }

  /**
   * What bringing the saved configuration back would undo.
   * @returns {{ access: string[], data: string[] }} `data`: keys that protect stored data
   */
  differences() {
    /** @type {{ access: string[], data: string[] }} */ const out = { access: [], data: [] };
    for (const s of SERVICES) {
      const saved = this.#env(this.saved, s.id);
      if (!saved) continue;
      const live = this.#env(this.live, s.id) ?? {};
      for (const name of new Set([...Object.keys(saved), ...Object.keys(live)])) {
        const [a, b] = [saved[name] ?? '', live[name] ?? ''];
        if (a === b || !Credentials.is(name, a || b)) continue;
        if (name === s.keysVar) out.access.push(...Credentials.#keyChanges(a, b).map((c) => `${s.id}: ${c}`));
        else if (Credentials.#changed(name, a, b)) (Credentials.DATA[s.id]?.includes(name) ? out.data : out.access).push(`${s.id}: ${name}`);
      }
    }
    return out;
  }

  /**
   * The saved configuration files with the credentials asked for.
   * @param {CredentialMode} mode
   * @param {{ anchorsKept: boolean }} o `anchorsKept`: the anchor key in use verifies the older anchors too (see {@link fitsAnchors})
   * @returns {{ texts: Map<string, string>, services: string[], problems: string[], notes: string[], replacedData: string[] }}
   *   `texts`: files that differ from the saved ones; `services`: whose `.env` is among them;
   *   `replacedData`: keys in use that go, although what was written since needs them
   */
  merge(mode, { anchorsKept }) {
    /** @type {Map<string, string>} */ const texts = new Map();
    /** @type {string[]} */ const services = [];
    /** @type {string[]} */ const problems = [];
    /** @type {string[]} */ const notes = [];
    /** @type {string[]} */ const replacedData = [];
    /** Secrets of the MCP server, by the variable that carries them. @type {Map<string, { old: string, now: string }>} */ const mcp = new Map();
    for (const s of SERVICES) {
      const saved = this.#env(this.saved, s.id);
      if (!saved) continue;
      const live = this.#env(this.live, s.id) ?? {};
      /** @type {Record<string, string>} */ const next = {};
      for (const name of new Set([...Object.keys(saved), ...Object.keys(live)])) {
        const [a, b] = [saved[name] ?? '', live[name] ?? ''];
        if (a === b || mode === 'old' || !Credentials.is(name, a || b) || Credentials.DATA[s.id]?.includes(name)) continue;
        if (name === s.keysVar) next[name] = Credentials.#keptKeys(a, b);
        else if (Credentials.NAMES.includes(name)) next[name] = Credentials.#list(a).filter((x) => Credentials.#list(b).includes(x)).join(',');
        else if (Credentials.MAPS.includes(name)) next[name] = Credentials.#keptMap(a, b);
        else if (Credentials.#changed(name, a, b)) next[name] = b;
      }
      this.#data(s.id, saved, live, { mode, anchorsKept, next, problems, notes, replacedData });
      const text = /** @type {string} */ (this.saved(`${s.id}/.env`));
      const env = EnvFile.parse(text);
      for (const [name, value] of Object.entries(next)) if ((env.get(name) ?? '') !== value) env.set(name, value);
      if (env.toString() !== EnvFile.parse(text).toString()) { texts.set(`${s.id}/.env`, env.toString()); services.push(s.id); }

      if (mode === 'keep' && s.keysVar) {
        const of = (/** @type {Record<string, string>} */ e) => SetupContext.keyEntries(e[/** @type {string} */ (s.keysVar)]).find((k) => k.holder === McpConfig.HOLDER)?.secret;
        const [old, now] = [of(saved), of(live)];
        if (old && now && old !== now) mcp.set(`${McpConfig.prefix(s.id)}_API_KEY`, { old, now });
      }
    }
    for (const name of ['atc-stack/mcp.env', 'atc-stack/.mcp.json']) {
      const text = this.saved(name);
      if (text === null || !mcp.size) continue;
      const next = [...mcp.values()].reduce((t, k) => t.replaceAll(k.old, k.now), text);
      if (next !== text) texts.set(name, next);
    }
    return { texts, services, problems, notes, replacedData };
  }

  /** Text without any credential of either configuration, for an error of a program that read them. @param {string} text */
  redact(text) {
    /** @type {Set<string>} */ const secrets = new Set();
    for (const reader of [this.saved, this.live]) for (const s of SERVICES) {
      for (const [name, value] of Object.entries(this.#env(reader, s.id) ?? {})) {
        if (!Credentials.is(name, value)) continue;
        for (const part of [value, ...value.split(/[,:@/|\s]+/)]) if (part.length >= 8) secrets.add(part);
      }
    }
    return [...secrets].sort((a, b) => b.length - a.length).reduce((t, x) => t.replaceAll(x, '[redacted]'), text);
  }

  /**
   * Whether anchors signed with an older key verify with the previous public key configured now.
   * @param {string} privatePem @param {string|null} previousPublicPem
   */
  static fitsAnchors(privatePem, previousPublicPem) {
    if (!previousPublicPem) return false;
    const der = (/** @type {string} */ pem) => createPublicKey(pem).export({ type: 'spki', format: 'der' });
    try {
      return der(privatePem).equals(der(previousPublicPem));
    } catch {
      return false;
    }
  }

  /**
   * @param {string} id @param {Record<string, string>} saved @param {Record<string, string>} live
   * @param {{ mode: CredentialMode, anchorsKept: boolean, next: Record<string, string>, problems: string[], notes: string[], replacedData: string[] }} o
   */
  #data(id, saved, live, { mode, anchorsKept, next, problems, notes, replacedData }) {
    const names = Credentials.DATA[id] ?? [];
    if (!names.some((n) => Credentials.#changed(n, saved[n] ?? '', live[n] ?? ''))) return;
    if (id === 'atc-backup') {
      // The backups themselves are not rolled back: whatever reads one of them has to stay.
      const [old, now] = [Credentials.#map(saved.BACKUP_KEYS), Credentials.#map(live.BACKUP_KEYS)];
      for (const [k, v] of old) if (now.has(k) && now.get(k) !== v) problems.push(`atc-backup: BACKUP_KEYS has another key under the same id "${k}"; give one of them its own id first`);
      next.BACKUP_KEYS = [...new Map([...old, ...now])].map(([k, v]) => `${k}:${v}`).join(',');
      next.BACKUP_ACTIVE_KEY = (mode === 'keep' ? live : saved).BACKUP_ACTIVE_KEY || [...(mode === 'keep' ? now : old).keys()][0] || '';
      notes.push('atc-backup: BACKUP_KEYS holds the keys of both, so that every existing backup can be read');
      return;
    }
    const readsOld = id === 'atc-audit' ? anchorsKept : id === 'atc-console' && !!saved.SECRETS_KEY && live.SECRETS_PREVIOUS_KEY === saved.SECRETS_KEY && !saved.SECRETS_PREVIOUS_KEY;
    if (mode === 'keep' && readsOld) {
      for (const n of names) next[n] = live[n] ?? '';
      notes.push(`${id}: ${names[0]} stays the current one, which reads the older data through ${names[1]}`);
      return;
    }
    if (id !== 'atc-audit') replacedData.push(`${id}: ${names[0]}`);
    notes.push(`${id}: ${names.join(', ')} goes back with the data it protects; if it was replaced because it leaked, replace it again`);
  }

  /** @param {ConfigReader} reader @param {string} id @returns {Record<string, string>|null} */
  #env(reader, id) {
    const text = reader(`${id}/.env`);
    return text === null ? null : EnvFile.parse(text).toObject();
  }

  /** @param {string} name @param {string} saved @param {string} live */
  static #changed(name, saved, live) {
    if (saved === live) return false;
    if (Credentials.NAMES.includes(name)) return Credentials.#list(saved).some((x) => !Credentials.#list(live).includes(x));
    if (Credentials.MAPS.includes(name)) {
      const [a, b] = [Credentials.#map(saved), Credentials.#map(live)];
      return [...a].some(([k, v]) => b.get(k) !== v) || [...b.keys()].some((k) => !a.has(k) && !Credentials.#STACK_HOLDERS.has(k));
    }
    if (saved && !EnvFile.PLACEHOLDER.test(saved)) return true;
    // Set since: generated by setup, or entered by somebody?
    return live !== '' && !EnvFile.PLACEHOLDER.test(live) && (name.includes('PREVIOUS') || !Credentials.#GENERATED.test(live));
  }

  /** @param {string} saved @param {string} live @returns {string[]} */
  static #keyChanges(saved, live) {
    const [a, b] = [SetupContext.keyEntries(saved), SetupContext.keyEntries(live)];
    /** @type {string[]} */ const out = [];
    for (const k of a) {
      const now = b.find((x) => x.holder === k.holder);
      if (!now) out.push(`key "${k.holder}" was removed`);
      else if (now.secret !== k.secret) out.push(`key "${k.holder}" was replaced`);
      else if (now.expires !== k.expires) out.push(`key "${k.holder}" got another expiry`);
      else if (!Credentials.#STACK_HOLDERS.has(k.holder) && (now.role !== k.role || now.scopes !== k.scopes)) out.push(`key "${k.holder}" got other rights`);
    }
    for (const k of b) if (!Credentials.#STACK_HOLDERS.has(k.holder) && !a.some((x) => x.holder === k.holder)) out.push(`key "${k.holder}" was added`);
    return out;
  }

  /**
   * The keys in use, each stack key in the form the older release wrote it (the newer may add a role
   * or a flag the older does not know); a key somebody else holds stays as it is.
   * @param {string} saved @param {string} live
   */
  static #keptKeys(saved, live) {
    const old = SetupContext.keyEntries(saved);
    return SetupContext.keyEntries(live).flatMap((k) => {
      if (!Credentials.#STACK_HOLDERS.has(k.holder)) return [k];
      const before = old.find((x) => x.holder === k.holder);
      return before ? [{ ...before, secret: k.secret, expires: k.expires }] : [];
    }).map(SetupContext.formatKey).join(',');
  }

  /** @param {string} saved @param {string} live */
  static #keptMap(saved, live) {
    const old = Credentials.#map(saved);
    return [...Credentials.#map(live)].filter(([k]) => old.has(k) || !Credentials.#STACK_HOLDERS.has(k)).map(([k, v]) => `${k}:${v}`).join(',');
  }

  /** @param {string} value */
  static #list(value) {
    return value.split(',').map((x) => x.trim()).filter(Boolean);
  }

  /** @param {string|undefined} value */
  static #map(value) {
    return new Map(Credentials.#list(value ?? '').map((x) => /** @type {[string, string]} */ ([x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)])));
  }
}
