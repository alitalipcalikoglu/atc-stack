import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPOSITORIES } from './repository-catalog.js';
import { SERVICES } from './manifest.js';
import { Stack } from './stack.js';

/**
 * @typedef {(cwd: string, argv: string[], opts?: { stdio?: 'inherit'|'pipe', env?: Record<string, string> }) => Promise<{ code: number, out: string }>} Exec
 * @typedef {{ version: string, previous: string, tests: Record<string, number>, gated: Record<string, string>, steps: Record<string, unknown>, bumping?: string }} Record_
 * `bumping`: the repository whose files are being changed right now, for a run that is killed there.
 */

export class ReleaseError extends Error {}

/**
 * The local release flow for the whole suite, in three resumable commands:
 *   prepare  bump every repository, tag service-core, push the candidate manifest to `release/v<version>`
 *   verify   integration, contracts, Console smokes, Docker images, candidate install from that branch
 *   publish  tag every repository, move the stack's `main` to the candidate, verify the default install, record the evidence
 *
 * `main` never names a tag that does not exist yet, at any moment. The candidate manifest names the
 * tags of all repositories, so it stays on the release branch until `publish` has pushed them; then the
 * stack's `main` and tag go out in one atomic push. The same for service-core, whose README names its
 * own tag. `main` of a service names only the service-core tag, which is out before.
 *
 * Progress is kept in `.release/v<version>.json` inside stack (untracked), so a failed run can be
 * repeated without redoing finished steps; what an interrupted run had committed but not pushed is
 * pushed by the next one, and files it was in the middle of bumping are put aside in a git stash. Pure text transformations are static and unit-tested.
 *
 * Nothing irreversible happens before every repository has passed its gate: `prepare` first runs
 * `npm ci`, tests, typecheck and the production audit in all of them (the stack suite with
 * `STACK_INTEGRATION=1`), and only then commits, tags and pushes service-core, which is the earliest
 * the tag can go out because every service pins it by that tag. A gate that fails after a bump
 * restores the repository's tracked files, so the step can be run again as the README promises.
 *
 * `prepare` is rerunnable after a late fix. `state.gated` maps each repository to the HEAD sha its
 * gate passed at, so a rerun gates only the repositories whose HEAD moved. The post-bump gate is
 * skipped when the gate already passed at the sha being bumped and the bump touched nothing but
 * `package.json` and `package-lock.json` (the version and the service-core pin: the pinned tag
 * carries the code of the gated service-core commit). A service whose `package.json` is already at
 * the version but whose last commit is a fix gets a new `release: v<version>` commit, and a stack
 * whose last commit is not the candidate (or whose manifest names an older repository commit)
 * gets the candidate regenerated. The previous manifest and notes come from git history when the
 * working tree no longer has them.
 */
export class Release {
  static OWNER = 'alitalipcalikoglu';
  static SEMVER = /^\d+\.\d+\.\d+$/;
  /** Workspace `.env` keys that point at host paths and must not reach a container. */
  static HOST_ONLY_ENV = /^(HOST|DB_PATH|[A-Z_]*_DIR|[A-Z_]*_PATH|[A-Z_]*_FILE)=/; // every *_DIR too (ANCHOR_EXPORT_DIR, WAL_SHIP_DIR, FONTS_DIR): the image has its own defaults
  static CONSOLE_SMOKES = ['build', 'runtime', 'auth', 'm4', 'm5', 'm6', 'm7', 'm7-browser'];
  static INSTALLED_SUITES = ['atc-console', 'atc-notify', 'atc-gateway'];

  /**
   * @param {object} o
   * @param {string} o.root workspace with one folder per repository
   * @param {string} o.stackDir this checkout
   * @param {string} o.version
   * @param {Exec} [o.exec]
   * @param {(line: string) => void} [o.log]
   * @param {(host: string, port: number) => Promise<boolean>} [o.probePort]
   * @param {readonly { id: string, remote: string }[]} [o.repositories]
   */
  constructor({ root, stackDir, version, exec = Release.exec, log = (line) => console.log(line), probePort = Stack.portOpen, repositories = REPOSITORIES }) {
    if (!Release.SEMVER.test(version)) throw new ReleaseError(`version must be X.Y.Z, got "${version}"`);
    this.probePort = probePort;
    this.repositories = repositories;
    this.root = root;
    this.stackDir = stackDir;
    this.version = version;
    this.tag = `v${version}`;
    /** Where the stack candidate lives until its tags exist. */
    this.branch = `release/${this.tag}`;
    this.exec = exec;
    this.log = log;
    this.statePath = join(stackDir, '.release', `${this.tag}.json`);
  }

  // ---------------------------------------------------------------- prepare

