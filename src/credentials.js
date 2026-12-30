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
 * A key that comes back never has more rights than the one in use: rights that were narrowed since, or
 * changed to others, stay as they are now, also for the stack's own services and the MCP server.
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
  static NAMES = ['ACTOR_KEYS', 'ADMIN_KEYS', 'CONTENT_PUBLIC_NAMESPACES'];
  /** Limits by key holder. A service refuses one for a key it does not have. */
  static LIMITS = ['KEY_DAILY_LIMIT', 'KEY_MAX_UPLOAD_BYTES', 'KEY_QUOTA_BYTES'];
  /** `name:secret` lists on the presenting side. */
  static MAPS = ['BACKUP_KEYS', 'TARGET_KEYS'];
  static FILES = ['JWT_PRIVATE_KEY_PATH', 'JWT_PREVIOUS_PUBLIC_KEY_PATH', 'ANCHOR_PRIVATE_KEY_PATH', 'ANCHOR_PREVIOUS_PUBLIC_KEY_PATH'];
  /** Named like a credential, but none. */
  static OTHER = ['REDACT_KEYS', 'TLS_KEY_PATH'];

  static #NAME = /(^|_)(SECRET|TOKEN|PASSWORD|KEY|KEYS)(_PREVIOUS)?$/;
  /** What `setup` generates. */
  static #GENERATED = /^[0-9a-f]{64}$/;
  static #STACK_HOLDERS = new Set([...SERVICES.map((s) => s.id), McpConfig.HOLDER, 'atc-export-reader']);
  static #MCP_FILES = ['atc-stack/mcp.env', 'atc-stack/.mcp.json'];
  static #MCP_READ_ONLY = 'STACK_MCP_READ_ONLY';
  /** What each role may do: the `GRANTS` of the services, read from the role's side. @type {Record<string, string[]>} */
  static #ROLES = {
    read: ['read'], check: ['check'], publish: ['publish'], write: ['write', 'publish'],
    readwrite: ['read', 'write', 'readwrite', 'check', 'publish'], admin: ['read', 'write', 'readwrite', 'check', 'publish', 'admin'],
  };
  /** Issuers whose fourth field holds flags, not a list of what the key may touch. @type {Record<string, { adds: string[], limits: string[] }>} */
  static #FLAGS = { 'atc-auth': { adds: ['proxy'], limits: [] }, 'atc-media': { adds: [], limits: ['enduser'] } };

  /** @param {{ saved: ConfigReader, live: ConfigReader }} o */
  constructor({ saved, live }) {
    this.saved = saved;
    this.live = live;
  }

  /** @param {string} name @param {string} [value] a URL with a password in it is one too */
  static is(name, value = '') {
    if (Credentials.OTHER.includes(name)) return false;
    return Credentials.#NAME.test(name) || Credentials.NAMES.includes(name) || Credentials.FILES.includes(name) || name === 'SMTP_URL' || /:\/\/[^/@\s]*:[^/@\s]+@/.test(value);
  }

  /** Whether the stack issues a key to this holder. @param {string} holder */
  static isStackHolder(holder) {
    return Credentials.#STACK_HOLDERS.has(holder);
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

  /**
   * What bringing the saved configuration back would undo.
   * @returns {{ access: string[], data: string[], wider: string[] }} `data`: keys that protect stored
   *   data; `wider`: the stack's own keys that got more rights since, which going back only takes away
   */
  differences() {
    /** @type {{ access: string[], data: string[], wider: string[] }} */ const out = { access: [], data: [], wider: [] };
    for (const s of SERVICES) {
      const saved = this.#env(this.saved, s.id);
      if (!saved) continue;
      const live = this.#env(this.live, s.id) ?? {};
      for (const name of new Set([...Object.keys(saved), ...Object.keys(live)])) {
        const [a, b] = [saved[name] ?? '', live[name] ?? ''];
        if (a === b || !Credentials.is(name, a || b)) continue;
        if (name === s.keysVar) {
          const changes = Credentials.#keyChanges(s.id, a, b);
          out.access.push(...changes.access.map((c) => `${s.id}: ${c}`));
          out.wider.push(...changes.wider.map((c) => `${s.id}: ${c}`));
        }
        else if (Credentials.#changed(name, a, b)) (Credentials.DATA[s.id]?.includes(name) ? out.data : out.access).push(`${s.id}: ${name}`);
      }
    }
    if (this.#mcpReadOnly(this.live) && this.saved(Credentials.#MCP_FILES[0]) !== null && !this.#mcpReadOnly(this.saved)) out.access.push(`atc-stack: ${Credentials.#MCP_READ_ONLY}`);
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
    /** Variables of the MCP server that change; null removes one. @type {Map<string, string|null>} */ const mcp = new Map();
    for (const s of SERVICES) {
      const saved = this.#env(this.saved, s.id);
      if (!saved) continue;
      const live = this.#env(this.live, s.id) ?? {};
      /** @type {Record<string, string>} */ const next = {};
      for (const name of new Set([...Object.keys(saved), ...Object.keys(live)])) {
        const [a, b] = [saved[name] ?? '', live[name] ?? ''];
        if (a === b || mode === 'old' || !Credentials.is(name, a || b) || Credentials.DATA[s.id]?.includes(name)) continue;
        if (name === s.keysVar) next[name] = Credentials.#keptKeys(s.id, a, b, notes);
        else if (Credentials.NAMES.includes(name)) next[name] = Credentials.#list(a).filter((x) => Credentials.#list(b).includes(x)).join(',');
        else if (Credentials.MAPS.includes(name)) next[name] = Credentials.#keptMap(a, b);
        else if (Credentials.#changed(name, a, b)) next[name] = b;
      }
      if (s.keysVar && next[s.keysVar] !== undefined) {
        const holders = SetupContext.keyEntries(next[s.keysVar]).map((k) => k.holder);
        for (const name of Credentials.LIMITS.filter((n) => saved[n] || live[n])) {
          next[name] = [...new Map([...Credentials.#map(saved[name]), ...Credentials.#map(live[name])])].filter(([k]) => holders.includes(k)).map(([k, v]) => `${k}:${v}`).join(',');
        }
      }
      this.#data(s.id, saved, live, { mode, anchorsKept, next, problems, notes, replacedData });
      const text = /** @type {string} */ (this.saved(`${s.id}/.env`));
      const env = EnvFile.parse(text);
      for (const [name, value] of Object.entries(next)) if ((env.get(name) ?? '') !== value) env.set(name, value);
      if (env.toString() !== EnvFile.parse(text).toString()) { texts.set(`${s.id}/.env`, env.toString()); services.push(s.id); }

      if (mode === 'keep' && s.keysVar) {
        const of = (/** @type {Record<string, string>} */ e) => SetupContext.keyEntries(e[/** @type {string} */ (s.keysVar)]).find((k) => k.holder === McpConfig.HOLDER)?.secret;
        const [old, now] = [of(saved), of(live)];
        if (old && old !== now) mcp.set(`${McpConfig.prefix(s.id)}_API_KEY`, now ?? null);
      }
    }
    if (mode === 'keep' && this.#mcpReadOnly(this.live) && !this.#mcpReadOnly(this.saved)) {
      mcp.set(Credentials.#MCP_READ_ONLY, 'true');
      notes.push('atc-stack: the MCP server stays read-only');
    }
    if (mcp.size) this.#mcp(mcp, texts);
    return { texts, services, problems, notes, replacedData };
  }

  /**
   * Keys that may do more than they should, after something else rewrote the lists.
   * @param {Map<string, string>} texts what {@link merge} asked for @param {ConfigReader} now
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

  /** Whether a configuration limits the MCP server to reading. @param {ConfigReader} reader */
  #mcpReadOnly(reader) {
    return EnvFile.parse(reader(Credentials.#MCP_FILES[0]) ?? '').get(Credentials.#MCP_READ_ONLY) === 'true';
  }

  /** The two files of the MCP server with other values. @param {Map<string, string|null>} changes @param {Map<string, string>} texts */
  #mcp(changes, texts) {
    const [envName, jsonName] = Credentials.#MCP_FILES;
    const [env, json] = [this.saved(envName), this.saved(jsonName)];
    if (env !== null) {
      const file = EnvFile.parse(env);
      for (const [name, value] of changes) if (value === null) file.delete(name); else if (file.get(name) !== undefined || name === Credentials.#MCP_READ_ONLY) file.set(name, value);
      texts.set(envName, file.toString());
    }
    if (json !== null) {
      const doc = JSON.parse(json);
      const own = doc.mcpServers?.[McpConfig.SERVER_NAME]?.env;
      if (!own) return;
      for (const [name, value] of changes) if (value === null) delete own[name]; else if (name in own || name === Credentials.#MCP_READ_ONLY) own[name] = value;
      texts.set(jsonName, `${JSON.stringify(doc, null, 2)}\n`);
    }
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

  /** @param {string} issuer @param {string} saved @param {string} live @returns {{ access: string[], wider: string[] }} */
  static #keyChanges(issuer, saved, live) {
    const [a, b] = [SetupContext.keyEntries(saved), SetupContext.keyEntries(live)];
    /** @type {string[]} */ const out = [];
    /** @type {string[]} */ const wider = [];
    for (const k of a) {
      const now = b.find((x) => x.holder === k.holder);
      if (!now) out.push(`key "${k.holder}" was removed`);
      else {
        if (now.secret !== k.secret) out.push(`key "${k.holder}" was replaced`);
        if (now.expires !== k.expires) out.push(`key "${k.holder}" got another expiry`);
        const more = Credentials.within(issuer, k, now);
        if (!more) out.push(`key "${k.holder}" got narrower or other rights`);
        else if (!Credentials.within(issuer, now, k)) (Credentials.#STACK_HOLDERS.has(k.holder) ? wider : out).push(`key "${k.holder}" got wider rights`);
      }
    }
    for (const k of b) if (!Credentials.#STACK_HOLDERS.has(k.holder) && !a.some((x) => x.holder === k.holder)) out.push(`key "${k.holder}" was added`);
    return { access: out, wider };
  }

  /**
   * The keys in use. A key of the stack gets the form the older release wrote, as long as that gives
   * it no right it does not have now; else, and for a key somebody else holds, the current form stays.
   * @param {string} issuer @param {string} saved @param {string} live @param {string[]} notes
   */
  static #keptKeys(issuer, saved, live, notes) {
    const old = SetupContext.keyEntries(saved);
    return SetupContext.keyEntries(live).flatMap((k) => {
      if (!Credentials.#STACK_HOLDERS.has(k.holder)) return [k];
      const before = old.find((x) => x.holder === k.holder);
      if (!before) return [];
      if (Credentials.within(issuer, before, k)) return [{ ...before, secret: k.secret, expires: k.expires }];
      notes.push(`${issuer}: key "${k.holder}" keeps its current rights (${[k.role || 'readwrite', k.scopes].filter(Boolean).join(', ')}); the older configuration gave it more or others`);
      return [k];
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
