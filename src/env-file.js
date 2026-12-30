import { readFileSync } from 'node:fs';
import { SecretFile } from './secret-file.js';

/**
 * A `.env` file as an ordered list of lines. Comments and blank lines are kept; `set` replaces
 * a variable in place or appends it. Values are written verbatim (no quoting), which is what
 * Node's `--env-file` reads back.
 */
export class EnvFile {
  static PLACEHOLDER = /^REPLACE_WITH/;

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
   * Rewrite assignment values in place. Only the values `map` changes differ from `text`: comments,
   * spacing, `export` prefixes, line endings and the last newline (or its absence) stay.
   * @param {string} text @param {(name: string, value: string) => string} map
   */
  static mapValues(text, map) {
    return text.split('\n').map((line) => {
      const m = /^(\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=)(.*?)(\r?)$/.exec(line);
      return m ? `${m[1]}${map(m[2], m[3])}${m[4]}` : line;
    }).join('\n');
  }

  /** Raw value as written (quotes included), so rewriting a file never changes it. @param {string} name */
  get(name) {
    for (const line of this.lines) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (m && m[1] === name) return m[2].trim();
    }
    return undefined;
  }

  /**
   * The value a process started with `--env-file` sees: the last assignment (an `export` prefix
   * allowed), without quotes or a trailing comment. @param {string} name
   */
  effective(name) {
    const assignment = EnvFile.#assignment(name);
    const line = [...this.lines].reverse().find((l) => assignment.test(l));
    if (line === undefined) return undefined;
    const raw = line.replace(assignment, '').trim();
    const quoted = /^(["'])(.*?)\1/.exec(raw);
    return quoted ? quoted[2] : raw.replace(/\s*#.*$/, '');
  }

  /** Remove every assignment of a variable. @param {string} name */
  delete(name) {
    const assignment = EnvFile.#assignment(name);
    this.lines = this.lines.filter((l) => !assignment.test(l));
    return this;
  }

  /** @param {string} name */
  static #assignment(name) {
    return new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
  }

  /** Names of every variable set in the file, in order (comments excluded). */
  keys() {
    return this.lines.flatMap((line) => { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line); return m ? [m[1]] : []; });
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
   * @param {string} name
   * @param {string} value
   */
  set(name, value) {
    const i = this.lines.findIndex((line) => new RegExp(`^\\s*${name}=`).test(line));
    const rendered = `${name}=${value}`;
    if (i === -1) this.lines.push(rendered);
    else this.lines[i] = rendered;
    return this;
  }

  /** Every variable as a plain object, quotes removed (what a process reading the file sees). */
  toObject() {
    /** @type {Record<string, string>} */
    const out = {};
    for (const line of this.lines) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (m) out[m[1]] = EnvFile.#unquote(m[2]);
    }
    return out;
  }

  toString() {
    const text = this.lines.join('\n');
    return text.endsWith('\n') ? text : `${text}\n`;
  }

  /** @param {string} path */
  save(path) {
    SecretFile.write(path, this.toString());
  }

  /** @param {string} raw */
  static #unquote(raw) {
    const v = raw.trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
    return v;
  }
}
