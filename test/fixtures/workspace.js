import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SERVICES } from '../../src/manifest.js';
import { Stack } from '../../src/stack.js';

const WORKSPACE = resolve(import.meta.dirname, '..', '..', '..');

/** Temporary workspaces `setup` and `up` run in: real `.env.example` files, the real console sources, no commands. */
export class WorkspaceFixture {
  /** @param {string} base Directory the workspaces are created under. */
  static create(base) {
    const root = mkdtempSync(join(base, 'ws-'));
    const stackDir = join(root, 'atc-stack');
    mkdirSync(stackDir);
    for (const s of SERVICES) {
      const dir = join(root, s.id);
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
      writeFileSync(join(dir, 'package.json'), '{"version":"0.0.0","type":"module"}');
      writeFileSync(join(dir, 'ecosystem.config.cjs'), `module.exports = { apps: [{ name: '${s.id}' }] };\n`);
      copyFileSync(join(WORKSPACE, s.id, '.env.example'), join(dir, '.env.example'));
    }
    const console_ = join(root, 'atc-console');
    rmSync(join(console_, 'node_modules'), { recursive: true });
    for (const name of ['src', 'node_modules']) symlinkSync(join(WORKSPACE, 'atc-console', name), join(console_, name), 'dir');
    copyFileSync(join(WORKSPACE, 'atc-console', 'package.json'), join(console_, 'package.json'));
    writeFileSync(join(console_, 'server.mjs'), '// wrapper\n');
    for (const [id, file] of [['atc-auth', 'jwt-private.pem'], ['atc-audit', 'anchor-private.pem']]) {
      mkdirSync(join(root, id, 'keys'), { recursive: true });
      writeFileSync(join(root, id, 'keys', file), 'x');
    }
    /** @type {string[][]} */ const calls = [];
    const stack = new Stack({ root, stackDir, log: () => {}, exec: async (_cwd, argv) => { calls.push(argv); return { code: 0, out: '[]' }; }, probePort: async () => false,
      fetch: /** @type {typeof fetch} */ (/** @type {unknown} */ (async () => new Response(null, { status: 200 }))) });
    return { root, stackDir, stack, calls };
  }
}
