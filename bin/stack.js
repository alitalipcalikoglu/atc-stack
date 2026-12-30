#!/usr/bin/env node
import './../src/quiet.js';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rollback } from '../src/rollback.js';
import { SERVICES } from '../src/manifest.js';
import { Compose } from '../src/compose.js';
import { Deps } from '../src/deps.js';
import { Doctor } from '../src/doctor.js';
import { LoadTest } from '../src/load-test.js';
import { Release } from '../src/release.js';
import { REPOSITORIES } from '../src/repository-catalog.js';
import { Stack } from '../src/stack.js';
import { Upgrade } from '../src/upgrade.js';

/**
 * Every command with its options, as `--help` and the usage error print them. One table, so the
 * usage text can never miss a command the switch below knows.
 * @type {[string, string][]}
 */
export const COMMANDS = [
  ['install:all [--ref main] [--no-start] [--split-workers] [--dry-run] [--host <host>] [--public | --local] [--admin-password <pw>]', 'clone, verify, install, configure and start the supported release (or main)'],
  ['setup [--host <host>] [--public | --local] [--install] [--admin-username <name>] [--admin-password <pw>]', 'dependencies, secrets, keys, .env files, routes, console build, first admin; without --host, --public or --local an installation keeps its own mode'],
  ['up [--split-workers]', 'pm2 startOrRestart every service, wait for /ready; exit 1 when one is not ready'],
  ['down', 'pm2 delete every app of every service (combined and split topology)'],
  ['dev', 'every service in this terminal with prefixed logs; Ctrl-C stops all'],
  ['status [--matrix] [--json]', '/health and /ready of every service; --matrix adds each /v1/info; exit 1 when one is down'],
  ['doctor [--json]', 'host and workspace checks: node, pm2, docker, repositories, .env, ports, disk, keys, versions, clock skew'],
  ['upgrade [--ref main] [--dry-run] [--no-backup] [--split-workers] [--host <host>] [--public | --local]', 'snapshot, fast-forward every repository to the supported release, setup, up, matrix'],
  ['backup [--dir <snapshot dir>] [--keep <n>]', 'snapshot every database and the other state (default dir: <root>/backups/<timestamp>); --keep prunes older timestamped snapshots'],
  ['upgrade --accept', 'remove the old configuration kept for a rollback, once you will not go back'],
  ['restore <snapshot dir> [--service <id>] [--keep-credentials | --old-credentials]', 'stop, check the ports are closed, restore the data, start what ran, wait for /ready; the code stays'],
  ['rollback <snapshot dir> [--dry-run] [--keep-credentials | --old-credentials]', 'back to the release the snapshot was taken on: code, configuration and data; undoes an upgrade'],
  ['maintenance <service>', 'one-shot maintenance run; today: media only'],
  ['keys [list] | keys rotate <issuer> <holder> [--expires <date>|none] | keys rotate <issuer> --all', 'who may call what (no secrets); replace a key\'s secret on both sides, set or clear its expiry'],
  ['mcp:config [--read-only | --full] [--print]', 'MCP keys, mcp.env and .mcp.json'],
  ['compose [--port-offset <n>] [--subnet <a.b.c.0/24>]', 'compose/docker-compose.yml plus env files for containers'],
  ['deps:check [--json]', 'npm audit and outdated for every service; fails on high or critical'],
  ['sbom [--dir <dir>]', 'CycloneDX bill of materials per service (default <stack>/sbom)'],
  ['load [--url <base>] [--duration <s>] [--concurrency <n>] [--routes "GET /health,..." | --profile writes] [--json]', 'fetch loops per route with latency percentiles'],
  ['release:prepare | release:verify | release:publish <version>', 'the three release steps (README, "Releasing")'],
];

/** Usage text: one line per command, then the common options. */
export const usage = () => ['usage: atc-stack <command> [options]', '', ...COMMANDS.map(([u, d]) => `  ${u}\n      ${d}`), '',
  '  --root <dir>   workspace root; defaults to the parent folder of this checkout (one folder per service)'].join('\n');

