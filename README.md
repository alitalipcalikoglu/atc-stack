# atc-stack

One command to set up and run every atc-web service together with the console: installs dependencies, generates every secret and API key, wires the services to each other and to the console (`.env` files, gateway `routes.json`, console `services.json`), builds the console, creates the first administrator, and starts or supervises the whole set.

No runtime dependencies. Node 22.13+.

## Layout it expects

```
<any folder>/
  stack/          this repo
  notify/  auth/  media/  audit/  shortlink/  flags/  scheduler/  webhook-out/  search/  ratelimit/  geo/  gateway/  console/
```

Each sibling folder is a clone of `github.com/alitalipcalikoglu/<name>`. The workspace root can have any name and is not a repository; the stack finds the services relative to its own folder.

## Quick start

### Download, configure, and start the complete suite

Prerequisites: Git, npm, Node 22.17 or newer, and—unless `--no-start` is used—a globally available
PM2 (`npm i -g pm2`). Clone only this repository, install its CLI dependencies, then let the CLI
acquire the 21 sibling repositories (20 services and `atc-service-core`):

```bash
git clone https://github.com/alitalipcalikoglu/atc-stack.git
cd atc-stack
npm ci
npm link            # exposes both `stack` and the existing `atc-stack` command names
stack install:all --admin-password '<choose-a-strong-password>'
```

`install:all` resolves the workspace from the actual stack checkout, not the shell's current
directory. It validates prerequisites before mutation, clones missing official repositories,
validates and reuses safe existing checkouts, runs `npm ci` from every sibling lockfile, delegates
configuration to the existing `setup` implementation, starts through the existing PM2 `up` path,
and waits (bounded) for all 20 HTTP services to report ready.

The default is the current supported **production release** (`1.50.0`): every sibling is checked
against the immutable tag and exact commit recorded in
[`installation-manifests/v1.50.0.json`](installation-manifests/v1.50.0.json), selected by the explicit
[`installation-manifests/supported.json`](installation-manifests/supported.json) pointer.
Every repository shares one version, and every repository, folder and service id carries the
`atc-` prefix (`atc-notify`, `atc-service-core`, …). The installation manifest is the source of
truth; the release notes under [`releases/`](releases/) are evidence and are deliberately not
consumed by the installer.

Explicit development installation resolves every sibling—including `atc-service-core`—to the current
official `main` branch and reports the exact resolved commits. It is moving and non-immutable:

```bash
stack install:all --ref main --admin-password '<choose-a-strong-password>'
```

Use that explicit development mode only when intentionally following moving `main` heads. The
supported `v1.50.0` release and current development mode both require Console's canonical
`server.mjs` plus adapter-node build; historical manifests remain unchanged and retain their own
matching runtime snapshots.

Options intentionally stay small:

- `--no-start`: clone/install/configure without requiring PM2 or starting services.
- `--split-workers`: forward the existing split-worker topology to `stack up`.
- `--dry-run`: perform read-only prerequisite, remote-ref, and existing-checkout validation and
  print the plan and resolved commits; no clone, fetch, install, setup, or startup occurs.
- Existing setup options `--host`, `--public`, `--local`, `--admin-username`, and `--admin-password` are passed to
  the established setup path. `install:all` never prints a password; on a fresh install, supply
  `--admin-password` so the credential is known, or reset the generated credential afterward with
  Console's admin CLI.
- `--root <dir>` is available for an explicit workspace root; normally the parent of the executing
  stack checkout is correct.

Existing directories fail closed unless they are real, clean Git repositories with the exact
official `origin`. Release mode additionally requires HEAD and the locally/remote-resolved tag to
match the descriptor's exact commit. Development mode requires the checked-out branch to be
`main`; it fetches and performs only a fast-forward update. Dirty trees, detached/wrong branches,
diverged history, spoofed remotes, symlinks, non-Git directories, and commit/tag mismatches are
never reset, cleaned, stashed, overwritten, or deleted.

The command is safely rerunnable. Repositories cloned before a later network, npm, setup, startup,
or readiness failure are validated and reused on the next run; existing `.env` values, issued keys,
secrets, routes, service registry, and first administrator are preserved by the idempotent setup
machinery. Fix the phase-labelled error and rerun the same command. After a startup/readiness
failure, inspect `pm2 logs` and `node bin/stack.js status`; use `--no-start` when PM2 is intentionally
not installed.

### Configure an already-present workspace

```bash
git clone https://github.com/alitalipcalikoglu/atc-stack.git && cd atc-stack && npm ci
npm run setup      # dependencies, secrets, keys, .env files, routes, console build, first admin
npm run dev        # every service in this terminal, prefixed logs, Ctrl-C stops all
```

Then open `http://127.0.0.1:3004` and sign in with the credentials `setup` printed (shown once).

Production-style supervision with PM2 (`npm i -g pm2`):

```bash
npm run up         # pm2 startOrRestart in every folder, then wait for every /ready
npm run status     # /health and /ready of every service
npm run status -- --matrix  # version/API/schema/service-core/capabilities matrix, from each service's own /v1/info
npm run status -- --json    # the same rows as JSON (also with --matrix), for scripts
npm run down       # pm2 delete every app of every service, combined and split topology
```

Preparing the host itself (PM2 `startup`, reverse proxy and TLS, firewall, log rotation, the backup
cron line) is [docs/HOST_BOOTSTRAP.md](docs/HOST_BOOTSTRAP.md).

`up` exits 1 and prints a summary when a service did not start or did not report ready within
60 s (`Stack.READY_TIMEOUT_MS`); `status` exits 1 when any service is down. Before starting, `up`
deletes the other topology's apps of notify, scheduler and webhook-out (`<id>` when starting
`--split-workers`, `<id>-api`/`<id>-worker` when starting combined) and refuses to hand PM2 a
service whose port is held by a process PM2 does not manage. It also compares each service's `.env`
with its `.env.example`: a key the example lists and the `.env` lacks (a new knob after an update) is
written to the `.env` first, with the manifest value or the example's default, and the service's
other lines stay untouched (no interview, no host change; use `setup` to change those). `down` deletes
`<id>`, `<id>-api` and `<id>-worker` of every service, so it works after either topology. `dev` refuses to start at all while
any service port is in use, naming the ports.

See [docs/API_CONTRACT.md](docs/API_CONTRACT.md) for the exact `/v1/info` contract every service
serves (`service`, `version`, `apiVersion`, `capabilities`, `schemaVersion`, `serviceCore`) and what
the matrix does with it — an operator visibility tool, never a startup check or a runtime coupling
mechanism: a `serviceCore` major mismatch is a printed warning, nothing refuses to start or run.

