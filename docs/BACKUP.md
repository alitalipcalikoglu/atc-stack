# Backup and restore

What `stack backup`/`stack restore` (`npm run backup` / `npm run restore --` from `atc-stack/`, or the
installed `atc-stack backup`/`atc-stack restore` binary — all three run the exact same code,
`bin/stack.js` → `Stack#backup`/`Stack#restore` → `src/snapshot.js`'s `Snapshot` class) actually do,
today, read from that code.

## What a snapshot contains

A snapshot is a plain directory — no archive/compression step (`Snapshot.create`). Default location `stack/backups/<timestamp>/` (ISO timestamp with
`:`/`.` replaced by `-`); `--dir <path>` overrides it, and must name a new or empty directory: a backup never overwrites or removes a file it did not write itself, and it refuses a directory inside one of the trees it copies. The directory is created owner-only (0700). Inside: one `manifest.json` plus one
subfolder per service.

Per service (`atc-stack/src/snapshot.js`, `EXTRA_PATHS`, `DB_SERVICES`, `ALL_SERVICES`):

| Service | What's captured | How |
|---|---|---|
| Every stateful service (every entry of `SERVICES` except the gateway: notify, auth, media, audit, shortlink, flags, scheduler, webhook-out, search, ratelimit, geo, content, export, render, queue, backup, status, payments, console) | its SQLite database at `DB_PATH` | `PRAGMA user_version` read, then `VACUUM INTO` a fresh file — a consistent read snapshot, safe against a live WAL writer, no service is stopped (`Snapshot.#backupDb`) |
| `atc-media` | `objects/` and `variants/` under `DATA_DIR` (content-addressed blob storage) | recursive directory copy |
| `atc-auth` | `keys/` (the JWT signing key pair) | recursive directory copy |
| `atc-gateway` | `routes.json` (its only state — no database) | file copy |
| `atc-console` | `services.json`, alongside its database | file copy |
| `atc-audit` | the Ed25519 anchor signing key pair — `ANCHOR_PRIVATE_KEY_PATH`, plus `ANCHOR_PREVIOUS_PUBLIC_KEY_PATH` when a rotation is in progress — **only when anchoring is configured at all** | file copy (see "Anchor key backup semantics" below — this one has real edge cases the others don't) |
| `atc-gateway` has no database | — | `DB_SERVICES` excludes it; `ALL_SERVICES` still includes it for `routes.json` |

The backup *service* (atc-backup) now covers the same ground on a schedule: databases through `BACKUP_SOURCES`, and the media blobs plus the auth and audit key directories through `BACKUP_TREES` (set by `npm run setup`, see `BACKUP_TREES` in `src/manifest.js`). It adds encryption at rest (`BACKUP_KEYS` key ring plus `BACKUP_ACTIVE_KEY`, operator-owned: the stack leaves both empty) and automatic restore drills. It leaves unfinished uploads and media's trash out (`BACKUP_TREE_EXCLUDE`). It does not capture the gateway's `routes.json` or the console's `services.json`. Setup writes `services.json` anew, and `routes.json` too on a local install; with `--public` (or when you edited it) `routes.json` is yours alone: `stack backup` includes it, the service does not, so run `stack backup` as well or keep the file in your own configuration repository. It copies each backup to atc-media as a second file, except the media blobs themselves (`MEDIA_COPY_EXCLUDE=atc-media-files`, set by setup): those copies would land inside the next archive. That atc-media runs on the same host, so none of this is an off-host copy; ship backups to another machine for that.

### atc-backup key ring

The stack leaves both variables empty (`BACKUP_KEYS`, `BACKUP_ACTIVE_KEY` in `src/manifest.js`); setup keeps whatever the operator put in `atc-backup/.env`. Keep the keys **outside** the backup volume: a backup that sits next to its only key is not protected.

- `BACKUP_KEYS=<id>:<64 hex>,<id>:<64 hex>` is the key ring. It is the only key form; the single `BACKUP_ENCRYPTION_KEY` variable (implicit id `default`) no longer exists. An existing encrypted backup that was written under `default` opens with `BACKUP_KEYS=default:<hex>`.
- `BACKUP_ACTIVE_KEY=<id>` picks the key that seals new backups; every other id in the ring stays readable. Empty means no encryption.
- Rotation: add the new `id:hex` to `BACKUP_KEYS`, point `BACKUP_ACTIVE_KEY` at it, restart, then run the rekey operation to rewrite older backups; remove the old id only after no backup uses it (`GET /v1/backups` shows each file's `keyId`).
- Standby pull and the decrypt CLI read the same ring: `BACKUP_KEYS=<id:hex,...> [BACKUP_KEY_ID=<id>] npm run decrypt -- <in> <out>` (run in `atc-backup/`). An encrypted snapshot is opened only by its exact `keyId`.
- Integrity checks and restore drills run in a killable child process bounded by `CHECK_TIMEOUT_MS` (default 600000); raise it for very large databases.

Every directory/file path above is resolved from that service's own `.env` at backup time (`DB_PATH`,
media's `DATA_DIR`, gateway's `ROUTES_FILE`, console's `SERVICES_FILE`, audit's
`ANCHOR_PRIVATE_KEY_PATH`), not hardcoded. A path inside the service folder keeps its relative path in
the snapshot. A database, media tree, `routes.json` or `services.json` configured **outside** the
service folder is stored under a fixed name, `<service>/_external/{db.sqlite,objects,variants,routes.json,services.json}`,
and every destination is checked (symlinks resolved) to lie inside the snapshot directory and not to
be the file being copied. `atc-auth`'s `keys` is the one exception, hardcoded rather than
resolved from `JWT_PRIVATE_KEY_PATH` — a pre-existing convention this phase deliberately left alone
(out of scope: this phase closes audit's gap, not auth's hardcoding; see "Auth regression" coverage
in `atc-stack/test/snapshot.test.js`, which proves the existing behavior still works unchanged).

`manifest.json` (`manifestVersion: 1`, or 2 when it holds an `_external/` entry, which an older stack refuses; `createdAt`, `entries: []`) records, per entry: `service`,
`kind` (`'db'`, `'dir'`, or `'file'`), `path` (inside the snapshot's service folder), `setting` (the `.env` variable that locates it, when it is configurable) and `external`, `packageVersion`
(that service's own `package.json` version at backup time), `sha256` (a per-file hash, or for a
directory a deterministic hash over every file's `relativePath\0sha256\n`, sorted — `#hashDir`), and for a database entry only, `schemaVersion` (`PRAGMA user_version` read
before the `VACUUM INTO`). There is no separate top-level "manifest" of service versions beyond
what's recorded per entry — every entry carries its own `packageVersion`. **The manifest never
carries key bytes, only a filename and a checksum** — same as every other entry kind; a private key's
actual bytes exist in exactly one place in a snapshot: its own file, under that service's subfolder.

## Scheduling and retention

`stack backup --keep <n>` deletes, after writing the new snapshot, the oldest directories under
`<root>/backups` until `n` remain. Only directories the command named itself qualify (an ISO
timestamp such as `2026-12-13T03-00-00-000Z` holding a `manifest.json`); a snapshot written with
`--dir` is never pruned and passing `--dir` disables pruning for that run. One cron line is the whole
schedule (see the README); `backup` is safe against a live stack, so no service is stopped for it.

## What's excluded, and why

- **`.env` files** — never touched by `Snapshot.create`; not in `EXTRA_PATHS`, not derived from any
  path inside one. Deliberate: these are secrets, out of scope for a data snapshot. See "Secret and
  key backup semantics" below for what this means operationally.
- **`node_modules`, PM2 logs** — not data, regenerable/rotated independently.
- **media's `tmp/` and `trash/`** — excluded because `EXTRA_PATHS.media` only lists `objects` and
  `variants`. Per `atc-media/src/storage/local-storage.js:27,51-53,62`: `tmp/`
  holds in-flight uploads and scratch content, wiped on every `prepare()` (service start) and left
  alone by `check()` (the readiness probe); `trash/` holds objects/variants a purge has quarantined,
  pending permanent deletion — as of post-production Phase 4, media's own maintenance
  (`LocalStorage#reconcileTrash`) actively cleans up an aged `trash/` entry itself rather than
  leaving it as a permanent leak, so this is no longer state that only ever grows — neither `tmp/`
  nor `trash/` is durable state worth snapshotting either way.
- **console's `SECRETS_KEY`/`SECRETS_PREVIOUS_KEY`** — env-var only, no file; excluded because
  everything under `.env` is excluded.
- **an out-of-tree `ANCHOR_PRIVATE_KEY_PATH`/`ANCHOR_PREVIOUS_PUBLIC_KEY_PATH`** — if either resolves
  outside the audit service folder (e.g. an operator-mounted HSM path), `EXTRA_PATHS.audit`
  deliberately does not follow it into the snapshot (`pathInside` check) and logs
  a warning instead — an arbitrary, operator-configured host path is not something a backup tool
  should recursively pull from without being told to. `stack backup` itself still succeeds in this
  case (the database is still backed up); that one key file is simply not part of the snapshot and
  must be backed up through whatever process manages that out-of-tree location. See "Anchor key
  backup semantics" below.
- **Symlinks, anywhere** — `Snapshot.create` throws rather than back up a symlink
  (`snapshot.js`, `#copyDir`'s symlink check at `snapshot.js`), and `restore()` refuses a
  snapshot entry that turns out to be a symlink (`#assertNoSymlinks`).

## Restore flow

`stack restore <snapshot-dir> [--service <id>]` (default: every service the manifest covers).
`Stack#restore` (`stack.js`) wraps `Snapshot#restore` with PM2
stop/start and a readiness wait; the validation and apply/rollback logic below is entirely inside
`Snapshot#restore`.

`restore` changes data, not code: a snapshot of an older release is migrated again when its service
starts. To go back to that release use `stack rollback <snapshot-dir>` ([UPGRADE.md](UPGRADE.md), "Rollback
decision"). A snapshot records the commit of every repository (`code` in the manifest) for it.

A snapshot holds two signing keys: `keys/` of atc-auth and the anchor key of atc-audit. When those on
disk were replaced since, restore refuses before it stops anything, because it would bring a possibly
leaked key back into use. `--keep-credentials` restores the data and keeps the keys in use (users with an
access token of the old key sign in again or refresh); the anchor key still goes back unless
the file at `ANCHOR_PREVIOUS_PUBLIC_KEY_PATH` holds the public half of the older one (it may hold several), since the anchors in the restored
database could not be verified. `--old-credentials` brings both back. A missing key is restored without asking.

`routes.json` and `services.json` say which routes are open and where keys are sent. When they changed since the
snapshot they stay as they are, and restore says so; only `--old-credentials` brings the snapshot's back. A missing
file is restored.

`.env` files are not in a snapshot, so no API key comes back; passwords, sessions and clients in the restored
databases are as they were at the snapshot.

### Access in a snapshot

Everything a snapshot restores that decides who may do what, and what happens to it:

| Entry | Holds | `restore` and `rollback` |
|---|---|---|
| atc-auth `keys/` | the key access tokens are signed with | `restore` asks when it was replaced; `rollback` keeps the current one |
| atc-audit anchor keys | the key anchors are signed with | ask; the older one goes back when the current one cannot verify the older anchors |
| atc-gateway `routes.json` | open routes, their limits, which keys they inject | stays as it is now |
| atc-console `services.json` | the addresses the console sends its keys to | stays as it is now |
| database of atc-auth | users, roles, disabled accounts, password hashes, sessions, second factors, passkeys | goes back |
| database of atc-console | administrators, their roles and second factors, sessions | goes back |
| database of atc-webhook-out | receivers, their signing secrets and credentials | goes back |
| database of atc-queue | push receivers and their secrets | goes back |
| database of atc-status | subscribers, heartbeat tokens, alert routing | goes back |
| database of atc-media | upload tickets, which files are public | goes back |
| database of atc-shortlink | link passwords, disabled links | goes back |
| database of atc-notify | blocked and unsubscribed addresses | goes back |

The first four are files of their own and follow the rules above; with `--old-credentials` all of them go back. A
database is restored as a whole. After a restore or rollback, do again what was done since the snapshot: disable
accounts, remove administrators, end sessions, replace leaked secrets, block addresses. atc-audit lists these
actions, but its database is restored too: read them in `data/*.before-restore-<runId>` or before you start.

Before the snapshot is opened, every affected app PM2 runs is stopped (the combined app, or for
notify, scheduler and webhook-out the `-api`/`-worker` pair, whichever is running; restore refuses
when `pm2 jlist` cannot tell) and the stack then
connects to each service's port for up to `Stack.PORT_CLOSE_WAIT_MS` (5 s). A port that stays open
means a process the stack did not stop still holds the database (another PM2 home, a foreground
`npm run dev`, a foreign process): restore refuses with "restore refused, nothing was changed",
starts the apps it stopped again, and asks you to stop that process first. A stopped PM2 app is
never taken as proof that the files are free.

**Nothing live is touched until everything is validated:**

1. **Manifest validation** — `manifest.json` must parse as JSON and have `manifestVersion` 1 or 2
   and an `entries` array, or restore refuses with "not a recognised snapshot manifest" before
   reading anything else (`Snapshot.#loadManifest`).
2. **Per-entry checksum validation** — every requested entry's file/directory must exist in the
   snapshot and its hash must match the manifest's recorded `sha256` exactly (directories via the
   same deterministic `#hashDir`); a missing file is "incomplete backup", a hash mismatch is
   "corrupt backup". Where an entry is restored to: a database, and every entry with a `setting`,
   goes to what that variable in the service's current `.env` points at (so a database moved since the
   backup, inside or outside the folder, is restored where the service reads it now); a fixed entry
   (`keys`) goes back to its path inside the service folder. The manifest never names a host path. A
   target that overlaps the snapshot, is shared by two entries or is of the wrong kind is refused.
   Path-traversal guard: every source and target path is
   resolved and asserted to stay inside the snapshot directory / the target service folder
   respectively (`#assertInside`), and every file is checked for symlinks
   (`#assertNoSymlinks`). This applies identically to a private key entry (`kind: 'file'`) as to any
   other — a tampered key file is caught here, before restore, the same as a tampered database.
3. **Staged DB validation** — for every database entry, the snapshot's copy is copied to a temp
   file and opened through *that target service's own, currently-checked-out* `Database` subclass
   (`import(...'/src/db.js')`, `#validateStagedDb`). This is the real
   forward-schema guard: `Database`'s constructor (`atc-service-core/src/db.js:88-91`) throws
   `ConfigError` — `` `database is newer than this build supports (schema v${current}, build
   supports up to v${migrations.length}); refusing to open ${this.path}` `` — the moment it sees a
   `user_version` higher than the running code's `MIGRATIONS.length`, so a snapshot from a newer
   deploy is rejected here, before any live file is touched. On success, `#validateStagedDb` also
   runs `PRAGMA integrity_check` on the staged copy and requires the literal result `'ok'`
   — this is real SQLite integrity checking, not a name-only check. A staged
   database that is merely *older* than the running code migrates forward cleanly inside this same
   validation step, exactly as a normal upgrade's first start would.

**Then, applying is two phases, both scoped to one shared `runId` (a timestamp)** — from the
`Snapshot` class docstring and the `#abortPrepare`/`#rollbackApplied` methods:

1. **Prepare** — every live target that currently exists is moved aside (never deleted, `renameSync`)
   to `<path>.before-restore-<runId>`, one item at a time (`#moveAside`). A target that doesn't exist
   yet has no aside copy (`aside: null`) — its correct "reverted" state is simply absent. For a
   database entry specifically, a live `-wal`/`-shm` sidecar next to the main file — if either
   exists — is moved aside together with it, as the same atomic unit (see "WAL/SHM sidecar handling"
   below); they are never part of the snapshot's own content, only of what a restore's *prepare* step
   clears at the live target.
2. **Apply** — the validated snapshot content is written into each now-cleared target in turn
   (`#applyContent`), byte-for-byte plus its original POSIX permission bits
   (`#copyFile` — see "Permissions" under "Anchor key backup semantics" below).

This is per-`runId` **across every requested item together, not per service** — when audit's database
and its anchor key are both part of one `restore()` call (the default: restoring "atc-audit" restores
everything the manifest recorded for it), they share the same prepare/apply pass. A failure applying
the key after the database has already been applied rolls **both** back together, not just the one
that failed — see "Restore atomicity for audit's DB + key" below; this isn't special-cased code, it's
what `restore()` already did for every other multi-entry service (media's db + objects + variants).

**Outcomes — the real three strings the code produces** (`RestoreResult.outcome`, matching the plan's naming exactly):

- **`restored`** — every requested item now holds the snapshot's content. `Stack#restore` then
  starts exactly the apps it had stopped and waits up to `Stack.READY_TIMEOUT_MS` (60 s) for `/ready`.
  An app that does not start or a service that is not ready is an error (exit 1) although the data
  is restored. Services PM2 was not running are named, not started.
- **`rolled_back`** — prepare or apply failed on one item, but every item touched so far (including
  the failed one) was successfully reverted to its pre-restore state from its own aside copy
  (`#abortPrepare` for a prepare-phase failure, `#rollbackApplied` for an apply-phase failure —
  `snapshot.js`). `Stack#restore` still restarts every affected service (safe: it's exactly
  what was running before the call) and then throws, so the CLI still reports a non-zero exit for a
  failed restore even though nothing was lost.
- **`rollback_incomplete`** — the restore failed **and** reverting at least one item also failed
  (its aside copy went missing, a second I/O error mid-rollback, …). This is never folded into an
  ordinary failure; it is its own distinct outcome specifically because "the rollback also failed"
  needs a human to look, not a retry. **`Stack#restore` starts nothing** in this case
  — a stopped service is treated as safer than one started against a file
  whose state is unknown. The result's `rolledBack` array lists items confirmed back at their
  original state; `rollbackFailed` lists `{ service, path, error }` for every item whose state is
  now unknown, each pointing at its `.before-restore-<runId>` copy to inspect by hand.

### WAL/SHM sidecar handling

**Restore assumes the affected services are stopped** (`Stack#restore` stops them under PM2 before
calling into `Snapshot#restore`) — but a service that was not shut down cleanly before that point
(a crash, `kill -9`, or a forced exit past its own documented shutdown-timeout ceiling — all real,
ordinary cases, not exotic ones) can leave a live, un-checkpointed `-wal`/`-shm` sidecar next to its
database file. SQLite replays a stale WAL into whatever main file it finds the next time anything
opens it. A restore that replaced only the main file and left that stale WAL sitting at the live
path would have its post-backup writes silently reappear the moment the service starts again —
found and closed post-production, R1.

The database snapshot itself is unaffected by any of this: `#backupDb`'s `VACUUM INTO` already reads
the live database through SQLite's own connection and writes a single, flattened, consistent file —
a WAL/SHM sidecar is never part of the manifest and never was. The fix is entirely on the *restore*
side: for a database entry, `-wal`/`-shm` — when either exists — are moved aside together with the
main file in prepare, and restored together with it on rollback, as one atomic unit. A successful
restore therefore leaves no stale sidecar at the canonical path for a later SQLite open to replay;
a rolled-back restore brings back the exact pre-restore-attempt logical state, WAL-resident writes
included, not just whatever happened to be in the main file. Neither sidecar is required to exist —
both, one, or neither is a normal, safe case.

### Crash / power-loss during restore itself

This is a best-effort, in-process saga, not a filesystem transaction spanning every service's files
(`Snapshot` class docstring). It protects against *ordinary* failures during
apply — a permissions problem, a full disk, a missing aside copy — every one of those is caught and
produces `rolled_back` or `rollback_incomplete` as above. **It does not protect against the `stack
restore` process itself being killed, or the host losing power, partway through prepare or apply.**
There is no journal and no automatic resume: `atc-stack/test/snapshot.test.js` covers the ordinary
failure paths (a real permission failure preparing one target rolls back everything untouched; with
at least two targets already applied, a real I/O failure on the third rolls all three back; a
second, distinct failure during rollback itself reports `rollback_incomplete` rather than pretending
the rollback succeeded) — none of those tests, and nothing in the implementation, cover the
process/machine dying mid-run. If that happens:

- Some targets may already be on the new snapshot's content, others still on the old, and
  `.before-restore-<runId>` aside copies sit next to whichever targets prepare had already touched
  when the process died.
- The affected services were already stopped by `Stack#restore` before `Snapshot#restore` ran, and
  nothing restarts them automatically — they stay stopped until an operator acts.
- **Operator recovery procedure (manual, by hand — there is no command for this):**
  1. `ls` each affected service's data directory for `*.before-restore-<runId>` (the `runId` is the
     restore's own timestamp, printed at the start of that restore attempt/in its logs) to see
     exactly which targets that run had already touched.
  2. For each such target, compare the current live file/directory against its
     `.before-restore-<runId>` sibling and decide, per item, which one is the state you want live —
     there is no way to tell automatically which side "won."
  3. Once every affected target's live content is in the state you've decided on, re-run `stack
     restore <same-snapshot-dir>` if you still want the snapshot applied (it re-validates from the
     snapshot from scratch every time — the earlier partial run doesn't leave any state that biases
     or blocks the retry) or start the service as-is if you've decided to keep what's currently
     there.
  4. Only start the affected services (`pm2 start <id>`) once you're confident which content is
     actually live for every item that run touched.

This is a deliberate scope decision documented in the code itself, not an oversight: a
restore-journal that detects and resumes an interrupted run is real complexity for a failure mode
(the operator's own restore process or machine dying mid-restore, while every affected service is
already stopped) that ordinary in-process error handling does not need to solve.

### Retention of `.before-restore-<runId>` copies

Never deleted automatically by any outcome — success, `rolled_back`, or `rollback_incomplete`
(`snapshot.js`). Every aside copy from one `restore` call shares the same `runId`, so
`ls`-ing a service's data directory for `*.before-restore-<same-timestamp>` shows everything one run
touched. Clean them up by hand once you no longer need them.

## ⚠ Stack backup now contains cryptographic private material

**A `stack backup` snapshot can contain real signing-key private material — `atc-auth`'s JWT private key
always, and `atc-audit`'s anchor private key whenever anchoring is configured.** Anyone with read access
to a snapshot directory has read access to those services' signing identities: they could mint valid
access tokens (auth) or sign anchors indistinguishable from the real service's own (audit), not merely
read data.

**Treat every `stack backup` snapshot as production secret material, not a plain data export:**
- Store it with the same access control as `.env`/production credentials — restricted filesystem
  permissions, restricted operator access.
- **`stack backup`/`stack restore` do not encrypt anything.** There is no at-rest encryption, no
  passphrase, no archive step at all (see "What a snapshot contains" above) — a snapshot directory's
  files are exactly as readable as any other file the backup process wrote. If you need encryption at
  rest, apply it yourself (encrypted filesystem, encrypting the directory into an archive after
  `stack backup` runs, an encrypted backup target) — nothing here does it for you, and nothing here
  should be read as implying otherwise.
- Never attach a snapshot, or any part of one, to a log, a ticket, a chat message, or any other
  channel that isn't itself under the same access control as a production secret.
- `.env` files are **still** excluded from every snapshot (unchanged) — `SECRETS_KEY`/
  `SECRETS_PREVIOUS_KEY` (console, webhook-out), `JWT_PREVIOUS_PUBLIC_KEY_PATH`/`NOTIFY_API_KEY`/every
  other env-only secret, and console/media's own signing secrets are **not** in a snapshot regardless
  of this section. Only the two file-based signing keys named above are.

## Secret and key backup semantics — operational requirement

**`.env` files are excluded from every `stack backup` snapshot, by design.** A DB/data snapshot
restored without separately keeping the matching `.env` in sync can silently break verification paths
that a restored database alone cannot detect at restore time:

- **`atc-auth`** — the JWT signing key pair (`keys/`) **is** included in `stack backup` (`EXTRA_PATHS.auth`), so a `stack backup`/`stack restore` round-trip keeps the database and `keys/`
  together automatically. The risk is only if you restore the database by some other path (the
  automatic `.pre-v<N>-<ts>` copy alone, say) without also restoring `keys/` from the same point in
  time: `atc-auth/README.md` ("Backup / restore") states that restoring the database with a different
  signing key than the one used when it was backed up invalidates every outstanding access token.
  `JWT_PREVIOUS_PUBLIC_KEY_PATH` (env-only, in `.env`) matters here too during a key-rotation window.
- **`atc-console`** — TOTP secrets are sealed at rest under `SECRETS_KEY` (`atc-console/README.md`, "TOTP
  secret storage"). `SECRETS_KEY`/`SECRETS_PREVIOUS_KEY` live only in `.env`, which `stack backup`
  never touches. Restoring console's database without the `SECRETS_KEY` that was live when that
  snapshot was taken means every sealed TOTP row fails to decrypt — the service actually refuses to
  start in that state (`ConfigError`, per `atc-console/README.md`, "TOTP secret storage"), rather than
  silently losing 2FA, but only because that specific failure mode was designed to be loud.
- **`atc-media`** — signed URL verification uses `SIGNING_SECRET`/`SIGNING_SECRET_PREVIOUS`, both
  `.env`-only. Restoring media's database (URLs, metadata) without the matching signing secret
  breaks verification of any URL signed before the restore point.
- **`atc-audit`** — chain anchor verification uses the Ed25519 key pair — **now included** in `stack
  backup` when `ANCHOR_PRIVATE_KEY_PATH` is configured (`EXTRA_PATHS.audit` — see
  "Anchor key backup semantics" below for the full behavior, including what happens when it isn't
  configured, or is configured but missing, or points outside the audit service folder).
- **`atc-webhook-out`** — per-subscription signing secrets are sealed under `SECRETS_KEY` (AES-256-GCM,
  `.env`-only, same exclusion). `atc-webhook-out/README.md` ("Backup / restore") states plainly:
  restoring means putting the database back with the *same* `SECRETS_KEY` that sealed it, or every
  subscriber secret becomes permanently unrecoverable.

**The operational requirement for everything above `.env`-only: keep each service's `.env` in sync
with whatever `stack backup` snapshot you intend to restore alongside, backed up through your own
secret-management process, and never restore a database snapshot against an `.env` state that doesn't
match the point in time the snapshot was taken from.** `stack backup`/`stack restore` deliberately do
not manage `.env`-only secrets — that is out of scope by design, not an omission to fix later.

Never write actual secret values into a backup, this document, or any other doc — only which env vars
and files are involved, as above.

## Anchor key backup semantics

`EXTRA_PATHS.audit` resolves `ANCHOR_PRIVATE_KEY_PATH` and (if set)
`ANCHOR_PREVIOUS_PUBLIC_KEY_PATH` from audit's own `.env`, the same way `atc-media`/`atc-gateway`/`atc-console`
resolve their configurable paths — not a hardcoded `keys/` guess. Three states:

- **Anchoring not configured** (`ANCHOR_PRIVATE_KEY_PATH` empty, the default) — nothing to back up;
  no entry, no error. Matches the running service's own behavior: no key configured means the anchor
  feature is simply off.
- **Configured and the file exists** — included, exactly like any other `EXTRA_PATHS` entry: file
  copy, checksummed in the manifest, permission bits preserved (see below).
- **Configured but the file is missing** — `stack backup` **refuses** (throws, whole backup fails),
  rather than silently completing a snapshot that looks whole but can never restore a working anchor
  identity. This matches the real service's own contract exactly: `AnchorSigner.fromFiles`
  (`atc-audit/src/crypto/anchor-signer.js:98-103`) does the identical `readFileSync` that would throw, and
  `Application`'s constructor doesn't catch it — a real audit deployment in this exact state already
  refuses to start. A backup tool silently producing a "complete" snapshot for a service that can't
  currently start is a worse failure mode than a loud backup error.

**What's actually needed for continuity, and why both files matter:** anchor *signing* only needs the
current private key (the running service derives its own current public key from it — there is no
separate public-key file the service reads back for itself; `anchor-keygen`'s public-key output is for
operator export/publishing only). But *verifying* an anchor signed under a since-rotated-out key needs
that old key's **public** half — in the file at `ANCHOR_PREVIOUS_PUBLIC_KEY_PATH`, one PEM block per rotated-out key — since the database itself never
stores key material, only a `key_id`/`signature` pair per anchor (`atc-audit/src/db.js`'s `anchors` table).
Backing up only the current private key and skipping a configured previous-public-key file would
silently break verification of every anchor signed before the last rotation — this is why
`EXTRA_PATHS.audit` resolves and validates both independently, not just the private key.

**Out-of-tree paths:** if either configured path resolves outside the audit service folder,
`EXTRA_PATHS.audit` does not follow it into the snapshot (see "What's excluded" above) — an
operator-chosen path outside the service's own data/config boundary (an HSM mount, a path managed by
a separate secrets pipeline) is deliberately not something `stack backup` reaches into unasked. This
is a warning (`this.log`), not a fatal backup error — a security choice, not a completeness one; the
warning is exactly where a `--dir`/log-watching operator would see it.

**Restore atomicity for audit's DB + key:** restoring "atc-audit" restores its database and its anchor
key entries in the **same** `restore()` call, sharing one prepare/apply pass — this is the same
mechanism (`atc-stack/test/snapshot.test.js`) proves for every other multi-entry service; nothing
audit-specific was added. A failure applying the key after the database has already been applied
rolls **both** back to their pre-restore state together, never leaving the database on the new
snapshot with the old key (or the reverse). Regression-tested: `atc-stack/test/snapshot.test.js`
("restore failure rolls the audit database and its anchor key back together, as one consistency
unit").

**Permissions:** `#copyFile` now preserves the source file's POSIX permission
bits on every copy (backup AND restore), instead of `writeFileSync`'s process-umask default — a
private key written by `AnchorKeyGenerator`/`KeyGenerator` at `0600` stays `0600` through a
backup/restore round-trip rather than coming back world/group-readable. This applies to `atc-auth`'s
`keys/` the same way it now applies to audit's — a pre-existing gap in the shared copy primitive that
this phase closed for both, not an audit-specific fix. **Best-effort on non-POSIX filesystems**:
`chmodSync` has limited effect on Windows (it can only toggle the read-only attribute, not set
arbitrary POSIX bits) — this is a real, narrow platform limitation, not a claim that Windows restores
are exactly as protected as POSIX ones.

**Cryptographic continuity, proven end-to-end**: `atc-stack/test/integration/audit-anchor-continuity.test.js`
(`STACK_INTEGRATION=1`) spawns a real audit process, signs a real anchor with a real Ed25519 key (K1)
over a real event, takes a real `stack backup`, mutates the live database and rotates the live key to
a second real key (K2) which signs its own new anchor, runs a real `stack restore`, and proves — all
through the real spawned process's real HTTP API, never an in-process shortcut — that the pre-backup
K1 anchor still verifies, the post-backup mutation is gone, and a new anchor created after the restore
is signed under K1 again, not K2.