export class Cli {
  /** @param {string[]} argv */
  static parse(argv) {
    const [command, ...rest] = argv;
    /** @type {Record<string, string|boolean>} */
    const flags = {};
    /** @type {string[]} */
    const positional = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (!a.startsWith('--')) { positional.push(a); continue; }
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[a.slice(2)] = next; i++; } else flags[a.slice(2)] = true;
    }
    return { command, flags, positional };
  }

  /** The host and kind of installation the operator named; what is left out stays as it is. @param {Record<string, string|boolean>} flags */
  static mode(flags) {
    if (flags.public && flags.local) throw new Error('--public and --local exclude each other');
    if (flags.host === true) throw new Error('--host needs an address');
    return { host: flags.host === undefined ? undefined : String(flags.host), local: flags.public ? false : flags.local ? true : undefined };
  }

  /** @param {Record<string, string|boolean>} flags @returns {'keep'|'old'|undefined} */
  static credentials(flags) {
    if (flags['keep-credentials'] && flags['old-credentials']) throw new Error('--keep-credentials and --old-credentials exclude each other');
    return flags['keep-credentials'] ? 'keep' : flags['old-credentials'] ? 'old' : undefined;
  }

  /** @param {Record<string, string|boolean>} flags */
  static upgradeOptions(flags) {
    return {
      ref: flags.ref === undefined ? undefined : String(flags.ref), dryRun: flags['dry-run'] === true, backup: flags['no-backup'] !== true,
      splitWorkers: flags['split-workers'] === true, ...Cli.mode(flags), asGiven: flags['as-given'] === true,
      continue: flags.continue === true, backupDir: flags['backup-dir'] === undefined ? undefined : String(flags['backup-dir']),
    };
  }

  /** @param {string[]} argv */
  static async main(argv) {
    const { command, flags, positional } = Cli.parse(argv);
    const stackDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const root = resolve(String(flags.root ?? resolve(stackDir, '..')));
    const stack = new Stack({ root, stackDir, ...(flags.json ? { log: () => {} } : {}) });
    switch (command) {
      case 'install:all': {
        const r = await stack.installAll({
          ref: flags.ref === undefined ? undefined : String(flags.ref), start: flags['no-start'] !== true,
          splitWorkers: flags['split-workers'] === true, dryRun: flags['dry-run'] === true,
          ...Cli.mode(flags),
          adminUsername: flags['admin-username'] === undefined ? undefined : String(flags['admin-username']),
          adminPassword: flags['admin-password'] === undefined ? undefined : String(flags['admin-password']),
        });
        console.log(`\ninstall:all ${r.dryRun ? 'plan' : 'complete'}`);
        console.log(`mode:         ${r.mode} (${r.ref})`);
        console.log(`workspace:    ${r.root}`);
        console.log(`repositories: ${r.cloned.length} clone, ${r.reused.length} reuse`);
        console.log(`dependencies: ${r.dryRun ? `planned for ${REPOSITORIES.length} repositories` : `${r.dependencies.length} installed`}`);
        console.log(`configuration:${r.configured ? ' complete' : ' planned'}`);
        console.log(`startup:      ${r.dryRun ? 'planned' : r.started ? (r.splitWorkers ? 'PM2 split workers' : 'PM2 combined') : 'skipped (--no-start)'}`);
        console.log(`ready:        ${r.started ? `${r.ready}/${SERVICES.length}` : 'not checked'}`);
        if (r.adminCreated) console.log('administrator: created (password not printed; use the value supplied with --admin-password, or reset it with the console admin CLI)');
        if (r.dryRun) for (const [id, commit] of Object.entries(r.commits)) console.log(`  ${id.padEnd(Math.max(...Object.keys(r.commits).map((k) => k.length)))} ${commit}`);
        return 0;
      }
      case 'setup': {
        const r = await stack.setup({ ...Cli.mode(flags), install: flags.install === true, adminUsername: flags['admin-username'] === undefined ? undefined : String(flags['admin-username']), adminPassword: flags['admin-password'] === undefined ? undefined : String(flags['admin-password']) });
        console.log('\nservices:');
        for (const s of r.services) console.log(`  ${s.id.padEnd(Stack.ID_WIDTH)} ${s.url}`);
        console.log(`\nconsole admin: ${r.admin.username}${r.admin.created ? `\npassword:      ${r.admin.password}   (shown once; change it after the first sign-in)` : '   (already existed, unchanged)'}`);
        console.log('\nnext: "npm run dev" (this terminal) or "npm run up" (PM2)');
        return 0;
      }
      case 'up': {
        const r = await stack.up({ splitWorkers: flags['split-workers'] === true });
        if (!r.ok) {
          const notReady = r.rows.filter((row) => !row.ok && !r.failed.includes(row.id)).map((row) => row.id);
          console.error(`\nup: ${[r.failed.length ? `not started: ${r.failed.join(', ')}` : '', notReady.length ? `not ready: ${notReady.join(', ')}` : ''].filter(Boolean).join('; ')}. Inspect "pm2 logs <id>" and "atc-stack doctor".`);
        }
        return r.ok ? 0 : 1;
      }
      case 'down': await stack.down(); return 0;
      case 'status': {
        const rows = flags.matrix ? await stack.matrix() : await stack.status();
        if (flags.json) console.log(JSON.stringify(rows, null, 2));
        return rows.every((r) => r.ok) ? 0 : 1;
      }
      case 'dev': await stack.dev(); return 0;
      case 'backup': {
        const keep = flags.keep === undefined ? undefined : Number(flags.keep);
        const r = await stack.backup({ dir: flags.dir === undefined ? undefined : String(flags.dir), keep });
        console.log(`\nbackup written to ${r.dir}${r.pruned.length ? `; pruned ${r.pruned.length} older snapshot(s)` : ''}`);
        return 0;
      }
      case 'restore': {
        if (!positional[0]) { console.error('usage: atc-stack restore <snapshot dir> [--root dir] [--service id]'); return 2; }
        const r = await stack.restore(positional[0], { service: flags.service === undefined ? undefined : String(flags.service), credentials: Cli.credentials(flags) });
        console.log(`\nrestored: ${r.restored.join(', ') || 'none'}`);
        if (r.skipped.length) console.log(`skipped (not in snapshot): ${r.skipped.join(', ')}`);
        return 0;
      }
      case 'rollback': {
        if (!positional[0]) { console.error('usage: atc-stack rollback <snapshot dir> [--dry-run] [--root dir]'); return 2; }
        return (await new Rollback({ root, stackDir, stack }).run(positional[0], { dryRun: flags['dry-run'] === true, credentials: Cli.credentials(flags) })).code;
      }
      case 'doctor': {
        const doctor = new Doctor({ root, stackDir });
        const r = await doctor.run();
        console.log(flags.json ? JSON.stringify(r, null, 2) : Doctor.table(r.checks));
        return r.ok ? 0 : 1;
      }
      case 'upgrade': {
        const upgrade = new Upgrade({ root, stackDir, stack });
        if (flags.accept) { console.log(upgrade.accept() ? 'removed the configuration kept for a rollback; the snapshot stays' : 'nothing is kept for a rollback'); return 0; }
        const r = await upgrade.run(Cli.upgradeOptions(flags));
        return r.code;
      }
      case 'deps:check': {
        const report = await new Deps({ root, exec: Stack.exec }).check();
        console.log(flags.json ? JSON.stringify(report, null, 2) : Deps.table(report));
        return report.failed ? 1 : 0;
      }
      case 'sbom': {
        const r = await new Deps({ root, exec: Stack.exec, log: (l) => console.error(l) }).sbom(String(flags.dir ?? join(stackDir, 'sbom')));
        console.log(`wrote ${r.written.length} SBOM files (CycloneDX)${r.failed.length ? `; failed: ${r.failed.join(', ')}` : ''}`);
        return r.failed.length ? 1 : 0;
      }
      case 'maintenance': {
        if (!positional[0]) { console.error('usage: atc-stack maintenance <service> [--root dir]'); return 2; }
        const r = await stack.maintenance(positional[0]);
        console.log(JSON.stringify(r));
        return r.errors ? 1 : 0;
      }
      case 'mcp:config': {
        const r = stack.mcpConfig({ readOnly: flags['read-only'] === true ? true : flags.full === true ? false : undefined });
        if (flags.print) { console.log(JSON.stringify(r.json, null, 2)); return 0; }
        console.log(`wrote ${r.envPath} and ${r.jsonPath} (${r.readOnly ? 'read-only keys' : 'full MCP keys'}; 0600, they hold API keys)`);
        if (r.changed.length) console.log(`keys changed on: ${r.changed.join(', ')} -- restart them ("npm run up") before using the MCP server`);
        return 0;
      }
      case 'keys': {
        const [action, issuer, holder] = positional;
        if (action === 'rotate') {
          if (!issuer || (!holder && flags.all !== true)) throw new Error('usage: keys rotate <issuer> <holder> [--expires YYYY-MM-DD] | keys rotate <issuer> --all [--expires YYYY-MM-DD]   (for example: keys rotate atc-media atc-gateway)');
          const expires = flags.expires === undefined ? undefined : flags.expires === 'none' ? null : String(flags.expires);
          const r = await stack.rotateKey({ issuer, holder, all: flags.all === true, expires });
          console.log(`rotated ${r.holders.length === 1 ? `the key ${r.holders[0]} uses` : `${r.holders.length} keys (${r.holders.join(', ')})`} on ${issuer}${expires === undefined ? '' : expires === null ? ', expiry removed' : `, expiring after ${expires}`}; rewrote .env of: ${r.changed.join(', ') || 'none'}`);
          if (r.unmanaged.length) console.log(`not written by the stack, hand the new secret out yourself (it is in ${issuer}'s key list): ${r.unmanaged.join(', ')}`);
          console.log('restart them ("npm run up") so the old secret stops working');
          return 0;
        }
        if (action && action !== 'list') throw new Error('usage: keys [list] | keys rotate <issuer> <holder> [--expires YYYY-MM-DD] | keys rotate <issuer> --all');
        const rows = stack.listKeys();
        const w = Math.max(...rows.map((r) => r.issuer.length));
        for (const r of rows) console.log(`${r.issuer.padEnd(w)}  ${r.holder.padEnd(24)} ${r.role.padEnd(10)} ${r.expires ? `expires ${r.expires}` : ''}`.trimEnd());
        return 0;
      }
      case 'compose': {
        const offset = flags['port-offset'] === undefined ? 0 : Number(flags['port-offset']);
        if (!Number.isInteger(offset) || offset < 0 || offset > 60_000) throw new Error('--port-offset must be an integer from 0 to 60000');
        const r = new Compose({ root, stackDir, portOffset: offset, ...(flags.subnet === undefined ? {} : { subnet: String(flags.subnet) }) }).generate();
        console.log(`wrote ${r.file} (${r.services} services; published on 127.0.0.1: ${r.published.join(', ')})`);
        for (const line of r.notices) console.log(line);
        console.log('next: docker compose -f compose/docker-compose.yml up -d --build');
        return 0;
      }
      case 'load': {
        const num = (/** @type {string} */ k, /** @type {number} */ d, /** @type {number} */ min, /** @type {number} */ max) => {
          const v = flags[k] === undefined ? d : Number(flags[k]);
          if (!Number.isFinite(v) || v < min || v > max) throw new Error(`--${k} must be a number from ${min} to ${max}`);
          return v;
        };
        if (flags.profile === 'writes' && flags.url !== undefined) throw new Error('--profile writes drives atc-ratelimit, atc-queue and atc-shortlink directly (ports from their .env); --url does not apply');
        const lt = new LoadTest({
          baseUrl: String(flags.url ?? 'http://127.0.0.1:3000'),
          durationMs: num('duration', 10, 1, 3_600) * 1000,
          concurrency: num('concurrency', 10, 1, 1_000),
          routes: flags.profile === 'writes' ? await LoadTest.writeProfile(root) : flags.routes === undefined ? undefined : LoadTest.parseRoutes(String(flags.routes)),
        });
        const report = await lt.run();
        console.log(flags.json ? JSON.stringify(report, null, 2) : LoadTest.table(report));
        return report.results.some((x) => x.errors > 0) ? 1 : 0;
      }
      case 'release:prepare':
      case 'release:verify':
      case 'release:publish': {
        if (!positional[0]) { console.error(`usage: atc-stack ${command} <version>`); return 2; }
        const release = new Release({ root, stackDir, version: positional[0] });
        const step = /** @type {'prepare'|'verify'|'publish'} */ (command.slice('release:'.length));
        await release[step]();
        return 0;
      }
      case '--help':
      case 'help':
        console.log(usage());
        return 0;
      default:
        console.log(usage());
        return 2;
    }
  }
}

if (import.meta.url === new URL(process.argv[1], 'file:').href || process.argv[1]?.endsWith('bin/stack.js')) {
  Cli.main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
}
