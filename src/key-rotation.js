import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EnvFile } from './env-file.js';
import { SERVICES } from './manifest.js';
import { McpConfig } from './mcp-config.js';
import { SecretFile } from './secret-file.js';
import { SetupContext } from './setup-context.js';

/** A secret the stack generates (`SetupContext#issue`); only such a value is ever overwritten blindly. */
const STACK_SECRET = /^[0-9a-f]{64}$/;

/**
 * Replaces the secret of one or more API keys of an issuer, on both sides, and touches nothing else:
 * only the issuer's key list and the variables that carry that key (in a holder's `.env`, `mcp.env`
 * and `.mcp.json`) change; every other byte of every file stays.
 *
 * Which variable carries which key is asked from the manifest itself: the key gets its new secret in
 * memory, the manifest computes every service's environment (writing nothing, running nothing), and
 * the variables that then contain the new secret are the ones to rewrite. That also repairs a holder
 * that still has an older secret, so running the same rotation again completes a half-written one.
 */
export class KeyRotation {
  /**
   * @param {object} o
   * @param {string} o.root
   * @param {string} o.stackDir
   * @param {(line: string) => void} [o.log]
   * @param {(op: 'stage'|'rename'|'revert', path: string) => boolean} [o._fault] Test-only failure injection.
   */
  constructor({ root, stackDir, log = () => {}, _fault }) {
    this.root = root;
    this.stackDir = stackDir;
    this.log = log;
    this._fault = _fault;
  }

