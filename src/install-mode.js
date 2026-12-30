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
   * Every setting a local setup loosens, with the value that does: session cookies over plain http,
   * and outbound calls to plain-http and to private and loopback targets (for which it also puts this
   * host's names on `TARGET_ALLOWED_HOSTS`). They are meant for services only this host can reach.
   */
  static RELAXED = Object.freeze({ COOKIE_SECURE: false, TARGET_ALLOW_HTTP: true, TARGET_ALLOW_PRIVATE: true });

  /**
   * @param {string} root
   * @returns {{ host: string, local: boolean|null, installed: boolean, unfinished?: { everyHost: boolean } }}
   *   `local` is `null` when the files disagree. `unfinished`: a change to public stopped between two
   *   files, so services may still be loosened; the next setup finishes it (`everyHost`: with `host` for all).
   */
  static read(root) {
    const load = (/** @type {string} */ id) => (existsSync(join(root, id, '.env')) ? EnvFile.load(join(root, id, '.env')) : null);
    const consoleEnv = load('atc-console');
    const installed = SERVICES.some((s) => existsSync(join(root, s.id, '.env')));
    if (!installed) return { host: InstallMode.DEFAULT_HOST, local: true, installed };
    const recorded = /^(local|public|becoming-public|becoming-public-on) (\S+)$/.exec(consoleEnv?.lines.find((l) => l.startsWith(InstallMode.MARK))?.slice(InstallMode.MARK.length) ?? '');
    if (recorded?.[1].startsWith('becoming')) return { host: recorded[2], local: false, installed, unfinished: { everyHost: recorded[1] === 'becoming-public-on' } };
    if (recorded) return { host: recorded[2], local: recorded[1] === 'local', installed };

    const own = load('atc-gateway')?.get('HOST');
    const issuer = /^http:\/\/(.+):3000$/.exec(load('atc-auth')?.get('JWT_ISSUER') ?? '')?.[1];
    const host = issuer ?? (own && !InstallMode.wildcard(own) ? own : InstallMode.DEFAULT_HOST);
    const cookies = consoleEnv?.get('COOKIE_SECURE');
    const outbound = load('atc-scheduler')?.get('TARGET_ALLOW_HTTP');
    const says = new Set([...(cookies === undefined ? [] : [cookies === 'false']), ...(outbound === undefined ? [] : [outbound === 'true'])]);
    return { host, local: says.size > 1 ? null : [...says][0] ?? true, installed };
  }

  /**
   * The mode a writing command uses: what the operator typed, else the installation's own. Judged by
   * the result, never by which flag led to it (every combination is a row in test/install-mode.test.js):
   *
   * | resulting kind                         | every resulting `HOST` on loopback | one elsewhere |
   * | -------------------------------------- | ---------------------------------- | ------------- |
   * | local (typed, recorded, first setup)   | local, {@link InstallMode.RELAXED} | refused       |
   * | public, and it was one before          | public, the operator's values stay | the same      |
   * | public, and it was not known to be one | public, everything relaxed closed  | the same      |
   * | undecided (nothing typed)              | refused                            | refused       |
   *
   * A typed `--host` is the `HOST` of every service; without it each keeps its own.
   * @param {string} root @param {{ host?: string, local?: boolean }} asked
   * @returns {{ host: string, local: boolean, keepHosts: boolean, keepKind: boolean, closing: boolean }}
   *   `keepHosts`: every service keeps the `HOST` it has; `keepKind`: `local` was not asked for;
   *   `closing`: an installation not known to be public becomes a public one, or finishes becoming one.
   */
  static resolve(root, { host, local }) {
    const own = InstallMode.read(root);
    const kind = local ?? own.local;
    if (kind === null) throw new InstallModeError('it cannot be told whether this installation is a local or a public one: COOKIE_SECURE in atc-console/.env and TARGET_ALLOW_HTTP in atc-scheduler/.env disagree. Nothing was changed. Run the same command once with "-- --public" or "-- --local"; the answer is then recorded.');
    const mode = { host: host ?? own.host, local: kind, keepHosts: host === undefined && own.installed, keepKind: local === undefined, closing: own.installed && !kind && (own.local !== false || own.unfinished !== undefined) };
    if (!kind && host === undefined && own.unfinished?.everyHost) mode.keepHosts = false;
    if (!kind) return mode;
    if (host !== undefined && !InstallMode.loopback(host)) throw new InstallModeError(`--host ${host} makes the services reachable from other hosts, but this is a local installation, whose settings are only safe on loopback. Nothing was changed. Add --public for a server, or use --host 127.0.0.1.`);
    const open = host === undefined ? InstallMode.#elsewhere(root, InstallMode.DEFAULT_HOST) : [];
    if (open.length) throw new InstallModeError(`a local installation loosens settings that are only safe on loopback, and these services listen elsewhere: ${open.join(', ')}. Nothing was changed. Add --public if this is a server, --host 127.0.0.1 to move every service to loopback, or set HOST=127.0.0.1 in the .env of the ones named.`);
    // The recorded address is of no use when every service has been moved off it.
    return { ...mode, host: InstallMode.loopback(mode.host) ? mode.host : InstallMode.DEFAULT_HOST };
  }

  /**
   * Whether settings may be loosened as the files are now: a local installation, all of it on loopback.
   * @param {string} root
   */
  static relaxed(root) {
    const own = InstallMode.read(root);
    return own.local === true && InstallMode.#elsewhere(root, own.host).length === 0;
  }

  /** The services that will not listen on loopback only. @param {string} root @param {string} missing What a file without a `HOST` is given. */
  static #elsewhere(root, missing) {
    return InstallMode.#envs(root).filter(([, env]) => !InstallMode.loopback(env.get('HOST') ?? missing)).map(([id, env]) => `${id} (HOST=${env.get('HOST') ?? ''})`);
  }

  /** @param {import('./env-file.js').EnvFile} env @param {{ host: string, local: boolean }} mode */
  static record(env, { host, local }) {
    InstallMode.#mark(env, `${local ? 'local' : 'public'} ${host}`);
  }

  /**
   * What the files say while an installation is becoming public: not known to be public yet.
   * @param {import('./env-file.js').EnvFile} env @param {{ host: string, keepHosts: boolean }} mode
   */
  static recordUnfinished(env, { host, keepHosts }) {
    InstallMode.#mark(env, `${keepHosts ? 'becoming-public' : 'becoming-public-on'} ${host}`);
  }

  /** @param {import('./env-file.js').EnvFile} env @param {string} text */
  static #mark(env, text) {
    env.lines = [`${InstallMode.MARK}${text}`, ...env.lines.filter((l) => !l.startsWith(InstallMode.MARK))];
  }

  /**
   * The services that have a loosened setting on although they do not listen on loopback only.
   * @param {string} root
   * @returns {string[]} one entry per service, with the settings
   */
  static exposed(root) {
    return InstallMode.#envs(root).flatMap(([id, env]) => {
      if (InstallMode.loopback(env.get('HOST'))) return [];
      const on = Object.entries(InstallMode.RELAXED).filter(([name, value]) => /^(1|true)$/.test(env.get(name) || String(!value)) === value).map(([name]) => `${name}=${env.get(name)}`);
      return on.length ? [`${id} (HOST=${env.get('HOST') ?? ''}): ${on.join(', ')}`] : [];
    });
  }

  /** @param {string} root @returns {[string, EnvFile][]} */
  static #envs(root) {
    return SERVICES.filter((s) => existsSync(join(root, s.id, '.env'))).map((s) => [s.id, EnvFile.load(join(root, s.id, '.env'))]);
  }

  /** Whether only this host can connect to a service with this `HOST`; without one a service listens everywhere. @param {string|undefined} host */
  static loopback(host) {
    return /^(localhost|::1|127(\.\d{1,3}){3})$/.test(host ?? '');
  }

  /** @param {string} host */
  static wildcard(host) {
    return host === '' || host === '0.0.0.0' || host === '::';
  }
}
