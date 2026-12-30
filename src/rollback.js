import { existsSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Checkouts } from './checkouts.js';
import { Credentials } from './credentials.js';
import { EnvFile } from './env-file.js';
import { SERVICES } from './manifest.js';
import { REPOSITORIES } from './repository-catalog.js';
import { SetupContext } from './setup-context.js';
import { Snapshot } from './snapshot.js';
import { Stack } from './stack.js';
import { Upgrade } from './upgrade.js';
import { UpgradeJournal } from './upgrade-journal.js';

export class RollbackError extends Error {}

/**
 * `stack rollback <snapshot dir>`: back to the release a snapshot was taken on, code, configuration
 * and data together. `restore` alone cannot do that: it keeps the code, which migrates the restored
 * databases again when it starts.
 *
 * 1. Check, changing nothing: the snapshot, a clean tree in every repository, the commits to go to.
 *    They come from the upgrade that took the snapshot ({@link UpgradeJournal}), else from the
 *    snapshot itself, else from the release tag of the version it was taken on.
 *    Where a key that protects stored data was replaced since, or a variable was set the old release
 *    does not know, the operator has to decide ({@link Credentials}).
 * 2. Stop every service and wait until the ports are closed.
 * 3. Check out the old commits (detached) and install their dependencies; write the configuration
 *    decided on in step 1: what the upgrade changed is undone, and nothing else. The gateway's routes
 *    and the console's list of services stay as they are, also in step 4.
 * 4. Restore the data, which the old code opens first, from copies: it refuses a schema it does not
 *    know. Then compare every database on disk with the code once more.
 * 5. Move this checkout back too, and let the old stack start the services in the topology they had.
 *
 * Up to step 4 a failure puts code and configuration back and starts the services again. After it the
 * only way is forward: everything stays stopped, and running the same command again continues.
 * The copies of the configuration are removed at the end.
 */
export class Rollback {
  /**
   * @param {object} o
   * @param {string} o.root @param {string} o.stackDir
   * @param {Pick<Stack, 'down'|'up'|'busyPorts'|'splitRunning'>} o.stack
   * @param {import('./checkouts.js').Checkouts['exec']} [o.exec]
   * @param {(line: string) => void} [o.log]
   * @param {readonly { id: string }[]} [o.repositories]
   * @param {(argv: string[]) => Promise<number>} [o.reexec] Runs `bin/stack.js` from the old checkout.
   * @param {Snapshot} [o.snapshot]
   */
  constructor({ root, stackDir, stack, exec = Stack.exec, log = (line) => console.log(line), repositories = REPOSITORIES, reexec, snapshot }) {
    this.root = root;
    this.stack = stack;
    this.exec = exec;
    this.log = log;
    this.repositories = repositories;
    this.checkouts = new Checkouts({ root, stackDir, exec });
    this.journal = new UpgradeJournal({ root, stackDir });
    this.snapshot = snapshot ?? new Snapshot({ root, exec, log });
    this.reexec = reexec ?? ((argv) => Upgrade.spawnStack(stackDir, argv));
  }

