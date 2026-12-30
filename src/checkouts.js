import { join } from 'node:path';

/**
 * The repositories of a workspace as git checkouts, for the commands that move them. The stack is
 * one of them, wherever its folder is.
 */
export class Checkouts {
  /**
   * @param {{ root: string, stackDir: string, exec: (cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe' }) => Promise<{ code: number, out: string }> }} o
   */
  constructor({ root, stackDir, exec }) {
    this.root = root;
    this.stackDir = stackDir;
    this.exec = exec;
  }

  /** @param {string} id */
  dir(id) {
    return id === 'atc-stack' ? this.stackDir : join(this.root, id);
  }

  /** @param {string} id */
  head(id) {
    return this.git(id, ['rev-parse', 'HEAD']);
  }

  /** The branch a checkout is on, `null` when its head is detached. @param {string} id */
  async branch(id) {
    const name = await this.git(id, ['rev-parse', '--abbrev-ref', 'HEAD']);
    return name === 'HEAD' ? null : name;
  }

  /**
   * What `git status` lists, one entry per file; empty when the tree is clean. The copies `restore`
   * keeps next to what it replaces are the stack's own and are no change.
   * @param {string} id
   */
  async changes(id) {
    return (await this.git(id, ['status', '--porcelain'])).split('\n').filter((l) => l && !/^\?\? .*\.before-restore-[0-9TZ-]+"?\/?$/.test(l));
  }

  /** Whether the checkout has a commit. @param {string} id @param {string} commit */
  async has(id, commit) {
    return (await this.exec(this.dir(id), ['git', 'cat-file', '-e', `${commit}^{commit}`], { stdio: 'pipe' })).code === 0;
  }

  /** @param {string} id */
  fetch(id) {
    return this.git(id, ['fetch', '-q', 'origin', 'main', '--tags']);
  }

  /** @param {string} id @param {string} commit */
  detach(id, commit) {
    return this.git(id, ['checkout', '-q', '--detach', commit]);
  }

  /** @param {string} id */
  install(id) {
    return this.run(id, ['npm', 'ci', '--no-audit', '--no-fund']);
  }

  /** @param {string} id @param {string[]} args */
  async git(id, args) {
    return (await this.run(id, ['git', ...args])).out.trim();
  }

  /** @param {string} id @param {string[]} argv */
  async run(id, argv) {
    const cwd = this.dir(id);
    const r = await this.exec(cwd, argv, { stdio: 'pipe' });
    if (r.code !== 0) throw new Error(`${argv.join(' ')} failed in ${cwd} (exit ${r.code})\n${r.out.trim().slice(-1000)}`);
    return r;
  }
}
