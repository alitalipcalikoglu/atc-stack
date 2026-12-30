import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { SecretFile } from './secret-file.js';

/**
 * One assignment as it stands in the text.
 * @typedef {object} Assignment
 * @property {string} name
 * @property {number} start       First character of the line it begins on.
 * @property {number} equals
 * @property {number} end         End of its last line, without the newline.
 * @property {number} valueStart  The value as written, quotes included.
 * @property {number} valueEnd
 */

/**
 * A `.env` file. Values are read by the parser behind `node --env-file` itself, so a check sees what
 * the service sees: the last of several assignments counts, `export` and spaces around `=` are
 * allowed, quotes and a trailing `#` comment are not part of the value. `set` leaves one assignment;
 * comments, blank lines and everything else in the file stay as they are.
 */
export class EnvFile {
  static PLACEHOLDER = /^REPLACE_WITH/;

  /** What `set` and `delete` promised; {@link EnvFile#toString} holds the text to it. @type {Map<string, string|undefined>} */
  #promised = new Map();

  /** @type {{ text: string, values: Record<string, string> }|null} */
  #read = null;

  /** @param {string[]} lines */
  constructor(lines) {
    this.lines = lines;
  }

  /** @param {string} path */
  static load(path) {
    return EnvFile.parse(readFileSync(path, 'utf8'));
  }

