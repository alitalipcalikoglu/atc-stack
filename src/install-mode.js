import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EnvFile } from './env-file.js';
import { SERVICES } from './manifest.js';

/** The installation's mode cannot be told from its files; nothing was written. */
export class InstallModeError extends Error {}

/**
 * How an installation was set up: the host its services reach each other on, and whether it is a
 * local stack (plain http, generated routes, private targets allowed) or one set up with `--public`.
 * `setup` records both as a comment in `atc-console/.env`. An installation from before 1.47 has no
 * record: the host is the one `setup` wrote into atc-auth's `JWT_ISSUER`, and the kind follows from
 * the two values only a local setup writes. Commands without `--host`, `--public` or `--local` use
 * this, so none of them changes an installation's mode by leaving a flag out.
 */
export class InstallMode {
  static MARK = '# atc-stack installation: ';
  static DEFAULT_HOST = '127.0.0.1';

  /**
   * @param {string} root
   * @returns {{ host: string, local: boolean|null, installed: boolean }} `local` is `null` when the files disagree.
   */
  static read(root) {
    const load = (/** @type {string} */ id) => (existsSync(join(root, id, '.env')) ? EnvFile.load(join(root, id, '.env')) : null);
    const consoleEnv = load('atc-console');
    const installed = SERVICES.some((s) => existsSync(join(root, s.id, '.env')));
    if (!installed) return { host: InstallMode.DEFAULT_HOST, local: true, installed };
    const recorded = /^(local|public) (\S+)$/.exec(consoleEnv?.lines.find((l) => l.startsWith(InstallMode.MARK))?.slice(InstallMode.MARK.length) ?? '');
    if (recorded) return { host: recorded[2], local: recorded[1] === 'local', installed };

    const own = load('atc-gateway')?.effective('HOST');
    const issuer = /^http:\/\/(.+):3000$/.exec(load('atc-auth')?.effective('JWT_ISSUER') ?? '')?.[1];
    const host = issuer ?? (own && !InstallMode.wildcard(own) ? own : InstallMode.DEFAULT_HOST);
    const cookies = consoleEnv?.effective('COOKIE_SECURE');
    const outbound = load('atc-scheduler')?.effective('TARGET_ALLOW_HTTP');
    const says = new Set([...(cookies === undefined ? [] : [cookies === 'false']), ...(outbound === undefined ? [] : [outbound === 'true'])]);
    return { host, local: says.size > 1 ? null : [...says][0] ?? true, installed };
  }

  /**
   * The mode a writing command uses: what the operator typed, else the installation's own.
   * @param {string} root @param {{ host?: string, local?: boolean }} asked
   * @returns {{ host: string, local: boolean, keepHosts: boolean, keepKind: boolean }} `keepHosts`: every service keeps the `HOST` it has; `keepKind`: `local` was not asked for.
   */
  static resolve(root, { host, local }) {
    const own = InstallMode.read(root);
    const kind = local ?? own.local;
    if (kind === null) throw new InstallModeError('it cannot be told whether this installation is a local or a public one: COOKIE_SECURE in atc-console/.env and TARGET_ALLOW_HTTP in atc-scheduler/.env disagree. Nothing was changed. Run "npm run setup -- --public" or "npm run setup -- --local" once; the answer is then recorded.');
    return { host: host ?? own.host, local: kind, keepHosts: host === undefined && own.installed, keepKind: local === undefined };
  }

  /** @param {import('./env-file.js').EnvFile} env @param {{ host: string, local: boolean }} mode */
  static record(env, { host, local }) {
    env.lines = env.lines.filter((l) => !l.startsWith(InstallMode.MARK));
    env.lines.unshift(`${InstallMode.MARK}${local ? 'local' : 'public'} ${host}`);
  }

  /** @param {string} host */
  static wildcard(host) {
    return host === '' || host === '0.0.0.0' || host === '::';
  }
}