  async prepare() {
    const state = this.#state();
    const notes = join(this.stackDir, 'releases', `${this.tag}.md`);
    await this.#onCandidate();
    if (!existsSync(notes)) throw new ReleaseError(`write the release notes first: releases/${this.tag}.md`);
    if (state.previous === this.version) throw new ReleaseError(`${this.version} is already the supported release`);
    if (!Release.greater(this.version, state.previous)) throw new ReleaseError(`${this.version} is not newer than the supported release ${state.previous}`);
    await this.#putAside(state);
    await this.#preflight([`releases/${this.tag}.md`, `installation-manifests/${this.tag}.json`]);
    this.#save(state);

    // Every gate before the first irreversible step (the service-core tag push below). A repository
    // whose HEAD is the sha it last passed at is not gated again.
    this.log('gates: every repository as it stands, before anything is bumped, committed or tagged');
    for (const { id } of this.repositories) await this.#gateOnce(id, this.#dir(id), state);
    await this.#gateOnce('atc-stack', this.stackDir, state, { env: { STACK_INTEGRATION: '1' } });

    const core = this.#dir('atc-service-core');
    const tagged = await this.#remoteTag(core);
    if (tagged && tagged !== (await this.#git(core, ['rev-parse', 'HEAD']))) {
      throw new ReleaseError(`atc-service-core ${this.tag} is already tagged on ${tagged} and HEAD has moved; tags are never moved, so a fix after the core tag needs the next version`);
    }
    if (!(await this.#done(core))) {
      await this.#restoring(core, state, async () => {
        this.#bump(core);
        for (const file of ['README.md', 'VERSIONING.md']) {
          const path = join(core, file);
          writeFileSync(path, Release.retag(readFileSync(path, 'utf8'), `#v${state.previous}`, `#${this.tag}`));
        }
        await this.#run(core, ['npm', 'install', '--package-lock-only', '--no-audit', '--no-fund']);
        await this.#gateBumped('atc-service-core', core, state);
      });
      await this.#commit(core, `release: ${this.tag}`, state);
    }
    await this.#pushTagged(core, await this.#git(core, ['rev-parse', 'HEAD']));

    for (const { id } of this.repositories.filter((r) => r.id !== 'atc-service-core')) {
      const dir = this.#dir(id);
      if (await this.#done(dir)) { await this.#push(dir); continue; }
      await this.#restoring(dir, state, async () => {
        this.#bump(dir);
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        if (pkg.dependencies?.['@atc-web/atc-service-core']) {
          await this.#run(dir, ['npm', 'install', `@atc-web/atc-service-core@github:${Release.OWNER}/atc-service-core#${this.tag}`, '--no-audit', '--no-fund']);
        } else {
          await this.#run(dir, ['npm', 'install', '--package-lock-only', '--no-audit', '--no-fund']);
        }
        await this.#gateBumped(id, dir, state);
      });
      await this.#commit(dir, `release: ${this.tag}`, state);
      await this.#push(dir);
    }

