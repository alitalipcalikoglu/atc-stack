import { randomBytes } from 'node:crypto';
import { chmodSync, chownSync, existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/**
 * Writes and protects the generated files that hold secrets (`.env`, `routes.json`, `services.json`,
 * the MCP files). Every write goes to a temporary file next to the target and is renamed over it, so
 * a reader sees the old or the new content, never a part of it, and the result is owner-only (0600).
 */
export class SecretFile {
  static MODE = 0o600;

  /**
   * @param {string} path @param {string} text
   */
  static write(path, text) {
    const staged = SecretFile.#stage(path, text);
    try {
      renameSync(staged.temp, staged.target);
    } finally {
      rmSync(staged.temp, { force: true });
    }
  }

  /**
   * Replace several files as one change. Every new content is staged first, so a full disk or a
   * missing permission stops before anything changed. When a rename fails, the files already
   * renamed get their old content back.
   * @param {{ path: string, text: string }[]} changes
   * @param {{ _fault?: (op: 'stage'|'rename'|'revert', path: string) => boolean }} [o] Test-only failure injection.
   * @throws {Error} naming the files left on the new content, if any; no file content is ever part of the message.
   */
  static writeAll(changes, { _fault = () => false } = {}) {
    const inject = (/** @type {'stage'|'rename'|'revert'} */ op, /** @type {string} */ path) => {
      if (_fault(op, path)) throw new Error(`injected failure: ${op} ${path}`);
    };
    /** @type {{ path: string, temp: string, target: string, before: string }[]} */
    const staged = [];
    /** @type {typeof staged} */
    const done = [];
    let current = '';
    try {
      for (const { path, text } of changes) {
        current = path;
        inject('stage', path);
        const before = readFileSync(path, 'utf8');
        staged.push({ path, before, ...SecretFile.#stage(path, text) });
      }
      for (const s of staged) {
        current = s.path;
        inject('rename', s.path);
        renameSync(s.temp, s.target);
        done.push(s);
      }
    } catch (err) {
      /** @type {string[]} */
      const stuck = [];
      for (const s of done) {
        try {
          inject('revert', s.path);
          SecretFile.write(s.path, s.before);
        } catch {
          stuck.push(s.path);
        }
      }
      const cause = err instanceof Error ? err.message : String(err);
      throw new Error(`could not write ${current} (${cause}); ${stuck.length ? `these files already hold the new content and could not be put back: ${stuck.join(', ')}` : 'no file was changed'}`, { cause: err });
    } finally {
      for (const s of staged) rmSync(s.temp, { force: true });
    }
  }

  /** Remove what a write of this file left next to it when the process was killed. @param {string} path */
  static sweep(path) {
    const target = existsSync(path) ? realpathSync(path) : path;
    if (!existsSync(dirname(target))) return;
    for (const f of readdirSync(dirname(target))) if (f.startsWith(`${basename(target)}.atc-tmp-`)) rmSync(join(dirname(target), f), { force: true });
  }

  /**
   * Make an existing file owner-only. @param {string} path
   * @returns {boolean} true when the mode had to change.
   */
  static restrict(path) {
    if (!existsSync(path) || !(statSync(path).mode & 0o077)) return false;
    chmodSync(path, SecretFile.MODE);
    return true;
  }

  /**
   * A symlinked target keeps its link: the file it points to is replaced. The owner of an existing
   * file is kept where the process may set it, so a run under sudo does not lock the service out.
   * @param {string} path @param {string} text
   */
  static #stage(path, text) {
    const target = existsSync(path) ? realpathSync(path) : path;
    const temp = `${target}.atc-tmp-${randomBytes(6).toString('hex')}`;
    try {
      writeFileSync(temp, text, { mode: SecretFile.MODE, flag: 'wx' });
      chmodSync(temp, SecretFile.MODE);
      if (existsSync(target)) {
        const { uid, gid } = statSync(target);
        try { chownSync(temp, uid, gid); } catch { /* not permitted: the file stays ours */ }
      }
    } catch (err) {
      rmSync(temp, { force: true });
      throw err;
    }
    return { temp, target };
  }
}