  /**
   * @param {string} snapshotDir @param {{ dryRun?: boolean, credentials?: import('./credentials.js').CredentialMode }} [o]
   *   `dryRun`: print the plan and change nothing. `credentials`: `keep`: replaced keys that protect stored data go back
   *   with it, all others stay; `old`: the whole configuration of then. Without it the first case is refused.
   * @returns {Promise<{ code: number, plan: { id: string, from: string, to: string }[] }>}
   */
  async run(snapshotDir, { dryRun = false, credentials } = {}) {
    const dir = resolve(snapshotDir);
    const manifest = this.snapshot.check(dir);
    const last = this.journal.read();
    if (!dryRun) this.journal.sweep();
    const resumed = last?.kind === 'rollback' && !last.completed ? last : null;
    if (resumed && resumed.snapshot !== dir) throw new RollbackError(`a rollback to ${resumed.snapshot} is unfinished; finish that one first: "npm run rollback -- ${resumed.snapshot}"`);
    const upgrade = last?.kind === 'upgrade' && last.snapshot !== null && resolve(last.snapshot) === dir ? last : null;

    const pm2 = await this.exec(this.root, ['pm2', '--version'], { stdio: 'pipe' }).catch(() => ({ code: 1, out: '' }));
    if (pm2.code !== 0) throw new RollbackError('pm2 is not installed; "rollback" stops and starts the services under PM2');
    const plan = await this.#plan(resumed?.to ?? { ...manifest.code, ...upgrade?.from }, manifest);
    this.log(`rollback to the snapshot of ${manifest.createdAt}${resumed ? '; continues the unfinished rollback' : ''}`);
    for (const p of plan) this.log(`  ${p.id.padEnd(Stack.ID_WIDTH)} ${p.from === p.to ? 'unchanged' : `${p.from.slice(0, 12)} -> ${p.to.slice(0, 12)}`}`);
    if (resumed && credentials && credentials !== resumed.credentials) throw new RollbackError(`the unfinished rollback was started ${resumed.credentials ? `with --${resumed.credentials}-credentials` : 'without a choice of credentials'} and continues that way; run it again without another choice. Nothing was changed.`);
    const mode = resumed ? resumed.credentials : credentials;
    const edited = resumed?.config && !resumed.data ? this.journal.editedSince() : [];
    if (edited.length) throw new RollbackError(`${edited.join(', ')} changed after the rollback was interrupted, and it would overwrite that. Nothing was changed. Put back the file from ${join(this.journal.dir, 'replaced')}, finish the rollback, and make the change again afterwards`);
    const choice = resumed ? null : await this.#configuration(dir, { upgrade, mode, dryRun, plan });
    if (dryRun) return { code: 0, plan };

    /** @type {import('./upgrade-journal.js').JournalState} */
    const state = resumed ?? {
      version: 1, kind: 'rollback', snapshot: dir, splitWorkers: upgrade?.splitWorkers || await this.stack.splitRunning(),
      from: Object.fromEntries(plan.map((p) => [p.id, p.from])), to: Object.fromEntries(plan.map((p) => [p.id, p.to])), done: [], config: upgrade?.config ?? false, previous: last, completed: false, ...choice,
    };
    if (!state.config) this.log('the snapshot belongs to no upgrade that changed the configuration, so the .env files stay as they are');
    if (!resumed) {
      // The configuration of both sides is on disk before the first change.
      if (state.config) this.journal.saveConfig('replaced');
      this.journal.write(state);
    }

    const again = `Every service is stopped. After fixing the cause run "npm run rollback -- ${dir}" again, it continues here`;
    try {
      this.log('stopping every service');
      await this.stack.down();
      const open = await this.stack.busyPorts(undefined, Stack.PORT_CLOSE_WAIT_MS);
      if (open.length) throw new RollbackError(`${open.map((b) => `${b.id} still listens on ${b.host}:${b.port}`).join(', ')}; stop that process`);
      for (const p of plan) if (p.id !== 'atc-stack') await this.#move(state, p);
      if (!state.applied) {
        if (state.config) this.journal.restoreConfig('target');
        await this.#accepted(state);
        state.applied = true;
        this.journal.write(state);
        if (state.config) this.log(mode === 'old' ? 'configuration: as it was before the upgrade' : 'configuration: what the upgrade changed is undone; what was changed since stays, credentials included');
      }
    } catch (err) {
      if (state.data) throw new RollbackError(`rollback stopped: ${Rollback.#message(err)}. ${again}.`, { cause: err });
      return this.#undo(state, err);
    }
    await this.#data(dir, manifest, state, again);

    try {
      const own = plan.find((p) => p.id === 'atc-stack');
      if (own) await this.#move(state, own);
    } catch (err) {
      throw new RollbackError(`rollback stopped: the data and every service are back, but ${Rollback.#message(err)}. ${again}.`, { cause: err });
    }
    // The old stack knows no journal: from here on "up" is all that is left, and it can be repeated.
    if (state.replacedData?.length) {
      this.journal.remove('replaced');
      this.log(`${state.replacedData.join(', ')} went back with the data. What was written since (the .before-restore copies) needs the replaced values, so the configuration before this rollback stays in ${join(this.journal.dir, 'replaced')}; delete it when you do not need those copies. The next upgrade removes it too.`);
    } else this.journal.remove();
    const kept = state.credentials !== 'old' ? new Map(SERVICES.map((s) => [`${s.id}/.env`, this.journal.reader()(`${s.id}/.env`) ?? ''])) : null;
    const code = await this.reexec(['up', '--root', this.root, ...(state.splitWorkers ? ['--split-workers'] : [])]);
    const widened = kept ? Credentials.widened(kept, this.journal.reader()) : [];
    if (widened.length) {
      this.log(`WARNING: while starting, the older stack issued keys again or gave them more rights than before the rollback: ${widened.join('; ')}. Limit them again and restart these services`);
    }
    this.log(code === 0 ? 'rollback complete' : `the old release is in place, but not every service is ready; inspect "pm2 logs <id>" and run "npm run up${state.splitWorkers ? ' -- --split-workers' : ''}" again`);
    return { code: code || (widened.length ? 1 : 0), plan };
  }