    const stack = this.stackDir;
    if ((await this.#branch(stack)) !== this.branch) await this.#run(stack, ['git', 'checkout', '-q', '-b', this.branch]);
    if (!(await this.#done(stack, `release: ${this.tag} candidate`)) || !(await this.#candidateCurrent())) {
      state.steps = {}; // what was verified is another candidate
      this.#save(state);
      await this.#restoring(stack, state, async () => {
        this.#bump(stack);
        await this.#run(stack, ['npm', 'install', '--package-lock-only', '--no-audit', '--no-fund']);
        for (const path of this.#stackDocs()) writeFileSync(path, Release.retag(readFileSync(path, 'utf8'), state.previous, this.version));
        const manifests = join(stack, 'installation-manifests');
        const previous = JSON.parse(await this.#fromHistory(`installation-manifests/v${state.previous}.json`));
        /** @type {Record<string, string>} */
        const commits = {};
        for (const { id } of this.repositories) commits[id] = await this.#git(this.#dir(id), ['rev-parse', 'HEAD']);
        writeFileSync(join(manifests, `${this.tag}.json`), Release.manifest(previous, this.version, commits, this.repositories));
        writeFileSync(join(manifests, 'supported.json'), `${JSON.stringify({ schemaVersion: 1, release: this.version }, null, 2)}\n`);
        for (const old of [`installation-manifests/v${state.previous}.json`, `releases/v${state.previous}.md`, `releases/v${state.previous}.json`]) {
          if (existsSync(join(stack, old))) await this.#run(stack, ['git', 'rm', '-q', old]);
        }
        await this.#gate('atc-stack', stack, state, { audit: false });
      });
      await this.#commit(stack, `release: ${this.tag} candidate`, state);
    }
    await this.#run(stack, ['git', 'push', '-q', 'origin', `HEAD:refs/heads/${this.branch}`]);
    state.steps.prepared = true;
    this.#save(state);
    this.log(`prepare ${this.tag}: ${this.repositories.length + 1} repositories bumped, service-core tagged, candidate manifest pushed to ${this.branch}; atc-stack stays on that branch until publish`);
    return state;
  }

  // ----------------------------------------------------------------- verify

  async verify() {
    const state = this.#state();
    if (!state.steps.prepared) throw new ReleaseError(`run release:prepare ${this.version} first`);
    const stack = this.stackDir;
    if ((await this.#branch(stack)) !== this.branch) throw new ReleaseError(`atc-stack is not on ${this.branch}; run "git checkout ${this.branch}"`);
    if ((await this.#remoteRef(stack, `refs/heads/${this.branch}`)) !== (await this.#git(stack, ['rev-parse', 'HEAD']))) throw new ReleaseError(`${this.branch} on origin is not the commit checked out here; run release:prepare ${this.version} again`);
    const heads = await this.#heads();
    delete state.steps.verified;
    this.#save(state);
    await this.#run(stack, ['node', 'bin/stack.js', 'setup']);
    const integration = { STACK_INTEGRATION: '1' };
    state.tests['atc-stack'] = Release.passed((await this.#run(stack, ['npm', 'test'], integration)).out);
    await this.#run(stack, ['npm', 'run', '-s', 'contracts:check']);
    state.steps.clientsSmoke = Release.passed((await this.#run(stack, ['npm', 'run', '-s', 'clients:smoke'], integration)).out);
    state.steps.mcpE2e = Release.passed((await this.#run(stack, ['npm', 'run', '-s', 'mcp:e2e'], integration)).out);

    const consoleDir = this.#dir('atc-console');
    await this.#run(consoleDir, ['npm', 'run', '-s', 'build']);
    for (const smoke of Release.CONSOLE_SMOKES) {
      await this.#run(consoleDir, ['node', '--disable-warning=ExperimentalWarning', `scripts/verify-sveltekit-${smoke}.mjs`]);
    }
    state.steps.consoleSmokes = Release.CONSOLE_SMOKES;

    state.steps.docker = await this.#docker();
    state.steps.candidateInstall = await this.#install(['--ref', 'main'], { branch: this.branch });
    const moved = Object.entries(await this.#heads()).filter(([id, sha]) => heads[id] !== sha).map(([id]) => id);
    if (moved.length) throw new ReleaseError(`${moved.join(', ')} moved while it was verified; run release:verify ${this.version} again`);
    state.steps.verified = heads;
    this.#save(state);
    this.log(`verify ${this.tag}: integration, contracts, Console smokes, ${state.steps.docker} Docker images, candidate install OK`);
    return state;
  }

  // ---------------------------------------------------------------- publish

  async publish() {
    const state = this.#state();
    if (!state.steps.verified) throw new ReleaseError(`run release:verify ${this.version} first`);
    const stack = this.stackDir;
    if (await this.#remoteTag(stack)) await this.#toMain(); // an earlier run got that far
    const manifestPath = join(stack, 'installation-manifests', `${this.tag}.json`);
    if (!existsSync(manifestPath)) throw new ReleaseError(`the candidate is not checked out; run "git checkout ${this.branch}" in atc-stack`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const candidate = await this.#git(stack, ['log', '-1', '--format=%H', '--grep', `^release: ${this.tag} candidate$`]);
    /** @type {[string, string, string][]} */
    const targets = Object.entries(manifest.repositories).map(([id, e]) => /** @type {[string, string, string]} */ ([id, this.#dir(id), e.commit]));
    targets.push(['atc-stack', stack, candidate]);
    const others = targets.filter(([id, , commit]) => /** @type {Record<string, string>} */ (state.steps.verified)[id] !== commit).map(([id]) => id);
    if (others.length) throw new ReleaseError(`what was verified is not what would be tagged: ${others.join(', ')}; run release:verify ${this.version} again`);
    // Everything that could stop the last push is checked before the first tag goes out.
    /** @type {[string, string][]} */
    const missing = [];
    for (const [id, dir, commit] of targets) {
      const tagged = await this.#remoteTag(dir);
      if (tagged && tagged !== commit) throw new ReleaseError(`${id} ${this.tag} is already tagged on ${tagged}, the candidate names ${commit}; tags are never moved`);
      if (tagged) continue;
      if ((await this.#git(dir, ['rev-parse', 'HEAD'])) !== commit) throw new ReleaseError(`${id} HEAD moved away from ${commit}`);
      missing.push([dir, commit]);
    }
    if (missing.some(([dir]) => dir === stack)) {
      await this.#run(stack, ['git', 'fetch', '-q', 'origin', 'main']);
      for (const main of ['main', 'origin/main']) if (!(await this.#contains(stack, main, candidate))) throw new ReleaseError(`${main} of atc-stack has commits the candidate does not; run "git merge ${main}" on ${this.branch}, then release:prepare and release:verify again`);
    }
    // The stack is the last entry: its main names every other tag.
    for (const [dir, commit] of missing) await this.#pushTagged(dir, commit, dir === stack ? commit : null);
    await this.#toMain();
    // Once: with the evidence commit on it, `main` is no longer exactly the tag a rerun would look for.
    if (!state.steps.defaultInstall) {
      state.steps.defaultInstall = await this.#install([], { suites: true, reuse: true });
      this.#save(state);
    }

    /** @type {Record<string, { tagObject: string, commit: string }>} */
    const tags = {};
    for (const [id, dir] of targets) {
      tags[id] = { tagObject: await this.#git(dir, ['rev-parse', this.tag]), commit: await this.#git(dir, ['rev-parse', `${this.tag}^{commit}`]) };
    }
    const today = new Date().toISOString().slice(0, 10);
    writeFileSync(join(this.stackDir, 'releases', `${this.tag}.json`), `${JSON.stringify(Release.evidence(state, tags, today), null, 2)}\n`);
    const projectState = join(this.stackDir, 'PROJECT_STATE.md');
    writeFileSync(projectState, Release.projectState(readFileSync(projectState, 'utf8'), this.version, tags, today));
    await this.#run(this.stackDir, ['npm', 'test']);
    const evidence = `docs: record ${this.tag} release evidence`;
    if ((await this.#git(stack, ['log', '-1', '--format=%s'])) !== evidence || (await this.#git(stack, ['status', '--porcelain']))) await this.#commit(stack, evidence, state);
    await this.#push(stack);
    if (await this.#remoteRef(stack, `refs/heads/${this.branch}`)) await this.#run(stack, ['git', 'push', '-q', 'origin', '--delete', this.branch]);
    if (await this.#git(stack, ['branch', '--list', this.branch])) await this.#run(stack, ['git', 'branch', '-q', '-d', this.branch]);
    state.steps.published = true;
    this.#save(state);
    this.log(`publish ${this.tag}: ${targets.length} tags pushed, default install verified, evidence recorded`);
    return state;
  }

  // ------------------------------------------------------- pure transforms

  /** Change only the top-level `"version"` of a package.json text. @param {string} text @param {string} version */
  static bumpJson(text, version) {
    const next = text.replace(/^(\s*"version":\s*")[^"]+(")/m, `$1${version}$2`);
    if (next === text && !text.includes(`"version": "${version}"`)) throw new ReleaseError('package.json has no version field');
    return next;
  }

  /** Replace one exact version string, never a longer number that merely contains it. @param {string} text @param {string} from @param {string} to */
  static retag(text, from, to) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A following dot only protects a longer version (1.15.0.1), never a file stem (v1.15.0.json).
    return text.replace(new RegExp(`(?<![\\d.])${escaped}(?!\\d|\\.\\d)`, 'g'), () => to);
  }

  /** True when `a` is a higher semantic version than `b`. @param {string} a @param {string} b */
  static greater(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] > pb[i];
    return false;
  }

  /**
   * Service ports something is listening on, as `port (service)`; the local stack must be down
   * before a verification install can bind them.
   * @param {(host: string, port: number) => Promise<boolean>} probePort
   */
  static async busyPorts(probePort) {
    const busy = [];
    for (const s of [...SERVICES].sort((a, b) => a.port - b.port)) if (await probePort('127.0.0.1', s.port)) busy.push(`${s.port} (${s.id})`);
    return busy;
  }

  /**
   * The next installation manifest: previous shape, new release, tags and commits, one line per
   * repository. Entries come from the repository catalog, not the previous manifest, so a newly
   * added repository enters the next release and a removed one leaves it.
   * @param {Record<string, unknown>} previous
   * @param {string} version
   * @param {Record<string, string>} commits
   * @param {readonly { id: string, remote: string }[]} [repositories]
   */
  static manifest(previous, version, commits, repositories = REPOSITORIES) {
    const entries = Object.fromEntries(repositories.map(({ id, remote }) => {
      if (!commits[id]) throw new ReleaseError(`no commit for ${id}`);
      return [id, { repository: remote, tag: `v${version}`, commit: commits[id] }];
    }));
    const text = JSON.stringify({ ...previous, release: version, repositories: entries }, null, 2);
    return `${text.replace(/\{\n\s+"repository": ("[^"]+"),\n\s+"tag": ("[^"]+"),\n\s+"commit": ("[^"]+")\n\s+\}/g, (_, r, t, c) => `{ "repository": ${r}, "tag": ${t}, "commit": ${c} }`)}\n`;
  }

  /** `# pass N` from node:test output; throws when anything failed. @param {string} out */
  static passed(out) {
    const pass = /^# pass (\d+)$/m.exec(out);
    const fail = /^# fail (\d+)$/m.exec(out);
    if (!pass || !fail) throw new ReleaseError('test output has no node:test summary');
    if (Number(fail[1]) !== 0) throw new ReleaseError(`${fail[1]} test(s) failed`);
    return Number(pass[1]);
  }

  /**
   * Release evidence written to `releases/v<version>.json`.
   * @param {Record_} state
   * @param {Record<string, { tagObject: string, commit: string }>} tags
   * @param {string} date
   */
  static evidence(state, tags, date) {
    const steps = /** @type {Record<string, any>} */ (state.steps);
    return {
      schemaVersion: 1,
      release: state.version,
      releasedAt: date,
      status: 'verified',
      supersedes: state.previous,
      releasePolicy: 'annotated Git tags; no GitHub Release object and no GitHub Actions',
      releaseMatrix: Object.keys(tags).sort().map((repo) => ({ repo, version: state.version, tag: `v${state.version}`, ...tags[repo] })),
      publication: {
        manifest: `installation-manifests/v${state.version}.json`,
        supportedRelease: state.version,
        stackTagCommit: tags['atc-stack'].commit,
        remoteTagsVerified: Object.keys(tags).length,
        forcePushUsed: false,
        historicalTagsMoved: false,
      },
      tests: {
        repositoryTestsPassed: Object.fromEntries(Object.entries(state.tests).sort(([a], [b]) => a.localeCompare(b))),
        clientsSmoke: steps.clientsSmoke,
        mcpE2e: steps.mcpE2e,
        consoleSmokes: steps.consoleSmokes,
        docker: `${steps.docker}/${SERVICES.length} healthy as non-root node, SIGTERM exit 0`,
        productionAudit: 0,
      },
      candidateInstall: steps.candidateInstall,
      defaultInstall: steps.defaultInstall,
    };
  }

  /**
   * Point PROJECT_STATE.md at the new release: verification line, repository table, current release.
   * @param {string} text
   * @param {string} version
   * @param {Record<string, { commit: string }>} tags
   * @param {string} date
   */
  static projectState(text, version, tags, date) {
    let next = text.replace(/Last source verification: \d{4}-\d{2}-\d{2} \(v[\d.]+\)\./, `Last source verification: ${date} (v${version}).`);
    next = next.replace(/^\| (atc-[a-z-]+) \| ([^|]+?) \| `[0-9a-f]{40}` \| `v[\d.]+` → `[0-9a-f]{40}` \|/gm, (row, id, role) => {
      const commit = tags[id]?.commit;
      return commit ? `| ${id} | ${role} | \`${commit}\` | \`v${version}\` → \`${commit}\` |` : row;
    });
    next = next.replace(/\| Unreleased changes on main \|/g, '| HEAD at release |');
    next = next.replace(/\| v[\d.]+ published and verified \|/, `| v${version} published and verified |`);
    next = next.replace(/- Supported release: all (\d+) repositories at `v[\d.]+`\./, (_m, n) => `- Supported release: all ${n} repositories at \`v${version}\`.`);
    next = next.replace(/- `atc-stack` `v[\d.]+` peels to `[0-9a-f]+`; `atc-service-core`\n  `v[\d.]+` peels to `[0-9a-f]+`\./,
      `- \`atc-stack\` \`v${version}\` peels to \`${tags['atc-stack'].commit}\`; \`atc-service-core\`\n  \`v${version}\` peels to \`${tags['atc-service-core'].commit}\`.`);
    return next;
  }

  // -------------------------------------------------------------- internals

  /** @returns {Record_} */
  #state() {
    if (existsSync(this.statePath)) return { gated: {}, ...JSON.parse(readFileSync(this.statePath, 'utf8')) };
    const previous = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', 'supported.json'), 'utf8')).release;
    return { version: this.version, previous, tests: {}, gated: {}, steps: {} };
  }

  /** @param {Record_} state */
  #save(state) {
    mkdirSync(join(this.stackDir, '.release'), { recursive: true });
    writeFileSync(this.statePath, `${JSON.stringify(state, null, 2)}\n`);
  }

  /** @param {string} id */
  #dir(id) {
    return id === 'atc-stack' ? this.stackDir : join(this.root, id);
  }

  /** Markdown that names the suite version: README, mcp/README and docs/. */
  #stackDocs() {
    const docs = join(this.stackDir, 'docs');
    return [join(this.stackDir, 'README.md'), join(this.stackDir, 'mcp', 'README.md'),
      ...(existsSync(docs) ? readdirSync(docs).filter((f) => f.endsWith('.md')).map((f) => join(docs, f)) : [])].filter((p) => existsSync(p));
  }

  /**
   * Every repository clean on `main` and in sync with origin. What an interrupted run left is
   * accepted: its own release commits not pushed yet, and the stack on the release branch.
   * @param {string[]} allowedInStack
   */
  async #preflight(allowedInStack) {
    for (const { id } of [...this.repositories, { id: 'atc-stack' }]) {
      const dir = this.#dir(id);
      const stack = id === 'atc-stack';
      if (!existsSync(dir)) throw new ReleaseError(`${id} is missing from the workspace`);
      const branch = await this.#branch(dir);
      if (branch !== 'main' && !(stack && branch === this.branch)) throw new ReleaseError(`${id} is not on main`);
      const dirty = (await this.#git(dir, ['status', '--porcelain'])).split('\n').filter(Boolean)
        .filter((line) => !(stack && allowedInStack.includes(line.slice(3))));
      if (dirty.length) throw new ReleaseError(`${id} has uncommitted changes: ${dirty.join(', ')}`);
      await this.#run(dir, ['git', 'fetch', '-q', 'origin', 'main']);
      if (stack) {
        const candidate = await this.#remoteRef(dir, `refs/heads/${this.branch}`);
        if (branch === this.branch) {
          if (!(await this.#contains(dir, 'origin/main', 'HEAD'))) throw new ReleaseError(`main of atc-stack has commits ${this.branch} does not; run "git merge origin/main" there`);
          if (candidate) {
            await this.#run(dir, ['git', 'fetch', '-q', 'origin', `refs/heads/${this.branch}`]);
            if (!(await this.#contains(dir, candidate, 'HEAD'))) throw new ReleaseError(`${this.branch} on origin has commits this checkout does not; run "git pull --ff-only origin ${this.branch}"`);
          }
          continue;
        }
      }
      if ((await this.#git(dir, ['rev-list', '--count', 'HEAD..origin/main'])) !== '0') throw new ReleaseError(`${id} is not in sync with origin/main`);
      const unpushed = (await this.#git(dir, ['log', '--format=%s', 'origin/main..HEAD'])).split('\n').filter(Boolean);
      if (unpushed.some((subject) => subject !== `release: ${this.tag}`)) throw new ReleaseError(`${id} is not in sync with origin/main`);
    }
  }

  /** The commit checked out in every repository. @returns {Promise<Record<string, string>>} */
  async #heads() {
    /** @type {Record<string, string>} */ const out = {};
    for (const { id } of [...this.repositories, { id: 'atc-stack' }]) out[id] = await this.#git(this.#dir(id), ['rev-parse', 'HEAD']);
    return out;
  }

  /** Once there is a release branch, the work goes on there. */
  async #onCandidate() {
    const stack = this.stackDir;
    if (!existsSync(join(stack, '.git')) || (await this.#branch(stack)) !== 'main') return;
    if (!(await this.#remoteRef(stack, `refs/heads/${this.branch}`)) && !(await this.#git(stack, ['branch', '--list', this.branch]))) return;
    throw new ReleaseError(`the candidate is on ${this.branch}; run "git checkout ${this.branch}" in atc-stack, and "git merge main" there for what was committed to main since`);
  }

  /** The candidate is `main` on origin: go back to `main` here as well. */
  async #toMain() {
    const stack = this.stackDir;
    if ((await this.#branch(stack)) !== 'main') await this.#run(stack, ['git', 'checkout', '-q', 'main']);
    await this.#run(stack, ['git', 'fetch', '-q', 'origin', 'main']);
    await this.#run(stack, ['git', 'merge', '-q', '--ff-only', 'origin/main']);
  }

  /** @param {string} dir */
  #branch(dir) {
    return this.#git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  }

  /** Whether `commit` has `ancestor` in its history. @param {string} dir @param {string} ancestor @param {string} commit */
  async #contains(dir, ancestor, commit) {
    return (await this.exec(dir, ['git', 'merge-base', '--is-ancestor', ancestor, commit], { stdio: 'pipe' })).code === 0;
  }

  /**
   * A run that was killed between a bump and its commit left half-bumped files. They are put in a
   * stash, not discarded: somebody may have worked there since.
   * @param {Record_} state
   */
  async #putAside(state) {
    if (!state.bumping) return;
    const dir = this.#dir(state.bumping);
    const dirty = (await this.#git(dir, ['status', '--porcelain', '--untracked-files=no']));
    if (dirty) {
      await this.#run(dir, ['git', 'stash', 'push', '-q', '-m', `release:prepare ${this.tag} was interrupted here`]);
      this.log(`${state.bumping}: the previous run was interrupted while bumping it; its files are in "git stash list"`);
    }
    delete state.bumping;
    this.#save(state);
  }

  /** Already released in this run: version bumped and committed. @param {string} dir @param {string} [subject] */
  async #done(dir, subject = `release: ${this.tag}`) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return pkg.version === this.version && (await this.#git(dir, ['log', '-1', '--format=%s'])) === subject;
  }

  /** @param {string} dir */
  #bump(dir) {
    const path = join(dir, 'package.json');
    writeFileSync(path, Release.bumpJson(readFileSync(path, 'utf8'), this.version));
  }

  /**
   * `npm ci`, tests, typecheck and the production audit for one repository.
   * @param {string} id @param {string} dir @param {Record_} state
   * @param {{ audit?: boolean, env?: Record<string, string> }} [o] `env` is added to the test run (the stack's integration suite needs `STACK_INTEGRATION=1`).
   */
  async #gate(id, dir, state, { audit = true, env } = {}) {
    if (id !== 'atc-stack') await this.#run(dir, ['npm', 'ci', '--no-audit', '--no-fund']);
    state.tests[id] = Release.passed((await this.#run(dir, ['npm', 'test'], env)).out);
    await this.#run(dir, ['npm', 'run', '-s', 'typecheck']);
    if (audit) await this.#run(dir, ['npm', 'audit', '--omit=dev']);
    this.#save(state);
    this.log(`  ${id}: ${state.tests[id]} tests passed`);
  }

  /**
   * Run a bump-and-gate step; when it fails, put every tracked file of the repository back (index
   * and working tree, `git reset --hard HEAD`) so the workspace is clean and `prepare` can simply be
   * run again. Untracked files stay: the release notes, the state file and a candidate manifest
   * written before the failure, which preflight allows.
   * @param {string} dir @param {Record_} state @param {() => Promise<void>} step
   */
  async #restoring(dir, state, step) {
    state.bumping = this.#id(dir);
    this.#save(state);
    try {
      await step();
    } catch (err) {
      await this.exec(dir, ['git', 'reset', '-q', '--hard', 'HEAD'], { stdio: 'pipe' }).catch(() => null);
      delete state.bumping;
      this.#save(state);
      throw err;
    }
  }

  /**
   * Commit everything. `--allow-empty`: a rerun after a late fix has nothing new to bump
   * but still needs its own `release: v<version>` commit on top of the fix. The gate passed on this
   * tree, so the new HEAD is recorded as gated.
   * @param {string} dir @param {string} message @param {Record_} state
   */
  async #commit(dir, message, state) {
    await this.#run(dir, ['git', 'add', '-A']);
    await this.#run(dir, ['git', 'commit', '-q', '--allow-empty', '-m', message]);
    state.gated[this.#id(dir)] = await this.#git(dir, ['rev-parse', 'HEAD']);
    delete state.bumping;
    this.#save(state);
  }

  /** @param {string} dir */
  async #push(dir) {
    await this.#run(dir, ['git', 'push', '-q', 'origin', 'main']);
  }

  /**
   * Tag a commit and push the tag, together with `main` when `main` names it: both arrive or neither.
   * A local tag of an interrupted run is made again, since nobody has seen it.
   * @param {string} dir @param {string} commit @param {string|null} [main] the commit `main` of origin moves to
   */
  async #pushTagged(dir, commit, main = commit) {
    if (!(await this.#remoteTag(dir))) {
      await this.#run(dir, ['git', 'tag', '-f', '-a', this.tag, '-m', `Release ${this.tag}`, commit]);
      await this.#run(dir, ['git', 'push', '-q', '--atomic', 'origin', ...(main ? [`${main}:refs/heads/main`] : []), `refs/tags/${this.tag}`]);
    }
    if ((await this.#remoteTag(dir)) !== commit) throw new ReleaseError(`${this.#id(dir)} remote tag does not peel to ${commit}`);
  }

  /** @param {string} dir */
  #id(dir) {
    return dir === this.stackDir ? 'atc-stack' : dir.split('/').pop() ?? dir;
  }

  /** Gate unless HEAD is the sha the gate already passed at. @param {string} id @param {string} dir @param {Record_} state @param {{ audit?: boolean, env?: Record<string, string> }} [o] */
  async #gateOnce(id, dir, state, o) {
    const head = await this.#git(dir, ['rev-parse', 'HEAD']);
    if (state.gated[id] === head) { this.log(`  ${id}: already gated at ${head.slice(0, 8)}`); return; }
    await this.#gate(id, dir, state, o);
    state.gated[id] = head;
    this.#save(state);
  }

  /**
   * The gate after a bump. Skipped when the gate passed at the sha being bumped and the bump touched
   * nothing but `package.json` and `package-lock.json`; anything else is gated again.
   * @param {string} id @param {string} dir @param {Record_} state
   */
  async #gateBumped(id, dir, state) {
    const head = await this.#git(dir, ['rev-parse', 'HEAD']);
    const changed = (await this.#git(dir, ['diff', '--name-only', 'HEAD'])).split('\n').filter(Boolean);
    if (state.gated[id] === head && changed.every((f) => f === 'package.json' || f === 'package-lock.json')) {
      this.log(`  ${id}: bump touched only ${changed.join(', ') || 'nothing'}, gate from ${head.slice(0, 8)} stands`);
      return;
    }
    await this.#gate(id, dir, state);
  }

  /** True when the committed candidate manifest names the current HEAD of every repository. */
  async #candidateCurrent() {
    const path = join(this.stackDir, 'installation-manifests', `${this.tag}.json`);
    if (!existsSync(path)) return false;
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    for (const { id } of this.repositories) {
      if (manifest.repositories?.[id]?.commit !== (await this.#git(this.#dir(id), ['rev-parse', 'HEAD']))) return false;
    }
    return true;
  }

  /**
   * A stack file as it was before the candidate commit removed it: the working tree if it is still
   * there, otherwise the last commit that had it.
   * @param {string} rel
   */
  async #fromHistory(rel) {
    const path = join(this.stackDir, rel);
    if (existsSync(path)) return readFileSync(path, 'utf8');
    const last = await this.#git(this.stackDir, ['rev-list', '-n', '1', 'HEAD', '--', rel]);
    if (!last) throw new ReleaseError(`${rel} is neither in the working tree nor in the history of atc-stack`);
    const here = await this.exec(this.stackDir, ['git', 'show', `${last}:${rel}`], { stdio: 'pipe' });
    if (here.code === 0) return here.out;
    return (await this.#run(this.stackDir, ['git', 'show', `${last}^:${rel}`])).out;
  }

  /** The commit the remote tag peels to, or null. @param {string} dir */
  #remoteTag(dir) {
    return this.#remoteRef(dir, `refs/tags/${this.tag}^{}`);
  }

  /** What a ref of origin points at, or null. @param {string} dir @param {string} ref */
  async #remoteRef(dir, ref) {
    const out = await this.#git(dir, ['ls-remote', 'origin', ref]);
    return out ? out.split('\t')[0] : null;
  }

  /**
   * A copy of a config file to bind-mount into a container: the workspace files are owner-only and
   * the container's "node" user need not share our uid. `copy` lives in a private scratch directory,
   * so it is not readable by other users of the host.
   * @param {string} source @param {string} copy @returns {string} `copy`
   */
  static containerCopy(source, copy) {
    if (existsSync(source)) {
      writeFileSync(copy, readFileSync(source));
      chmodSync(copy, 0o644);
    }
    return copy;
  }

  /** Build, run, probe and stop every service image with the workspace configuration. */
  async #docker() {
    const scratch = mkdtempSync(join(tmpdir(), 'atc-release-docker-'));
    const started = [];
    try {
      for (const s of SERVICES) {
        const dir = this.#dir(s.id);
        const env = readFileSync(join(dir, '.env'), 'utf8').split('\n').filter((line) => line && !Release.HOST_ONLY_ENV.test(line));
        const envFile = join(scratch, `${s.id}.env`);
        writeFileSync(envFile, `${env.join('\n')}\n`);
        const port = Number(/^PORT=(\d+)$/m.exec(env.join('\n'))?.[1]);
        const config = (/** @type {string} */ name) => Release.containerCopy(join(dir, name), join(scratch, `${s.id}-${name}`));
        /** @type {Record<string, string[]>} */
        const mounts = {
          'atc-auth': ['-v', `${join(dir, 'keys')}:/keys:ro`],
          'atc-console': ['-v', `${config('services.json')}:/config/services.json:ro`],
          'atc-gateway': ['-v', `${config('routes.json')}:/config/routes.json:ro`],
        };
        const image = `${s.id}:release-check`;
        await this.#run(dir, ['docker', 'build', '-q', '-t', image, '.']);
        await this.#run(dir, ['docker', 'run', '-d', '--name', `${s.id}-release-check`, '-p', `127.0.0.1:${40000 + port}:${port}`, '--env-file', envFile, ...(mounts[s.id] ?? []), image]);
        started.push(s.id);
      }
      for (const id of started) {
        const deadline = Date.now() + 120_000;
        let status = '';
        while (Date.now() < deadline) {
          status = (await this.exec(this.root, ['docker', 'inspect', '-f', '{{.State.Health.Status}}/{{.Config.User}}', `${id}-release-check`], { stdio: 'pipe' })).out.trim();
          if (status.startsWith('healthy') || status.startsWith('unhealthy')) break;
          await new Promise((r) => setTimeout(r, 2_000));
        }
        if (status !== 'healthy/node') throw new ReleaseError(`${id} container is ${status || 'not reporting health'}`);
      }
      for (const id of started) {
        await this.#run(this.root, ['docker', 'stop', '-t', '90', `${id}-release-check`]);
        const code = (await this.#run(this.root, ['docker', 'inspect', '-f', '{{.State.ExitCode}}', `${id}-release-check`])).out.trim();
        if (code !== '0') throw new ReleaseError(`${id} exited ${code} on SIGTERM`);
      }
      return started.length;
    } finally {
      for (const s of SERVICES) {
        await this.exec(this.root, ['docker', 'rm', '-f', `${s.id}-release-check`], { stdio: 'pipe' }).catch(() => null);
        await this.exec(this.root, ['docker', 'rmi', '-f', `${s.id}:release-check`], { stdio: 'pipe' }).catch(() => null);
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /**
   * Fresh `install:all` from GitHub into a scratch workspace with its own PM2 home.
   * @param {string[]} args
   * @param {{ suites?: boolean, reuse?: boolean, branch?: string }} [o] `branch`: of atc-stack, whose manifest is installed
   */
  async #install(args, { suites = false, reuse = false, branch = 'main' } = {}) {
    const busy = await Release.busyPorts(this.probePort);
    if (busy.length) throw new ReleaseError(`ports in use: ${busy.join(', ')}; stop the local stack ("npm run down") before verifying an install`);
    const scratch = mkdtempSync(join(tmpdir(), 'atc-release-install-'));
    const env = { PM2_HOME: join(scratch, 'pm2') };
    const stack = join(scratch, 'atc-stack');
    const manifest = JSON.parse(readFileSync(join(this.stackDir, 'installation-manifests', `${this.tag}.json`), 'utf8'));
    try {
      await this.#run(scratch, ['git', 'clone', '-q', '--branch', branch, `https://github.com/${Release.OWNER}/atc-stack.git`]);
      await this.#run(stack, ['npm', 'ci', '--no-audit', '--no-fund']);
      const first = await this.#run(stack, ['node', 'bin/stack.js', 'install:all', ...args], env);
      const result = { mode: args.length ? args.join(' ') : 'release', readiness: Release.#ready(first.out) };
      let match = 0;
      for (const [id, entry] of Object.entries(manifest.repositories)) {
        if ((await this.#git(join(scratch, id), ['rev-parse', 'HEAD'])) === entry.commit) match += 1;
      }
      if (match !== this.repositories.length) throw new ReleaseError(`install matched ${match}/${this.repositories.length} manifest commits`);
      Object.assign(result, { manifestMatch: `${match}/${this.repositories.length}` });
      if (suites) {
        let exact = 0;
        for (const { id } of [...this.repositories, { id: 'atc-stack' }]) {
          const dir = join(scratch, id);
          const tag = (await this.exec(dir, ['git', 'describe', '--tags', '--exact-match'], { stdio: 'pipe' })).out.trim();
          if (tag === this.tag && !(await this.#git(dir, ['status', '--porcelain']))) exact += 1;
        }
        if (exact !== this.repositories.length + 1) throw new ReleaseError(`only ${exact} installed repositories sit cleanly on ${this.tag}`);
        /** @type {Record<string, number>} */
        const installedSuites = {};
        for (const id of Release.INSTALLED_SUITES) installedSuites[id] = Release.passed((await this.#run(join(scratch, id), ['npm', 'test'])).out);
        Object.assign(result, { exactTags: `${exact}/${exact} clean`, installedSuites });
      }
      if (reuse) {
        const again = await this.#run(stack, ['node', 'bin/stack.js', 'install:all', ...args], env);
        const reused = `repositories: 0 clone, ${this.repositories.length} reuse`;
        if (!again.out.includes(reused)) throw new ReleaseError('the second install did not reuse every repository');
        Object.assign(result, { reuse: `0 clone, ${this.repositories.length} reuse, ${Release.#ready(again.out)} ready` });
      }
      return result;
    } finally {
      await this.exec(stack, ['node', 'bin/stack.js', 'down'], { stdio: 'pipe', env }).catch(() => null);
      await this.exec(scratch, ['npx', '-y', 'pm2', 'kill'], { stdio: 'pipe', env }).catch(() => null);
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** @param {string} out */
  static #ready(out) {
    const ready = /^ready:\s+(\d+)\/(\d+)$/m.exec(out);
    if (!ready || ready[1] !== ready[2]) throw new ReleaseError(`install:all did not report every service ready (${ready?.[0] ?? 'no ready line'})`);
    return `${ready[1]}/${ready[2]}`;
  }

  /** @param {string} dir @param {string[]} args */
  async #git(dir, args) {
    return (await this.#run(dir, ['git', ...args])).out.trim();
  }

  /** @param {string} cwd @param {string[]} argv @param {Record<string, string>} [env] */
  async #run(cwd, argv, env) {
    const result = await this.exec(cwd, argv, { stdio: 'pipe', env });
    if (result.code !== 0) {
      // A TAP run prints the failing tests long before its summary; the tail alone hides them.
      const failing = result.out.split('\n').filter((line) => /^\s*not ok /.test(line)).slice(0, 20);
      throw new ReleaseError(`${argv.join(' ')} failed in ${cwd} (exit ${result.code})\n${failing.length ? `${failing.join('\n')}\n` : ''}${result.out.slice(-2000)}`);
    }
    return result;
  }

  /** @type {Exec} */
  static exec(cwd, argv, { stdio = 'inherit', env } = {}) {
    return new Promise((resolve, reject) => {
      const [cmd, ...args] = argv;
      const executable = process.platform === 'win32' && ['npm', 'npx'].includes(cmd) ? `${cmd}.cmd` : cmd;
      const child = spawn(executable, args, { cwd, env: { ...process.env, ...env }, stdio: stdio === 'pipe' ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell: false });
      let out = '';
      child.stdout?.on('data', (d) => { out += d; });
      child.stderr?.on('data', (d) => { out += d; });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? 1, out }));
    });
  }
}