  /**
   * @param {{ issuer: string, holder?: string, all?: boolean, expires?: string|null }} o
   * @returns {Promise<{ changed: string[], holders: string[], unmanaged: string[] }>}
   *   `changed`: services whose `.env` was rewritten; `unmanaged`: rotated holders whose new secret is
   *   written nowhere but in the issuer's list, for the operator to hand out.
   */
  async run({ issuer, holder, all = false, expires }) {
    const ctx = new SetupContext({ root: this.root, host: '127.0.0.1', local: true, run: () => { throw new Error('keys rotate runs no commands'); }, log: this.log });
    const keysVar = SetupContext.service(issuer).keysVar;
    const holders = all ? ctx.holdersOf(issuer) : holder ? [holder] : [];
    if (!holders.length) throw new Error(all ? `${issuer} has issued no keys` : 'name a holder or pass --all');
    const issuerPath = this.#envPath(issuer);
    if (!existsSync(issuerPath)) throw new Error(`${issuer} has no .env; run setup first`);

    const listed = () => new Map(SetupContext.keyEntries(ctx.env(issuer).get(/** @type {string} */ (keysVar))).map((k) => [k.holder, k.secret]));
    const before = listed();
    for (const h of holders) if (!ctx.rekey(issuer, h, { expires })) throw new Error(`${issuer} has no key for "${h}"; see "npm run keys"`);
    const after = listed();
    const keys = holders.map((h) => ({ holder: h, old: /** @type {string} */ (before.get(h)), secret: /** @type {string} */ (after.get(h)) }));
    await ctx.compute({ prepare: false });

    /** @type {Set<string>} */ const written = new Set();
    /** @type {{ path: string, text: string }[]} */ const changes = [];
    /** @type {string[]} */ const changed = [];
    for (const s of SERVICES) {
      const path = this.#envPath(s.id);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      const next = EnvFile.mapValues(text, (name, value) => {
        if (name === s.keysVar) return s.id === issuer ? KeyRotation.#rewriteList(value, keys, expires) : value;
        const computed = ctx.env(s.id).get(name) ?? '';
        let out = value;
        for (const k of keys) {
          if (!computed.includes(k.secret)) continue;
          const replaced = KeyRotation.#replace(out, computed, issuer, k);
          if (replaced !== out) written.add(k.holder);
          out = replaced;
        }
        return out;
      });
      if (next === text) continue;
      changes.push({ path, text: next });
      changed.push(s.id);
    }
    if (holders.includes(McpConfig.HOLDER)) {
      const k = /** @type {typeof keys[number]} */ (keys.find((x) => x.holder === McpConfig.HOLDER));
      const mcp = this.#mcpChanges(issuer, k);
      if (mcp.length) written.add(k.holder);
      changes.push(...mcp);
    }

    try {
      SecretFile.writeAll(changes, { _fault: this._fault });
    } catch (err) {
      const again = `npm run keys -- rotate ${issuer} ${all ? '--all' : holder}${expires === undefined ? '' : ` --expires ${expires ?? 'none'}`}`;
      throw new Error(`keys rotate: ${err instanceof Error ? err.message : String(err)}. Fix the cause (disk space, permissions), then run "${again}" again: it sets a fresh secret on both sides.`, { cause: err });
    }
    return {
      changed, holders,
      // The MCP files are regenerated from the issuers' lists by `mcp:config`, so they are never handed out.
      unmanaged: holders.filter((h) => h !== McpConfig.HOLDER && !written.has(h)),
    };
  }

  /** @param {string} id */
  #envPath(id) {
    return join(this.root, id, '.env');
  }

  /**
   * `mcp.env` and `.mcp.json` with the new secret for this issuer, when they exist.
   * @param {string} issuer @param {{ old: string, secret: string }} k
   */
  #mcpChanges(issuer, k) {
    const mcp = new McpConfig({ stackDir: this.stackDir });
    const variable = `${McpConfig.prefix(issuer)}_API_KEY`;
    const next = (/** @type {string} */ value) => (value === k.old || STACK_SECRET.test(value) ? k.secret : value);
    /** @type {{ path: string, text: string }[]} */
    const out = [];
    for (const [path, rewrite] of /** @type {[string, (text: string) => string][]} */ ([
      [mcp.envPath, (text) => EnvFile.mapValues(text, (name, value) => (name === variable ? next(value) : value))],
      [mcp.jsonPath, (text) => text.replace(new RegExp(`("${variable}"\\s*:\\s*")([^"]*)(")`, 'g'), (_, a, value, b) => `${a}${next(value)}${b}`)],
    ])) {
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      const updated = rewrite(text);
      if (updated !== text) out.push({ path, text: updated });
    }
    return out;
  }

  /**
   * The issuer's key list with the new secrets (and expiry, when asked) in the rotated entries only.
   * @param {string} value @param {{ holder: string, secret: string }[]} keys @param {string|null|undefined} expires
   */
  static #rewriteList(value, keys, expires) {
    return value.split(',').map((part) => {
      const m = /^(\s*["']?)(.*?)(["']?\s*)$/.exec(part);
      if (!m) return part;
      const [, lead, entry, tail] = m;
      const parsed = SetupContext.parseKey(entry);
      const k = keys.find((x) => x.holder === parsed.holder);
      if (!k) return part;
      let next = entry.replace(`:${parsed.secret}`, `:${k.secret}`);
      if (expires !== undefined) next = `${next.replace(/@\d{4}-\d{2}-\d{2}$/, '')}${expires === null ? '' : `@${expires}`}`;
      return `${lead}${next}${tail}`;
    }).join(',');
  }

  /**
   * One holder variable with the new secret. `computed` is what the manifest writes there now.
   * @param {string} value @param {string} computed @param {string} issuer @param {{ old: string, secret: string }} k
   */
  static #replace(value, computed, issuer, k) {
    // Exact token only, and only for a secret long enough not to match by accident.
    if (k.old.length >= 16) {
      const token = new RegExp(`(?<![A-Za-z0-9_-])${k.old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`, 'g');
      if (token.test(value)) return value.replace(token, k.secret);
    }
    if (value.includes(k.secret)) return value;
    if (computed === k.secret) return STACK_SECRET.test(value) ? k.secret : value;
    // A named entry in a composite value (the scheduler's TARGET_KEYS) holding an older secret.
    return value.replace(new RegExp(`(^|,)(\\s*${issuer}:)[0-9a-f]{64}(?=\\s*(,|$))`), (_, sep, name) => `${sep}${name}${k.secret}`);
  }
}