Backup and restore:

```bash
npm run backup                                   # snapshot every service's database and other state
npm run backup -- --keep 14                      # the same, then delete the oldest timestamped snapshots so 14 remain
npm run restore -- ../backups/<timestamp>         # stop, check the ports are closed, restore the data, start what ran, wait for /ready
npm run rollback -- ../backups/<timestamp>        # back to the release the snapshot was taken on: code, configuration and data
```

A scheduled backup is one cron line on the host (`backup` is safe against a live stack and prunes
only the snapshots it named itself under `backups/`, never an explicit `--dir`):

```
0 3 * * * cd /srv/atc-web/atc-stack && node bin/stack.js backup --keep 14 >> /var/log/atc-stack-backup.log 2>&1
```

See [docs/UPGRADE.md](docs/UPGRADE.md) for what's covered, restore's validation and atomicity, and
rollback after a bad upgrade. `restore` keeps the code, so a snapshot of an older release is migrated when its service
starts; `rollback` is the way back to that release. Both exit 1 when a service does not come back.

Host checks and upgrades:

```bash
npm run doctor                                   # node, pm2, docker, repositories, .env files and missing variables, file modes, unfinished upgrade, ports, /ready, disk, keys, versions, stack release, clock skew of the running services; exit 1 on a failing check
npm run upgrade -- --dry-run                     # the plan: which repository moves from which commit to which
npm run upgrade                                  # snapshot, fast-forward every repository to the supported release, setup, up, matrix
npm run upgrade -- --ref main                    # the same against the current main heads (development workspaces)
```

`doctor` is read-only. It names variables missing in a `.env` (never a value), files with secrets that other users of
the host can read, an upgrade or rollback that was interrupted, and every running service whose `/ready` does not
answer 200 (a service with its own TLS certificate is listed but not asked). Its clock check reads the HTTP `Date` header of every running service and warns
above 2 s of difference from this host (on one host that is a wrong container or VM clock). `upgrade` refuses before taking the snapshot when any repository is dirty,
on a branch other than `main`, on another remote, or ahead of the target (nothing is ever reset or
stashed). A repository on `main` is fast-forwarded; a detached one, as `install:all` leaves a release install, is checked out
(detached) at the new release. `--ref main` follows branches and needs `main` everywhere. It runs in two phases because the stack checkout is one of the repositories it moves:
the old code verifies, backs up and moves its own checkout, then re-executes
`bin/stack.js upgrade --continue` from the new code, which moves the other repositories to the
commits the new supported manifest records, runs `npm ci` in each, then `setup`, `up` and the
version matrix. The installation keeps its host and mode (`--host`, `--public` and `--local` change them, as in `setup`).
The services start in the topology they ran in (combined or `--split-workers`).

An upgrade that stops on an error or is interrupted is continued by running it again: `<root>/.atc-upgrade` remembers the
snapshot, what was moved and the generated configuration files as they were, for a rollback. It holds secrets (0700, files
0600, ignored by git). Remove it with `npm run upgrade -- --accept` once you will not go back; a finished rollback, `backup
--keep` when it prunes that snapshot, and the next upgrade remove it too. Or go back with `npm run rollback -- <snapshot dir>`, which every message names. `rollback --dry-run`
prints which repository goes to which commit.

Operator maintenance (post-production Phase 4 — today: media only):

```bash
atc-stack maintenance media    # one-shot: purge + trash reconciliation, safe alongside a live server
```