  /** @param {string} text */
  static parse(text) {
    return new EnvFile(text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));
  }

  /**
   * Change values in a text. Only the variables `map` gives another value differ from it: comments,
   * spacing, `export` prefixes, line endings and the last newline (or its absence) stay.
   * @param {string} text @param {(name: string, value: string) => string} map
   */
  static mapValues(text, map) {
    const file = new EnvFile(text.split('\n'));
    for (const [name, value] of Object.entries(file.toObject())) {
      const next = map(name, value);
      if (next !== value) file.set(name, next);
    }
    return file.#settled();
  }

  /**
   * The value a process started with `--env-file` sees, `undefined` when the file does not set it.
   * @param {string} name
   */
  get(name) {
    const values = this.toObject();
    return Object.hasOwn(values, name) ? values[name] : undefined;
  }

  /** Remove every assignment of a variable. @param {string} name */
  delete(name) {
    this.#promised.set(name, undefined);
    this.#apply(name, undefined);
    return this;
  }

  /** Names of every variable the file sets. */
  keys() {
    return Object.keys(this.toObject());
  }

  /** @param {string} name */
  has(name) {
    return this.get(name) !== undefined;
  }

  /** True when the variable is empty, missing, or still holds the template placeholder. @param {string} name */
  needs(name) {
    const v = this.get(name);
    return v === undefined || v === '' || EnvFile.PLACEHOLDER.test(v) || v.split(',').some((part) => EnvFile.PLACEHOLDER.test(part.split(':')[1] ?? ''));
  }

  /**
   * Give a variable a value, in place of the assignment that counts; the others are removed. A
   * variable that has the value already, once, keeps its line as it is.
   * @param {string} name
   * @param {string} value
   */
  set(name, value) {
    this.#promised.set(name, value);
    this.#apply(name, value);
    return this;
  }

  /** Every variable as a plain object: what a process reading the file sees. */
  toObject() {
    const text = this.lines.join('\n');
    if (this.#read?.text !== text) this.#read = { text, values: /** @type {Record<string, string>} */ ({ ...parseEnv(text) }) };
    return { ...this.#read.values };
  }

  /** The text to save. @throws {Error} when the parser would not read back what was set. */
  toString() {
    const text = this.#settled();
    return text.endsWith('\n') ? text : `${text}\n`;
  }

  /** @param {string} path */
  save(path) {
    SecretFile.write(path, this.toString());
  }

  /**
   * The text, after checking every promise against the parser. Removing one assignment can bring
   * another to light (`A= ` followed by `B=1` reads as A="B=1"), hence the second round.
   */
  #settled() {
    for (let round = 0; round < 2; round += 1) for (const [name, value] of this.#promised) this.#apply(name, value);
    const text = this.lines.join('\n');
    const count = EnvFile.#assignments(text);
    for (const [name, value] of this.#promised) {
      // The value may be a secret, so only the name is told.
      if (this.get(name) !== value || count.filter((a) => a.name === name).length !== (value === undefined ? 0 : 1)) throw new Error(`${name} cannot be written so that Node reads it back; look for an unclosed quote in the file`);
    }
    return text;
  }

  /** @param {string} name @param {string|undefined} value */
  #apply(name, value) {
    let text = this.lines.join('\n');
    const own = EnvFile.#assignments(text).filter((a) => a.name === name);
    if (value === undefined ? own.length === 0 : own.length === 1 && this.get(name) === value) return;
    const kept = value === undefined ? undefined : own.pop();
    if (kept && value === '') {
      // Without the spaces and comment, or the next line is the value; and Node does not read "export NAME=".
      const bare = /^\s*export /.test(text.slice(kept.start, kept.equals)) ? "''" : '';
      text = `${text.slice(0, kept.equals + 1)}${bare}${text.slice(kept.end)}`;
    } else if (kept) text = `${text.slice(0, kept.valueStart)}${EnvFile.#render(name, /** @type {string} */ (value))}${text.slice(kept.valueEnd)}`;
    // From the end, so the earlier positions stay valid; all of them lie before the kept one.
    for (const a of own.reverse()) text = a.end === text.length ? text.slice(0, Math.max(0, a.start - 1)) : `${text.slice(0, a.start)}${text.slice(a.end + 1)}`;
    this.lines = text.split('\n');
    if (value !== undefined && !kept) this.lines.push(...`${name}=${EnvFile.#render(name, value)}`.split('\n'));
  }

  /** @param {string} name @param {string} value */
  static #render(name, value) {
    if (typeof value !== 'string') throw new Error(`${name}: no value to write`);
    if (value === value.trim() && !/[\n#]|^["'`]/.test(value)) return value;
    const quote = ["'", '`', '"'].find((q) => !value.includes(q) && !(q === '"' && value.includes('\\n')));
    if (!quote) throw new Error(`${name}: the value cannot be written to a .env file, it needs quoting and contains every kind of quote`);
    return `${quote}${value}${quote}`;
  }

  /**
   * Where the assignments are, by the rules of Node's parser (test/env-file.test.js compares the two
   * on generated files). Notable: a quoted value ends at the next quote of its kind, on whatever line,
   * and is an ordinary value when there is none; after `NAME=` and a space, the next line is the value.
   * @param {string} text @returns {Assignment[]}
   */
  static #assignments(text) {
    /** @type {Assignment[]} */ const out = [];
    const lineEnd = (/** @type {number} */ at) => { const i = text.indexOf('\n', at); return i === -1 ? text.length : i; };
    const skip = (/** @type {number} */ at) => { while (at < text.length && ' \t\n\r'.includes(text[at])) at += 1; return at; };
    let at = 0;
    while ((at = skip(at)) < text.length) {
      const eol = lineEnd(at);
      const equals = text.indexOf('=', at);
      if (text[at] === '#' || equals === -1 || equals > eol) { at = eol + 1; continue; }
      const name = text.slice(at, equals).trim().replace(/^export /, '').trim();
      const start = text.lastIndexOf('\n', at - 1) + 1;
      const first = equals + 1;
      const own = { name, start, equals, end: eol, valueStart: first, valueEnd: first };
      const value = text[first] === '\n' || text[first] === '\r' ? first : skip(first);
      let next = eol + 1;
      if (value > eol) next = lineEnd(value) + 1; // the next line is taken for the value; writing leaves it alone
      else if (value < eol) {
        const close = '"\'`'.includes(text[value]) ? text.indexOf(text[value], value + 1) : -1;
        own.valueStart = value;
        if (close !== -1) {
          own.valueEnd = close + 1;
          own.end = lineEnd(close);
        } else {
          const comment = text.indexOf('#', value);
          own.valueEnd = value + text.slice(value, comment === -1 || comment > eol ? eol : comment).trimEnd().length;
        }
        next = own.end + 1;
      }
      if (name) out.push(own);
      at = next;
    }
    return out;
  }
}