  /**
   * Decide on the configuration to go on with and keep it ({@link UpgradeJournal#saveTarget}); stops on
   * what cannot be decided here. The configuration in use is not changed.
   * @param {string} dir
   * @param {{ upgrade: import('./upgrade-journal.js').JournalState|null, mode?: import('./credentials.js').CredentialMode, dryRun: boolean, plan: { id: string, to: string }[] }} o
   * @returns {Promise<Pick<import('./upgrade-journal.js').JournalState, 'credentials'|'anchorsKept'|'keepFiles'|'replacedData'|'check'>>}
   */
  async #configuration(dir, { upgrade, mode, dryRun, plan }) {
    const files = this.snapshot.keyFiles(dir);
    const secrets = this.#credentials(upgrade?.edited);
    const merged = upgrade?.config ? secrets.merge({ anchorsKept: files.anchorsKept, dataBack: mode !== undefined }) : null;
    const old = mode === 'old' && merged ? secrets.restored() : null;
    /** @type {string[]} */ const stop = [];
    if (mode === 'old') {
      stop.push(...old?.problems ?? []);
      this.log('THE CREDENTIALS OF THAT TIME COME BACK, also any that were replaced because they leaked, removed or limited since');
    } else {
      stop.push(...merged?.problems ?? []);
      for (const { id, name } of merged?.unknown ?? []) {
        const commit = plan.find((p) => p.id === id)?.to;
        const known = commit !== undefined && (await this.exec(this.checkouts.dir(id), ['git', 'grep', '-q', '-w', '-e', name, commit, '--', '.env.example', 'src'], { stdio: 'pipe' })).code === 0;
        if (!known) stop.push(`${id}: ${name} was set since, and the older release does not know it; take it out of the .env if the older release may run without it`);
      }
      const data = [...merged?.data ?? [], ...(files.anchorsKept ? [] : files.data)];
      if (data.length && mode === undefined) stop.push(`keys that protect stored data were replaced since: ${data.join(', ')}; the restored data can only be read with the old ones. Add --keep-credentials to let these go back and keep every other credential in use`);
    }
    let decided = false;
    try {
      if (!stop.length && mode !== 'old') {
        if (merged) this.journal.saveTarget(undefined, merged.texts);
        stop.push(...await this.#unloadable(plan, merged !== null, secrets));
      } else if (!stop.length && old) this.journal.saveTarget('config', old.texts);
      if (stop.length) {
        const text = mode === 'old' ? stop.join('; ') : `${stop.join('; ')}. --old-credentials brings the whole configuration of that time back instead, also credentials that leaked`;
        if (!dryRun) throw new RollbackError(`rollback refused, nothing was changed: ${text}`);
        this.log(`the rollback will be refused: ${text}`);
      }
      decided = !dryRun;
    } finally {
      this.journal.drop('code', ...(decided ? [] : /** @type {const} */ (['target'])));
    }
    if (mode !== 'old') {
      for (const note of merged?.notes ?? []) this.log(note);
      if (files.changedRules.length) this.log(`${files.changedRules.join(', ')}: stays as it is now`);
    }
    this.log(`the databases bring back users, administrators, sessions and clients as they were then; see "Access in a snapshot" in docs/BACKUP.md for what to check afterwards`);
    return {
      credentials: mode, anchorsKept: files.anchorsKept, keepFiles: mode === 'old' ? [] : files.keep, replacedData: merged?.replacedData ?? [],
      check: mode === 'old' ? [] : (merged?.services ?? []).filter((id) => id !== 'atc-audit' || files.anchorsKept),
    };
  }