Runs media's real production `Maintenance`/`MediaService#purge()` directly against its `.env`/data
directory — no HTTP route, no new auth system; see [atc-media/README.md](../atc-media/README.md#maintenance).

## What `setup` does

1. **Dependencies**: `npm ci` in every folder that has no `node_modules` (or all with `--install`).
2. **Preparation**: `npm run keygen` in `atc-auth` when `keys/jwt-private.pem` is missing, `npm run anchor-keygen -- keys/anchor` in `atc-audit` when `keys/anchor-private.pem` is missing (signed chain anchors are on by default); `npm run build` in `atc-console` on every setup, because a build left by an older checkout cannot be told apart from a current one.
3. **Env files**: each service's `.env` is loaded (or started from its `.env.example`), then the stack sets `PORT`, `HOST`, every secret that is empty or still a `REPLACE_WITH…` placeholder, the URLs services use to reach each other, and the API keys:
   - every service that issues keys (`*_API_KEYS`) gets one entry per holder the manifest names: `atc-console` for every service it shows (roles in `CONSOLE_ROLES`), `atc-gateway` for auth, media, notify, ratelimit (`check`), geo (`read`), content (`read`, scoped) and audit, every service for audit (`write`) and webhook-out (`publish`), and scheduler, export, render, backup, status, payments and search for the services they call; `npm run keys` prints the complete list;
   - holders receive the same secret in their own `.env`: the console's `*_API_KEY` variables and `GATEWAY_METRICS_TOKEN`, the gateway's `AUTH_API_KEY`/`MEDIA_API_KEY`/`NOTIFY_API_KEY`/`RATELIMIT_API_KEY`/`GEO_API_KEY`/`CONTENT_API_KEY`, every service's `AUDIT_API_KEY` and `WEBHOOK_OUT_API_KEY`, the scheduler's `TARGET_KEYS`.
4. **Files**: `atc-gateway/routes.json` (auth, media, content bundles, JWKS, the status page and the Stripe webhook through the gateway) and `atc-console/services.json` (every service with its local URL and key variable). With `--public` an existing `routes.json` is operator-owned: its hosts, limits and extra routes stay, and only routes a newer release adds are appended, each named in the setup output for review. If you edit routes, do not give an upload route a `retry` policy: it buffers request bodies in memory up to the route's `bodyLimit`. The only anonymous routes to atc-auth are `/api/auth/v1/auth/` and sign-up (`POST /api/auth/v1/users`, exact): user management under the same path stays private. `setup` and `up` replace the unmodified route of releases before 1.46 (the previous file is kept in `atc-gateway/data/`); a route you changed is left alone, and they warn and `doctor` fails while it reaches further. The gateway's media key carries `enduser`, so each signed-in user sees only their own files, up to `KEY_QUOTA_BYTES` (200 MiB by default) each. atc-media is the only service that separates end users: a route of your own with `auth: "user"` and another service's key is warned about.
5. **MCP**: an `atc-mcp` key on every service that has MCP tools, and the untracked, 0600 `mcp.env` and `.mcp.json` here (see "MCP server").
6. **First admin**: username `admin` (or `--admin-username`) with a generated password, printed once. Nothing is created when an administrator already exists.

Every `.env`, `atc-gateway/routes.json`, `atc-console/services.json`, `mcp.env` and `.mcp.json` is written owner-only (0600), and `setup` and `up` tighten existing ones; run the services as the same user that runs the stack. (The copies under `compose/config/` stay world-readable because the containers' `node` user reads them through a bind mount; they name key variables, not keys.)

Running `setup` again is safe: existing secrets, keys and any value you edited by hand are kept; only placeholders and missing entries are filled. Delete a line from a `.env` to get the stack's default back. Console's adapter-node application is rebuilt on every setup boundary so a build artifact left by an older source checkout is never accepted as current.

## Local versus server

By default the stack is **local**: `HOST=127.0.0.1`, plain HTTP everywhere (every service gets `ALLOW_INSECURE_URLS=true`, the 1.34 exception to the https-only rule for configured `*_URL`s; the stack sets it whenever the URLs it hands out are http, in `--public` mode too, because the services reach each other over your private network without TLS; terminate TLS between hosts, change the URLs to https and drop the variable to close it), `COOKIE_SECURE=false`, notify's mail transport `json:` (mails are logged, not sent), and the outbound guards of scheduler and webhook-out opened for loopback (`TARGET_ALLOW_HTTP=true`, `TARGET_ALLOW_PRIVATE=true`, `TARGET_ALLOWED_HOSTS=127.0.0.1,localhost`) so jobs and webhooks can reach the other services and local receivers.

`npm run setup -- --public --host 10.0.0.5` keeps every security default from the templates (HTTPS-only outbound, secure cookies, allowlists empty until you fill them), uses the given host for service-to-service URLs, keeps `PUBLIC_BASE_URL`s you set, and does not rewrite an existing `atc-gateway/routes.json`. Put a TLS-terminating proxy in front and list it as described below.

The host and the kind of installation are recorded in a comment in `atc-console/.env`. `setup`, `up`, `upgrade`, `keys`, `mcp:config` and `doctor` go by it, so leaving out `--public` or `--host` later changes nothing: each service keeps the `HOST` in its own `.env`, and the others are pointed at it. `--public`, `--local` and `--host` change the mode on purpose; `--host` moves every service. An end-user token issuer you wrote into `atc-auth/.env` (`JWT_ISSUER`) stays. For an installation from before 1.47 the mode is derived from its files; when they disagree, `setup` and `upgrade` stop and ask for `--public` or `--local` once.

A local installation loosens three settings: `COOKIE_SECURE=false` (console), `TARGET_ALLOW_HTTP=true` and `TARGET_ALLOW_PRIVATE=true` (scheduler and webhook-out, with this host's names on `TARGET_ALLOWED_HOSTS`). They are safe only where nothing but this host can connect, so `setup` warns and `doctor` fails when one of them is on in any service whose `HOST` is not loopback, whoever set it. Every command that would leave a local installation with a service on another address is refused before a change, whether `--local` was typed or recorded: add `--public` for a server, or `--host 127.0.0.1` to move every service to loopback. `--public` on an installation that was not known to be public takes this host's names off the lists, turns both outbound settings off in the scheduler and webhook-out, whoever turned them on, and says so; hosts of yours stay listed. What you turn on again after that stays. If that change is interrupted, the record says so, `doctor` fails, and the next `setup` finishes it.

The stack reads every `.env` with the parser behind `node --env-file`, so its checks see what the service sees: of several assignments the last one counts, `export` and spaces around `=` are allowed, a `#` starts a comment outside quotes. Where it writes a variable, one assignment is left.

### Proxies and `TRUSTED_PROXIES`

`TRUSTED_PROXIES` lists the addresses whose `X-Forwarded-*` headers a service believes: IP addresses and CIDR ranges, comma separated, no host names. The service reads `X-Forwarded-For` from the right over the listed addresses; the first one that is not listed is the client. A connection from an address that is not listed loses its forwarding headers and is its own client, so a service may be reachable directly and through the gateway at once.

| `.env` | Lists | Written by |
|---|---|---|
| Services the gateway's routes send requests to (auth, media, content, status and payments with the generated routes) | the address the gateway connects from: `127.0.0.1,::1` when the route names loopback, the host's own address when it names that (`--host 10.0.0.5`), the gateway's fixed address under compose | `setup`; `up` again when `HOST` or `routes.json` changed |
| `atc-gateway` | what stands in front of the gateway: your TLS terminator, a CDN's published ranges | you |
| `atc-console` | what stands in front of the console | you |
| every other service | nothing | `setup` |

The gateway passes on exactly one address, the client it found, so the services never list what is in front of the gateway. The stack marks each list it writes with a `# set by atc-stack` line and keeps any list without that line, an empty one included. If services run on several hosts, or a route names a service by host name, the stack cannot know the gateway's address: `setup` and `up` say so, and you write it in that service's `.env`.

Listing loopback means that every process on the host can name a client address to the services behind the gateway, by connecting to their port and writing the header. That is accepted on a host that runs only this stack: such a process could read the `.env` files of the same user anyway. It also covers everything that arrives over loopback on behalf of someone else, which is not accepted: an SSH tunnel, a TCP forwarder or a container port proxy hands outside connections over as `127.0.0.1` with the header as the outside caller wrote it. Do not point one at a service port. An HTTP proxy on the same host that serves such a service directly (media, for example) must set or append `X-Forwarded-For`, never pass on the caller's.

Never list a container bridge (`172.17.0.1`), where connections to a published port arrive from, or a range clients live in. `doctor` reports both, and fails on a list the service would refuse.

`TRUST_PROXY` and `TRUST_PROXY_HOPS` are gone and every service refuses to start while one is set. `setup` and `up` remove them: a value the stack wrote, or one that described the gateway, becomes the list above; 0 stays "nobody". Where a proxy was trusted whose address the stack does not know (the gateway's and the console's own proxies), they change nothing and name the files in which you have to write `TRUSTED_PROXIES`.

In `--public` mode three services reach other hosts on your behalf, and each refuses private and loopback targets until you allow them in its own `.env`: `atc-scheduler` (job targets), `atc-webhook-out` (subscriber URLs) and `atc-status` (monitor targets, including the seeded checks of the other services, and heartbeat/TLS/TCP monitors). Set `TARGET_ALLOWED_HOSTS` there to the exact hosts they may call (the stack's own service hosts for status, your receivers for webhook-out) and keep `TARGET_ALLOW_HTTP=false` unless a target really is plain HTTP; an empty list with `TARGET_ALLOW_PRIVATE=true` is refused at start. The stack deliberately does not guess these lists: they are the SSRF boundary.

Options: `--root <dir>` (default: the parent of this checkout), `--admin-username <name>` (default `admin`), `--admin-password <password>` (otherwise generated), `--install`.

## Docker Compose

`npm run compose` writes `compose/docker-compose.yml`, which builds every service from its own `Dockerfile` (`atc-web/<id>:local` images) and runs them on one network:

```bash
npm run setup                     # once: secrets, keys and the JWT key pair the containers reuse
npm run compose                   # or: npm run compose -- --port-offset 10000 when the PM2 stack uses the ports
docker compose -f compose/docker-compose.yml up -d --build
docker compose -f compose/docker-compose.yml exec atc-console node --disable-warning=ExperimentalWarning scripts/admin.js create admin
```

- Generated next to it: one env file per service (`compose/env/<id>.env`, mode 0600, the same secrets as the local `.env` files; relative host paths are dropped so the images' own `/data`, `/config` and `/keys` apply), the gateway's `routes.json` and the console's `services.json` under `compose/config/`. Everything in `compose/` is untracked. The compose file itself holds no secrets.
- Services call each other by container name (`http://atc-media:3003`); scheduler and webhook-out may reach those names. Only the gateway (3000), the console (3004) and media (3003, for signed file URLs; `PUBLIC_BASE_URL` points at the published port) are published, on 127.0.0.1. `--port-offset N` adds `N` to those host ports.
- One named volume per service (`<id>-data` at `/data`); atc-auth's keys are mounted read-only from `atc-auth/keys`. atc-backup mounts every data volume at `/sources/<id>` and backs them all up. Those mounts are **read-write on purpose**: SQLite reads a WAL database through its `-shm` file, so a read-only mount makes the online backup fail. The backup service only reads them; the isolation is the container boundary, not the mount flag. Restores never write into a live volume unless `ALLOW_LIVE_RESTORE=true` is set.
- The network is `172.30.0.0/24` and the gateway has the fixed address `172.30.0.10` in it, the only one the services behind it list in `TRUSTED_PROXIES`; other containers get theirs from the upper half of the range. If another network on the host uses the range (`docker compose up` then reports overlapping address space), pick a free private /24: `npm run compose -- --subnet 10.77.5.0/24`. An older network of the same name has to be removed once with `docker compose down`.
- Start order: the gateway waits for auth; backup and status wait until every other service is healthy, so their first backups and checks find everything up. Each service's `stop_grace_period` is its own PM2 `kill_timeout` from `ecosystem.config.cjs` (20 s for auth, 615 s for the console), so `docker stop` gives it the same budget.
- Stripe stays off until `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` are set in `atc-payments/.env` and `npm run compose` runs again.

## Scaling model

Every service is **one process on one SQLite database**; the stack scales up, not out. The suite is built for a small team's single host: one machine runs all 20 services, and an unreachable machine means downtime until you restore. What that means in practice:

- **Capacity** comes from the machine (CPU for render and media variants, disk and memory for everything else) and from the per-service limits in each `.env` (`RATE_LIMIT_MAX`, quotas, worker pools). `npm run load` and `npm run load -- --profile writes` measure where it bends.
- **Recovery point** is the backup interval of `atc-backup` (default 6 hours, `BACKUP_INTERVAL_MIN`) plus the second copy in `atc-media` (on the same host, so it does not survive the loss of the host; ship backups elsewhere for that, see "High availability"); recovery time is a restore plus a start, or a promotion of a warm standby (see "High availability").
- **Second instances are not supported** for a stateful service: two processes on one database file would fight over the write lock and workers. The per-service READMEs ("Scaling model") say which parts could be split (gateway and render are stateless candidates) and `docs/READINESS.md` classifies each service.
- **Splitting workers** from API processes (`--split-workers`) is supported where a service has a background worker, and is the supported way to isolate heavy work.

If you need more than this, the next step is per-service: move that one service's storage to a server database. The HTTP contracts do not change.

## High availability

Active/passive with a warm standby; never two writers on one database. Pieces:

1. **Gateway failover.** A route lists both hosts in `upstreams`. The gateway polls each upstream's `healthPath` every `UPSTREAM_HEALTH_INTERVAL_MS` (default 5 s) and opens a failing one's breaker before client requests reach it; a passing one rejoins within one interval. Several gateways behind a load balancer are fine: the gateway keeps no state ([atc-gateway examples/upstream-failover.md](https://github.com/alitalipcalikoglu/atc-gateway/blob/main/examples/upstream-failover.md)).
2. **Snapshot shipping.** The standby host has the same folders and `.env` secrets, services stopped. From cron, every backup interval, `npm run standby -- <source> <file>` in its `atc-backup` pulls the primary's newest successful snapshot of each SQLite source, checks the SHA-256 and `PRAGMA integrity_check`, and swaps it in ([atc-backup examples/standby.md](https://github.com/alitalipcalikoglu/atc-backup/blob/main/examples/standby.md)). The RPO is the primary's `BACKUP_INTERVAL_MIN` plus the pull.
3. **Failover runbook.**
   1. Confirm the primary is down, or stop its services: a split brain loses data.
   2. On the standby, run the pull once more for every source, then start the services (`pm2 start ecosystem.config.cjs` per folder, or `npm run up` here).
   3. `node bin/stack.js status` must show every service `ok`; the gateway moves traffic by itself once `/health` passes.
   4. Rebuild the old primary as the new standby before switching back; never start both.

Directory sources (local media files, key folders) ship as `tar.gz` trees and are unpacked by hand, or kept on shared storage (a network file system both hosts can mount; atc-media stores files on a local path only). Writes after the last snapshot are lost on promotion.

## Load test

`npm run load` drives the gateway with plain `fetch` loops (no load-test dependency) and prints, per route, requests, rate, p50/p95/p99/max latency, errors (network failures and 5xx), 429s and other 4xx. It exits non-zero when any route had errors.

```bash
npm run load -- --url http://127.0.0.1:3000 --duration 30 --concurrency 20
npm run load -- --routes "GET /health,GET /status/summary.json" --json
```

`--profile writes` instead drives the services that take a SQLite write on every request, directly and with the console's admin keys: `atc-ratelimit` checks, `atc-queue` enqueue and pull, and `atc-shortlink` clicks (it creates a `loadtest` policy, a `loadtest` queue and a `loadtest` short link first; delete them afterwards). Use it to watch p95/p99 and 5xx while the writers compete for each database's single write lock, and compare with the idle numbers before deciding that a service needs a different storage model. It ignores `--url` (passing both is an error) and retries its three setup calls on a 429 as the `Retry-After` header says. When more than half of a run's requests are 429s the table says so: that run measured the service's `RATE_LIMIT_MAX` for the console key (or the gateway policy), not the write lock; raise the limit on a load host first. Memory budgets ("RSS flat") are judged from the second run onward: every Node service grows its heap once on the first heavy run and stays flat afterwards.

```bash
npm run load -- --profile writes --duration 20 --concurrency 20
```

The services keep their own per-IP limits (`RATE_LIMIT_MAX`, shortlink `REDIRECT_RATE_LIMIT_MAX`), so the `429` column fills quickly on one machine. To measure the write lock itself, raise those limits in the three `.env` files for the test, restart, and put them back afterwards.

```
http://127.0.0.1:3000  5s  5 loops per route
route           requests     rps  p50 ms  p95 ms  p99 ms  max ms  errors    429  other 4xx
gateway health     23428  4671.3     0.8     2.4     3.8    37.8       0      0          0
status json        23235  4628.7     0.8     2.4     4.5    16.8       0  22933          0
```

Default routes are public and change nothing: `/health`, `/.well-known/jwks.json`, `/status/summary.json`, `/status`. Every loop runs from one address, so the gateway's per-route and per-IP limits answer 429 quickly (counted apart, not as errors): that column shows the limits working, the rest shows the cost of a request through the gateway. Measure upstream latency with routes that have no limit, or raise the route's `rateLimit` in `routes.json` for the run.

## Service list

| Service | Port | Repository | What it does | Calls |
|---|---|---|---|---|
| atc-gateway | 3000 | [atc-gateway](https://github.com/alitalipcalikoglu/atc-gateway) | Public edge: routes, JWT verification, service-key injection, CORS, per-IP limits, central rate limit policies, geo headers, header rewrites, retries, WebSocket proxying, per-route concurrency, a request budget (`REQUEST_BUDGET_MS`) that every route must fit and that sets the shutdown time | auth (JWKS), ratelimit, geo, audit (refusals, route reloads), every upstream (auth, media, content, status, payments webhooks) |
| atc-notify | 3001 | [atc-notify](https://github.com/alitalipcalikoglu/atc-notify) | Queued e-mail with code and operator templates, scheduled sends, cancel, attachments from media, retries and bulk retry, suppression list (bounces, complaints, one-click unsubscribe), send quotas, delivery events. API/worker split-capable. | audit, media (attachments), webhook-out (delivery events) |
| atc-auth | 3002 | [atc-auth](https://github.com/alitalipcalikoglu/atc-auth) | Users, passwords (history, optional breach check), end-user MFA (TOTP), ES256 JWT + JWKS, refresh tokens, e-mail verification, password reset | notify, webhook-out, audit |
| atc-media | 3003 | [atc-media](https://github.com/alitalipcalikoglu/atc-media) | Uploads (direct, ticketed, chunked and resumable), deduplication, image variants, signed URLs, search and tags, trash with restore and permanent delete, optional ClamAV scan with quarantine, admin keys over every owner's files | audit, webhook-out (file events), ClamAV (optional, `CLAMD_HOST`) |
| atc-console | 3004 | [atc-console](https://github.com/alitalipcalikoglu/atc-console) | Admin web app for every service: own admins, 2FA, console log | every service, audit |
| atc-audit | 3005 | [atc-audit](https://github.com/alitalipcalikoglu/atc-audit) | Append-only event log with a hash chain, filters, resumable export, per-source retention with legal holds, scheduled chain self-check, signed anchors also exported as files | webhook-out |
| atc-shortlink | 3006 | [atc-shortlink](https://github.com/alitalipcalikoglu/atc-shortlink) | Short links, batch creation, click statistics and export, QR codes, UTM handling, country/device/language targets with weights, custom domains, password and interstitial pages, click webhooks on a durable retry queue, optional Safe Browsing check | audit, Google Safe Browsing (optional key) |
| atc-flags | 3007 | [atc-flags](https://github.com/alitalipcalikoglu/atc-flags) | Feature flags and typed settings per environment, rollouts, targeting rules, approval of changes to protected environments | webhook-out, audit |
| atc-scheduler | 3008 | [atc-scheduler](https://github.com/alitalipcalikoglu/atc-scheduler) | Cron and one-shot jobs calling HTTP targets with signatures and retries. API/worker split-capable. | flags, notify, webhook-out (targets and events), export, queue, backup, status, render, payments (targets), audit |
| atc-webhook-out | 3009 | [atc-webhook-out](https://github.com/alitalipcalikoglu/atc-webhook-out) | The durable, general-purpose outbound-webhook service: subscriptions, signed deliveries, retries, replay. API/worker split-capable. | audit, status (delivers `ops.*` to the alert hub), search (delivers `content.release.*` to the content mirror) |
| atc-search | 3010 | [atc-search](https://github.com/alitalipcalikoglu/atc-search) | Full-text search over your documents with facets, highlights and Turkish stemming (SQLite FTS5); mirrors published atc-content releases; synonyms, stop-words, typo tolerance, field queries and numeric ranges, browse with the same query and filter grammar, optimize and integrity maintenance | content, audit |
| atc-ratelimit | 3011 | [atc-ratelimit](https://github.com/alitalipcalikoglu/atc-ratelimit) | Central rate limits and quotas: policies (sliding window, token bucket, leaky bucket, dry run), overrides, blocks, subject reset, paged policies and top subjects; SQLite or in-memory counters | audit |
| atc-geo | 3012 | [atc-geo](https://github.com/alitalipcalikoglu/atc-geo) | IP geolocation (MMDB), countries, currencies, time zones, phone normalization with national plans for common countries, places, reverse geocoding, CIDR lookup, time zone by coordinates, place search | audit |
| atc-content | 3013 | [atc-content](https://github.com/alitalipcalikoglu/atc-content) | Translations and content strings: namespaces, locale fallback chains, ICU plural/select checks, translator review with assignees, key history and comments, numbered releases with diff, translation memory and optional machine translation, ETag bundles (public through the gateway at `/api/content/v1/bundles/`) | webhook-out, audit |
| atc-export | 3014 | [atc-export](https://github.com/alitalipcalikoglu/atc-export) | Background data exports: CSV/NDJSON/XLSX (columns, gzip, BOM, delimiter, cron schedules with time zone and catch-up policy, completion events) from audit events, users, links, flags, media metadata, translation keys, payments and ledger, status incidents and alerts, queue messages, scheduler runs, webhook deliveries, notify messages and suppressions, spooled with per-page checkpoints (resume) and uploaded as private media files by a leased worker; retention | media, notify, audit (events + forwarding), auth, shortlink, flags, content, payments, status, queue, scheduler, webhook-out (sources and `export.*` events) |
| atc-render | 3015 | [atc-render](https://github.com/alitalipcalikoglu/atc-render) | PDF rendering from versioned JSON layout templates: Unicode and custom fonts, tables across pages, images, QR; streamed, stored in media or queued as background jobs; cancel, template preview, PDF/A, RTL, completion events | media, webhook-out (`render.*` events), audit |
| atc-queue | 3016 | [atc-queue](https://github.com/alitalipcalikoglu/atc-queue) | Durable message queue: delays, priorities, dedupe keys, leased pulls with ack/nack/extend or signed push delivery, retries, dead letters with redrive | webhook-out, audit, push receivers (per-queue URL) |
| atc-backup | 3017 | [atc-backup](https://github.com/alitalipcalikoglu/atc-backup) | Scheduled online SQLite backups of every service database: integrity check, SHA-256, retention, download with Range, verify, restore to a file or guarded live restore (owner /health probes) or from the media copy, encryption with a key ring (`BACKUP_KEYS`), key rotation (rekey), reconcile, media copy retry, WAL segment shipping | media, webhook-out, audit |
| atc-status | 3018 | [atc-status](https://github.com/alitalipcalikoglu/atc-status) | Uptime monitors for every service's /health and /ready and any URL, automatic incidents, e-mail alerts, DNS checks, TLS expiry warning, recurring maintenance windows, incident updates and post-mortems, alert routing per monitor (e-mail, signed webhook), e-mail subscribers with preferences (public page and JSON POST under /status) and digests, public status page and RSS feed at /status through the gateway | notify, webhook-out, audit |
| atc-payments | 3019 | [atc-payments](https://github.com/alitalipcalikoglu/atc-payments) | Stripe payment intents and refunds over REST: idempotency keys, signed webhooks at /api/payments/v1/webhooks/stripe, state machine, ledger, disputes with evidence, events | Stripe (operator keys), webhook-out, audit |
| atc-stack | – | [atc-stack](https://github.com/alitalipcalikoglu/atc-stack) | This installer and runner | – |

Every service is its own repository and deployable alone; "Calls" lists the services it talks to over HTTP when configured (all optional except auth → notify for verification and reset mails). Browsers only ever reach the gateway and the console.

## Conventions

Every service and the console follow the same contracts; `test/consistency.test.js` checks them against each `openapi.yaml`.

`npm run contracts:check` is strict about routes: `openapi-validation/routes/<service>.json` declares every route a service serves, and the gate fails both when a declared route is missing from the service's `openapi.yaml` and when the spec has a route nobody declared. A route that is in the spec on purpose but must stay undeclared goes into `openapi-validation/internal-routes.json` with a reason (the file is empty today); an entry that matches no spec route fails too. Every key of a service's `.env.example` must be set by `src/manifest.js`, listed with its default in `src/env-knobs.js` (so a generated `.env` shows every knob and an older `.env` gains new ones), or be host-only (`HOST`, `PORT`, the TLS paths); `test/env-knobs.test.js` enforces it.

- **Lists**: every `GET` list answers `{ items, nextCursor }`. Pass `nextCursor` back as `cursor` with an optional `limit`; it is `null` on the last page and always `null` for complete lists. No list pages by `before`, `offset` or page numbers, and search results are `items` too.
- **Ids**: generated ids have one format, `<prefix>_<time><random>` (2-4 letter kind, creation time in base 36, 16 hex characters), for example `usr_`, `fil_`, `msg_`, `exp_`, `adm_`. Rows that only order a log expose `seq`, never `id`. Names chosen by people (flag keys, index names, link codes, policy names) stay natural keys.
- **Idempotency**: write routes that create something or start work accept `Idempotency-Key` (8-255 of `A-Za-z0-9._:-`). The first 2xx answer is kept for 24 hours per API key and caller (the console's `X-Actor`, an end-user `X-Access-Token`); a repeat replays it with `Idempotent-Replayed: true`, another body is `409 IDEMPOTENCY_MISMATCH`, a repeat during the first is `409 IDEMPOTENCY_IN_PROGRESS`. It is opt-in per route and never on routes that answer with a secret (API keys, signing secrets, signed URLs, MFA setup). atc-payments keeps its own required key; atc-notify and atc-webhook-out keep their permanent deduplication and read the same header. Service-to-service publishers send the header too.

## API keys

Every service uses the platform's one role scheme, `read`, `write`, `readwrite` (the default when a key has no role) and `admin`; `setup` issues each holder the least role its calls need (`src/manifest.js`: `CONSOLE_ROLES`, the scheduler's `TARGET_KEYS`, the export sources). `npm run keys` lists who may call which service (holder, role, expiry; never secrets). `npm run keys -- rotate <issuer> <holder>` mints a new secret for one key and writes it on both sides: the issuer's key list and the holder's `.env` (and the MCP files when they hold it); role, scopes and expiry stay. Only the variables that carry that key change: every other byte of every file, including the URLs and settings of a `--public` install, stays. The files are staged first and then renamed into place, and a failure puts the old content back; if that fails too, or the process is killed, run the same command again: it sets a fresh secret on both sides. Example after a leak: `npm run keys -- rotate atc-media atc-gateway`, then `npm run up` so both services restart and the old secret stops working. `rotate <issuer> --all` rotates every key the issuer has at once (after a suspected leak of the issuer's `.env`); holders the stack does not write, such as an external caller you added by hand, are listed so you can hand them their new secret. A key line may end in `@YYYY-MM-DD`; every service on `atc-service-core` 1.34 or later refuses the key after that day. `rotate … --expires YYYY-MM-DD` sets that date on the rotated keys and `--expires none` removes it; `setup` keeps an expiry it finds (role and scope changes keep it too) and never adds one by itself. `npm run doctor` reports expired keys and keys expiring within 30 days.

### Actor signing secrets

atc-content, atc-export, atc-flags and atc-render record who did something. The console names the signed-in admin in `X-Actor` and signs the name with a secret that only the console and that one service hold: `ACTOR_SIGNING_KEY` in the service, `<NAME>_ACTOR_SIGNING_KEY` in the console, named by `actorSigningKeyEnv` in `services.json`. A service with `ACTOR_KEYS` and no signing key does not start, and the console refuses a signing key that two services share or that equals an API key. `setup` (and `up`, when one is missing) writes them; `keys rotate` does not touch them. To rotate one, empty the line in the service's `.env` (`ACTOR_SIGNING_KEY=`), run `npm run setup` (it writes the new secret on both sides), then `npm run up`: admin writes to that service are refused until both processes restarted.

## Ports

| Service | Port | | Service | Port |
|---|---|---|---|---|
| atc-gateway | 3000 | | atc-audit | 3005 |
| atc-notify | 3001 | | atc-shortlink | 3006 |
| atc-auth | 3002 | | atc-flags | 3007 |
| atc-media | 3003 | | atc-scheduler | 3008 |
| atc-console | 3004 | | atc-webhook-out | 3009 |
| | | | atc-search | 3010 |
| | | | atc-ratelimit | 3011 |
| | | | atc-geo | 3012 |
| | | | atc-content | 3013 |
| | | | atc-export | 3014 |
| | | | atc-render | 3015 |
| | | | atc-queue | 3016 |
| | | | atc-backup | 3017 |
| | | | atc-status | 3018 |
| | | | atc-payments | 3019 |

## Adding a service

A new service is part of the stack from its first release. In the same delivery:

1. Add its entry to `src/manifest.js`: `id` (folder, PM2 name, console id), `port`, `keysVar` when it issues API keys, `env(ctx)` for the values a local stack needs (secrets via `ctx.secret`, keys via `ctx.issue`, URLs via `ctx.url`/`ctx.publicUrl`, operator-kept values via `ctx.keep`, outbound guards via `ctx.outbound`), `files(ctx)` for generated files, `prepare(ctx)` for one-off steps, and `atc-console` when the console shows it (type, label, key variable, polling).
2. Add the holders it needs to other entries: the console's key comes from `console.keyEnv` automatically; a key for another service is one `ctx.issue(...)` in that service's `env`.
3. Add the port to the table above and a template line to `test/stack.test.js` so the wiring test covers it.
4. Run `npm run setup` and `npm run dev`; every service, old and new, must report `ready`.

## Dependencies and SBOM

`npm run deps:check` runs `npm audit --omit=dev` and `npm outdated` in every service and prints one table (vulnerabilities by severity, packages behind, packages a major version behind); it exits non-zero on any high or critical finding, or when audit could not run (`--json` for scripts). It changes nothing: updating a dependency stays a deliberate, tested act per service. `npm run sbom` writes a CycloneDX bill of materials of the production dependencies of every service (from its `package-lock.json`) to `sbom/<service>.cdx.json` (git-ignored; `--dir` to choose another folder), for audits or a supply-chain scanner. Run both before a release.

## Releasing

Every repository shares one version. A release runs locally in three resumable steps; progress is
kept in `.release/v<version>.json` (untracked), so a failed or killed step can simply be run again: commits it
had not pushed are pushed, and files it was in the middle of bumping go into a git stash.

`main` never names a tag that does not exist yet, so an install or upgrade works at any moment of a release.
The candidate manifest names every tag; it stays on the branch `release/v<version>` of atc-stack until `publish` has
pushed them, and then `main` and the tag of atc-stack arrive in one atomic push. The same for `atc-service-core`.

1. Write the release notes to `releases/v<version>.md`.
2. `npm run release:prepare -- <version>`: requires a version above the supported one and
   checks that all 22 repositories are clean and in sync on `main`; runs every repository's gate
   (`npm ci`, tests, typecheck, `npm audit --omit=dev`; the stack suite with `STACK_INTEGRATION=1`) before
   anything irreversible; then bumps `atc-service-core`, gates it again with the new lockfile, commits,
   tags it and pushes commit and tag together (the first irreversible step, and the earliest possible one: every service pins
   that tag); bumps every service to that tag and runs its gate; then writes the candidate
   `installation-manifests/v<version>.json`, moves `supported.json`, removes the previous manifest
   and release files and pushes the candidate commit to `release/v<version>`. The atc-stack checkout stays on that
   branch until `publish`. A gate that fails after a bump resets that
   repository to `HEAD`, so the same command can be run again.

   **Rerun after a late fix.** Commit the fix in the repository, push it (a fix in atc-stack goes on the
   release branch; what reached its `main` meanwhile is merged there first, and the step says so), and run the same
   `release:prepare` again, then `release:verify`; nothing is restored or committed by hand. The state file keeps, per
   repository, the `HEAD` sha its gate passed at: only repositories whose `HEAD` moved are gated
   again, and the gate after a bump is skipped when the bump touched nothing but `package.json` and
   `package-lock.json`. A service already at the version whose last commit is not `release: v<version>`
   gets a new `release: v<version>` commit on top of the fix (empty if nothing else changed). The
   candidate is regenerated when the stack's last commit is not the candidate or its manifest names an
   older commit of any repository; the previous manifest is read from git history, so the working
   tree does not need it. A fix on `atc-service-core` after its tag was pushed is refused: tags never
   move, so that needs the next version. `release:verify` then matches 21/21 manifest commits.
3. `npm run release:verify -- <version>`: integration suite, contracts, client pilots, MCP E2E,
   every Console smoke, all 20 Docker images (healthy as `node`, exit 0 on SIGTERM), and a fresh
   `install:all --ref main` from GitHub, with atc-stack from the release branch, whose commits must match the candidate manifest. The commits that passed are recorded, and `publish` tags no others. Stop the
   local stack first; the install uses ports 3000-3019 and the step refuses while any of them is open.
4. `npm run release:publish -- <version>`: tags the 20 services at the manifest commits, then moves `main` of
   atc-stack to the candidate together with its tag, checks the remote tags, runs a fresh default `install:all` (exact tags, three suites, reuse),
   writes `releases/v<version>.json`, updates `PROJECT_STATE.md`, pushes and deletes the release branch. Existing tags are never
   moved.

`test/docs-version.test.js` fails when a document still names an older suite version.

## Code layout

| Class | File | Role |
|---|---|---|
| `EnvFile` | `src/env-file.js` | `.env` read/modify/write that keeps comments and order |
| `SERVICES` | `src/manifest.js` | The service list: ports, keys, env, files, console entry |
| `SetupContext` | `src/setup-context.js` | In-memory envs, secrets, key issuing, routes and services.json, save |
| `Stack` | `src/stack.js` | `setup`, `up`, `down`, `dev`, `status`, `matrix`, `backup`, `restore`, `maintenance`, first admin |
| `Snapshot` | `src/snapshot.js` | Whole-workspace backup creation and validated restore |
| `Doctor` | `src/doctor.js` | `doctor`: read-only host and workspace checks with ok/warn/fail per line |
| `Upgrade` | `src/upgrade.js` | `upgrade`: two-phase move of every repository to the supported release, then setup, up, matrix |
| `Rollback` | `src/rollback.js` | `rollback`: old code, configuration and data together, started by the old stack |
| `UpgradeJournal` | `src/upgrade-journal.js` | What `upgrade` and `rollback` remember between runs (`<root>/.atc-upgrade`) |
| `Credentials` | `src/credentials.js` | The configuration a rollback goes on with: the one in use now, without what the upgrade did to it |
| `Checkouts` | `src/checkouts.js` | The workspace's repositories as git checkouts |
| `Release` | `src/release.js` | `release:prepare`, `release:verify`, `release:publish` |
| `McpConfig` | `src/mcp-config.js` | `atc-mcp` keys per service, `mcp.env`, `.mcp.json` |
| `Compose`, `ComposeContext` | `src/compose.js` | `compose`: docker-compose.yml, env files and config for containers |
| `LoadTest` | `src/load-test.js` | `load`: fetch loops per route, latency percentiles, errors |
| `Cli` | `bin/stack.js` | Argument parsing |

## MCP server

[`mcp/`](mcp/README.md) is one local STDIO [Model Context Protocol](https://modelcontextprotocol.io) server over the generated typed clients: 193 tools, read tools for every service plus safe writes (create, update, enqueue, publish, start an export, render a stored document, create a monitor or a payment intent). Nothing destructive or irreversible is exposed (no delete, purge, refund, cancel, restore, revoke, rotate or key/role change); atc-auth is read-only with secrets filtered; atc-console only answers the status probe. `mcp/tool-policy.mjs` holds the per-service decision with a reason for every excluded write class.

### Configuration is generated

`npm run setup` issues a dedicated `atc-mcp` key on every service that has tools. A first setup is **read-only**: every key is a `read` key, and write access is an explicit `npm run mcp:config -- --full`. The full roles are the smallest that cover the tools (`read` for audit and auth, `admin` for notify, queue, status and backup, `write` for payments, `readwrite` elsewhere; media keys have no roles), and writes two files at the root of this checkout:

- `mcp.env`: `STACK_MCP_<SERVICE>_BASE_URL` for every service and `STACK_MCP_<SERVICE>_API_KEY` for every service with tools.
- `.mcp.json`: the standard `mcpServers` entry (`command: node`, `args: [--experimental-strip-types, --disable-warning=ExperimentalWarning, <this checkout>/mcp/bin/stack-mcp.js]`, `env` from `mcp.env`).

`npm run mcp:config` re-issues the keys and rewrites both files without a full setup; `-- --read-only` switches every MCP key to `read` and the server offers read tools only, without atc-media's, atc-notify's admin reads and the rate-limit peek (media gets no key; this is the default of a first setup), `-- --full` gives the write roles, and the choice is kept by later setups. `-- --print` prints the `.mcp.json` document. A role change edits the service's `.env`: restart it (`npm run up`) before using the MCP server.

> **The two files hold API keys.** They are written owner-only (0600) and ignored by git. Do not commit them, paste them into tickets, or copy them to another machine; run `npm run mcp:config` there instead. Keep the default read-only mode unless the agent needs to write.

### Adding it to a client

Install the server's own dependencies once: `cd mcp && npm install`.

- **Claude Code**, user scope: `claude mcp add-json atc-stack "$(node -e "console.log(JSON.stringify(require('./.mcp.json').mcpServers['atc-stack']))")"` (run in this checkout). For the project scope, Claude Code reads `.mcp.json` from the folder it is started in: start it here, or copy the file to your project root (it stays untracked; keep it out of git there too).
- **Claude Desktop**: merge the `mcpServers.atc-stack` entry from `.mcp.json` into `claude_desktop_config.json` (macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`) and restart the app.
- **Other MCP clients** (Cursor, VS Code, Windsurf, Zed, any SDK client): use the same `command`, `args` and `env` from `.mcp.json` as a STDIO server; most accept the `mcpServers` shape as it is.

Node 22.13+ must be on `PATH` as `node` for the client that starts the server.

```bash
npm run mcp:test                         # policy, catalog, allowlist and boundary checks
STACK_INTEGRATION=1 npm run mcp:e2e      # real services and a real MCP client over STDIO
npm run mcp:catalog                      # regenerate the tools and catalog after a spec or policy change
```

## Documentation

- [docs/HOST_BOOTSTRAP.md](docs/HOST_BOOTSTRAP.md) — preparing a Linux host: PM2 `startup`/`save`, reverse proxy and TLS, firewall, log rotation, scheduled backups, routine commands.
- [docs/OBSERVABILITY.md](docs/OBSERVABILITY.md) — the request-id/`traceparent` propagation rules and structured-log field vocabulary every service is measured against.
- [docs/EVENTS.md](docs/EVENTS.md) — the event catalog: who publishes which event to atc-webhook-out, and how `ops.*` events reach people through the atc-status alert hub.
- [docs/UPGRADE.md](docs/UPGRADE.md) — how migrations apply on upgrade, what `backup`/`restore` cover, restore's validation and atomicity, and rollback.
- [docs/READINESS_TEMPLATE.md](docs/READINESS_TEMPLATE.md) — the 19-section production-readiness contract; every service has its own filled copy at `<service>/docs/READINESS.md`.
- [docs/READINESS.md](docs/READINESS.md) — index into every service's own `docs/READINESS.md`, one real line each.
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) — the `/v1/info` contract (Stage 7) every service serves, and what `stack status --matrix` does with it.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — what `stack status --matrix` reports and the compatibility semantics around it (major/minor `serviceCore` mismatch, API vs. schema compatibility, mixed-version rollout coverage).
- [test/integration/](test/integration/) — cross-service integration tests that spawn real service processes (`STACK_INTEGRATION=1 npm test`; plain `npm test` stays fast and spawns nothing).

## IP databases for atc-geo

Docker: put `city.mmdb` (and optionally `asn.mmdb`) into `atc-geo/mmdb/` before `npm run compose`; the directory is mounted read-only at `/mmdb` and `MMDB_PATH` / `ASN_MMDB_PATH` are set for you. Without a city file the container runs without IP geolocation. PM2: set `MMDB_PATH` (and `ASN_MMDB_PATH`) in `atc-geo/.env`; setup keeps your values. The service flags files older than `MMDB_MAX_AGE_DAYS` in `/ready`.

## License

MIT, see [LICENSE](LICENSE).