  /** @param {string[]} [edited] @param {'replaced'} [live] */
  #credentials(edited, live) {
    return new Credentials({ saved: this.journal.reader('config'), written: this.journal.reader('written'), live: this.journal.reader(live), edited });
  }

  /** The files with access rules, and the class of their service that reads them. @type {Record<string, { file: string, variable: string, module: string, name: string }>} */
  static #RULES = {
    'atc-gateway': { file: 'routes.json', variable: 'ROUTES_FILE', module: 'src/route-table.js', name: 'RouteTable' },
    'atc-console': { file: 'services.json', variable: 'SERVICES_FILE', module: 'src/services/registry.js', name: 'ServiceRegistry' },
  };

  /**
   * The routes and the list of services stay as they are, so the older code has to be able to read
   * them. It is unpacked next to the journal for that, before any service is stopped. Where it does not
   * run with the dependencies installed now, {@link #accepted} asks again after they were replaced.
   * @param {{ id: string, to: string }[]} plan @param {boolean} target whether the `.env` to use is in `target/`
   * @param {Credentials} secrets
   * @returns {Promise<string[]>}
   */
  async #unloadable(plan, target, secrets) {
    /** @type {string[]} */ const out = [];
    for (const { id, to } of plan) {
      const rules = Rollback.#RULES[id];
      if (!rules || (await this.exec(join(this.root, id), ['git', 'cat-file', '-e', `${to}:${rules.module}`], { stdio: 'pipe' })).code !== 0) continue;
      const code = this.journal.folder('code', id);
      const archive = `${code}.tar`;
      for (const argv of [['git', 'archive', '--format=tar', '-o', archive, to], ['tar', '-xf', archive, '-C', code]]) {
        const r = await this.exec(join(this.root, id), argv, { stdio: 'pipe' });
        if (r.code !== 0) throw new RollbackError(`rollback refused, nothing was changed: ${id} of the older release cannot be unpacked: ${r.out.trim()}`);
      }
      const modules = join(this.root, id, 'node_modules');
      if (existsSync(modules)) symlinkSync(modules, join(code, 'node_modules'), 'dir');
      const why = await this.#loads(id, code, target ? join(this.journal.dir, 'target', id, '.env') : join(this.root, id, '.env'), secrets);
      if (why) out.push(`the older ${id} cannot read ${why}`);
    }
    return out;
  }

  /**
   * Let the code in a folder read the rules in use. @param {string} id @param {string} code @param {string} envFile
   * @param {Credentials} secrets @returns {Promise<string|null>} the file and what is wrong with it, or null
   */
  async #loads(id, code, envFile, secrets) {
    const rules = Rollback.#RULES[id];
    const cwd = join(this.root, id);
    if (!existsSync(join(code, rules.module)) || !existsSync(envFile)) return null;
    const file = resolve(cwd, EnvFile.load(envFile).toObject()[rules.variable] || rules.file);
    if (!existsSync(file)) return null;
    const script = `let m; try { m = await import(process.argv[1]); } catch { process.exit(0); } m.${rules.name}?.load?.(process.argv[2]);`;
    const r = await this.exec(cwd, ['node', `--env-file=${envFile}`, '--input-type=module', '-e', script, pathToFileURL(join(code, rules.module)).href, file], { stdio: 'pipe' });
    if (r.code === 0) return null;
    const why = /^\w*Error: .*$/m.exec(r.out)?.[0] ?? 'no reason given';
    return `${id}/${rules.file} as it is now (${secrets.redact(why)}). Change that entry so that it allows no more than now, or remove it`;
  }

  /**
   * A key that was added or changed since may have a form the older release does not know. Its own
   * configuration code reads the merged files before any data is changed, and has to see every key
   * with the role and the limits it has: a limit that is silently dropped would widen it.
   * @param {import('./upgrade-journal.js').JournalState} state
   */
  async #accepted(state) {
    const secrets = this.#credentials(undefined, state.config ? 'replaced' : undefined);
    for (const id of state.credentials === 'old' ? [] : Object.keys(Rollback.#RULES)) {
      const why = await this.#loads(id, join(this.root, id), join(this.root, id, '.env'), secrets);
      if (why) throw new RollbackError(`the older ${id} cannot read ${why}, or go back with --old-credentials`);
    }
    for (const id of state.check ?? []) {
      const cwd = join(this.root, id);
      if (!existsSync(join(cwd, 'src', 'config.js'))) continue;
      const script = "const { Config } = await import('./src/config.js'); const keys = Config?.fromEnv?.()?.apiKeys;"
        + " if (Array.isArray(keys)) console.log('KEYS ' + JSON.stringify(keys.map((k) => [k.id, k.role, Object.values(k).find(Array.isArray) ?? null, Object.values(k).includes(true)])));";
      const r = await this.exec(cwd, ['node', '--env-file=.env', '--input-type=module', '-e', script], { stdio: 'pipe' });
      if (r.code === 0) {
        const read = /^KEYS (.*)$/m.exec(r.out)?.[1];
        const variable = SetupContext.service(id).keysVar;
        if (!read || !variable) continue;
        /** @type {Map<string, [string, string, string[]|null, boolean]>} */ const seen = new Map(JSON.parse(read).map((/** @type {any} */ k) => [k[0], k]));
        const env = EnvFile.parse(this.journal.reader()(`${id}/.env`) ?? '');
        const admins = (env.get('ADMIN_KEYS') ?? '').split(',').map((x) => x.trim());
        const lost = SetupContext.keyEntries(env.get(variable)).filter((k) => {
          const [, role, scopes, flag] = seen.get(k.holder) ?? [];
          return role !== (admins.includes(k.holder) ? 'admin' : k.role || 'readwrite') || (k.scopes !== '' && (scopes ? scopes.join('+') !== k.scopes : !flag));
        });
        if (!lost.length) continue;
        throw new RollbackError(`the older ${id} does not know the rights of ${lost.map((k) => `key "${k.holder}"`).join(', ')} and would give it others. Remove or replace that key first, or go back with --old-credentials`);
      }
      const why = /^\w*Error: .*$/m.exec(r.out)?.[0] ?? 'no reason given';
      throw new RollbackError(`the older ${id} does not accept the configuration in use now (${secrets.redact(why)}). Change that first, or go back with --old-credentials`);
    }
  }

  /**
   * Restore the data and check that the code fits all of it.
   * @param {string} dir @param {any} manifest @param {import('./upgrade-journal.js').JournalState} state @param {string} again
   */
  async #data(dir, manifest, state, again) {
    const first = !state.data;
    state.data = true;
    this.journal.write(state);
    let result;
    try {
      result = await this.snapshot.restore(dir, { keep: state.keepFiles ?? [] });
    } catch (err) {
      // Refused by the validation, before this run touched a file.
      if (!first) throw new RollbackError(`rollback stopped: ${Rollback.#message(err)}. ${again}.`, { cause: err });
      return this.#undo(state, err);
    }
    if (result.outcome === 'rolled_back' && first) return this.#undo(state, new Error(`restoring ${result.failed?.service}/${result.failed?.path} failed: ${result.failed?.error}`));
    if (result.outcome !== 'restored') {
      throw new RollbackError(`rollback stopped: restoring ${result.failed?.service}/${result.failed?.path} failed: ${result.failed?.error}${result.rollbackFailed.length ? `, and the state of ${result.rollbackFailed.map((r) => `${r.service}/${r.path}`).join(', ')} is unknown: compare it with its .before-restore-${result.runId} copy` : ''}. ${again}.`);
    }
    const { moved, unfit } = await this.snapshot.fitToCode(manifest);
    for (const line of moved) this.log(line);
    if (unfit.length) throw new RollbackError(`rollback stopped, the data does not fit the code: ${unfit.join('; ')}. ${again}.`);
    this.log(`data: ${result.restored.length} items restored; the replaced ones are kept as .before-restore-${result.runId}`);
  }

  /**
   * Nothing of the data was changed: put code and configuration back and start the services again.
   * @param {import('./upgrade-journal.js').JournalState} state @param {unknown} cause @returns {Promise<never>}
   */
  async #undo(state, cause) {
    this.log(`rollback failed: ${Rollback.#message(cause)}; putting everything back`);
    try {
      state.data = false;
      state.applied = false;
      this.journal.write(state);
      for (const { id } of this.repositories) {
        if (!state.from[id] || state.from[id] === state.to[id]) continue;
        const moved = await this.checkouts.head(id) !== state.from[id];
        const install = moved || state.done.includes(id);
        state.done = state.done.filter((d) => d !== id);
        this.journal.write(state);
        if (moved) await this.checkouts.git(id, ['checkout', '-q', ...(await this.#mainIsAt(id, state.from[id]) ? ['main'] : ['--detach', state.from[id]])]);
        if (install) await this.#install(id);
      }
      if (state.config) this.journal.restoreConfig('replaced');
      // As if this run had not been: the upgrade can still be continued, or rolled back.
      if (state.previous) this.journal.write(state.previous);
      else this.journal.remove();
      this.journal.drop('replaced', 'target');
    } catch (err) {
      throw new RollbackError(`rollback failed: ${Rollback.#message(cause)}. Putting the code back failed too: ${Rollback.#message(err)}. No data was changed. Every service is stopped; after fixing the cause run the same command again.`, { cause });
    }
    const up = await this.stack.up({ splitWorkers: state.splitWorkers });
    throw new RollbackError(`rollback failed, no data was changed: ${Rollback.#message(cause)}. The newer release is in place again${up.ok ? ' and every service is ready' : ', but not every service is ready; inspect "pm2 logs <id>"'}.`, { cause });
  }

  /**
   * Where every repository goes, after checking that it can: nothing is changed here.
   * @param {Record<string, string>} wanted @param {any} manifest
   */
  async #plan(wanted, manifest) {
    const versions = [...new Set(manifest.entries.map((/** @type {any} */ e) => e.packageVersion))];
    const inSnapshot = new Set(manifest.entries.map((/** @type {any} */ e) => e.service));
    /** @type {{ id: string, from: string, to: string }[]} */ const plan = [];
    /** @type {string[]} */ const problems = [];
    for (const id of [...this.repositories.map((r) => r.id), 'atc-stack']) {
      const from = await this.checkouts.head(id);
      const changes = await this.checkouts.changes(id);
      if (changes.length) { problems.push(`${id} has uncommitted changes: ${changes.join(', ')}`); continue; }
      let to = wanted[id];
      if (to === undefined && versions.length === 1) {
        const tag = `refs/tags/v${versions[0]}`;
        if (!await this.checkouts.has(id, tag)) await this.checkouts.fetch(id).catch(() => {});
        if (await this.checkouts.has(id, tag)) to = await this.checkouts.git(id, ['rev-parse', `${tag}^{commit}`]);
      }
      if (to === undefined && !inSnapshot.has(id) && !['atc-service-core', 'atc-stack'].includes(id)) {
        this.log(`${id}: the snapshot knows nothing of it, so it was added later; it stays as it is and the older stack does not start it`);
        continue;
      }
      if (to === undefined) { problems.push(`${id}: neither the snapshot nor a release tag says which commit it was on`); continue; }
      if (!await this.checkouts.has(id, to)) await this.checkouts.fetch(id).catch(() => {});
      if (!await this.checkouts.has(id, to)) { problems.push(`${id} does not have commit ${to.slice(0, 12)}, also after a fetch`); continue; }
      plan.push({ id, from, to });
    }
    if (problems.length) throw new RollbackError(`rollback refused, nothing was changed: ${problems.join('; ')}`);
    return plan;
  }

  /** @param {import('./upgrade-journal.js').JournalState} state @param {{ id: string, from: string, to: string }} p */
  async #move(state, p) {
    if (state.done.includes(p.id) || state.from[p.id] === p.to) return;
    this.log(`${p.id}: checkout ${p.to.slice(0, 12)} and npm ci`);
    if (p.from !== p.to) await this.checkouts.detach(p.id, p.to);
    await this.#install(p.id);
    state.done.push(p.id);
    this.journal.write(state);
  }

  /** Dependencies, and for the console the build it is served from. @param {string} id */
  async #install(id) {
    await this.checkouts.install(id);
    if (id === 'atc-console') await this.checkouts.run(id, ['npm', 'run', 'build']);
  }

  /** @param {string} id @param {string} commit */
  async #mainIsAt(id, commit) {
    const main = await this.exec(this.checkouts.dir(id), ['git', 'rev-parse', '--verify', '-q', 'refs/heads/main'], { stdio: 'pipe' });
    return main.code === 0 && main.out.trim() === commit;
  }

  /** @param {unknown} err */
  static #message(err) {
    return err instanceof Error ? err.message : String(err);
  }
}
