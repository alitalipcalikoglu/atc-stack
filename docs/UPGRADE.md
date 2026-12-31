# Upgrading a running stack

`stack upgrade` runs the sequence below in one command: preflight (every repository present, on
`main` or detached at a release, clean, official `origin`, an ancestor of the target), `backup`, move
of the stack checkout and re-execution from the new code, move plus `npm ci` of every other
repository to the commits the new supported manifest records (`--ref main`: to the `main` heads),
`setup`, `up` with a readiness check, and `status --matrix`. When it stops on the way, run it again
to continue, or `stack rollback <snapshot dir>` to go back.
`stack upgrade --dry-run` prints the plan and changes nothing; `stack doctor` checks the host before
and after. The sections below explain each step, what it relies on in the services, and how to do
the same by hand (`git`/`npm ci` per service and the `backup`/`restore`/`status`/`up`/`down`
commands) when a rollout needs to deviate, for example to upgrade one service at a time. See
[BACKUP.md](BACKUP.md) for what a snapshot actually contains and the full restore outcome/rollback
mechanics; this document only covers the upgrade sequence itself.

## Upgrading to 1.52

Fixes the console findings of the 2026-12-31 review. 838 operations, 193 tools, as in 1.51. The console's database is migrated forward on start (version 8, table `service_settings`). A migrated database does not open in the older console; go back with `stack rollback`. No new environment variables and no `setup` step.

**atc-console**
- **Breaking:** the console never writes `services.json`. Its `polling` gives the initial auto-refresh value of a service; once an admin changes it in the console, the stored value wins and later edits of `polling` in the file have no effect for that service.
- The console's pages refuse records with the id `.` or `..` (`UNADDRESSABLE_ID`): HTTP clients resolve them away, so deleting one deleted its parent. A script that calls the console or a service directly must check this itself.
- Request bodies: routes that carry documents, places, texts, messages, templates or evidence accept what the service behind them accepts, up to 8 MiB. A reverse proxy in front of the console needs a limit at least as large.
- A relayed download has no total time limit; it ends when the service sends nothing for the service timeout.
- Large search and geo uploads go in several requests. Batches stored before a failure stay stored; uploading the file again is safe.
- Audit entries of all service actions carry `meta.service`.

## Upgrading to 1.51

Fixes the findings of the 2026-12-31 review in storage, search, output, notification, backup, status and the stack tool. 838 operations, 193 tools, as in 1.50. Databases migrated forward on start: atc-media 9, atc-notify 10, atc-export 10, atc-status 6. A migrated database does not open in the older service; go back with `stack rollback` ("Rollback decision").

**Run `setup` once** (`stack upgrade` does): it issues a new read key `atc-export-reader` on atc-media and gives it to atc-export as `SOURCE_MEDIA_API_KEY`, sets `ADMIN_KEYS=atc-console` and `READ_ALL_KEYS=atc-notify,atc-export-reader` there, and writes `BACKUP_TREE_EXCLUDE` for atc-backup. On a split deployment make these changes by hand, or atc-media does not start (below).

**atc-export**
- **Breaking:** `GET /v1/exports/:id/download` and `POST /v1/exports/:id/retry` of an export from a personal-data source answer `403 FORBIDDEN` to a key below `admin`. Creating one already needed it. Media files are such a source now, because their names can hold personal data and the export lists every key's files.
- New metric `export_file_deletions_pending`: files of deleted jobs that atc-media has not removed yet; they are retried.

**atc-media**
- **Breaking:** `ADMIN_KEYS` no longer turns a `read` key into an admin; atc-media refuses to start when it lists one. The new `READ_ALL_KEYS` lets a `read` key read every key's files without changing any. Before, the key of atc-notify, issued as `read`, could change and delete every file.
- Uploads that run at the same time share the quota and the free disk from their first byte, so a burst that used to slip through now gets `QUOTA_EXCEEDED` or `STORAGE_FULL`.
- Animated WebP keeps its frames, and all of them count toward `MAX_IMAGE_PIXELS`.
- Cached variants have a versioned name and `ETag`: they are made again on first use after the upgrade.

**atc-search, atc-content**
- **Breaking:** a key limited to some indexes or namespaces gets `403` on `GET /metrics`. Give the scraper a key without a limit.
- Search suggestions need every word to match, in any order.
- atc-search (documents) and atc-geo (places) refuse the ids `.` and `..`: HTTP clients resolve them away, so a `DELETE` of such a document reached the index itself.

**atc-ratelimit**
- Subjects of up to 200 characters in any script work in paths; above 100 encoded characters they were refused.

**atc-notify**
- `optOut` in a suppression says the recipient asked not to be mailed. When a bounce lies on top of an opt-out, the first `DELETE` removes the bounce and the opt-out shows again; a second one removes it.
- Each recipient of a bounce report counts, so one report may suppress several addresses.

**atc-backup**
- The answer of a restore has `damagedCopy`: where the unreadable live database was put, when there was one. `safetyBackupId` is `null` then.
- New `BACKUP_TREE_EXCLUDE` (`id=name|name`, comma-separated): folders and files left out of a tree.

**atc-status**
- Changed times of a maintenance window that is already running apply to that occurrence only. Times changed before it starts still move the series.
- An operational alert is keyed by the event's `subject` when it has one. atc-payments sends it for disputes and orphaned intents, and `evidenceDueBy` at the top of `ops.payments.dispute_due`.

**atc-geo, atc-shortlink, atc-render**
- Normalized phone numbers of countries with a trunk prefix other than 0, or none, can differ from what 1.50 returned.
- Password posts count only for links that have a password, and every post to a short code counts toward `REDIRECT_RATE_LIMIT_MAX` of its address (`429`).
- A PNG whose data unpacks to more than its header needs fails the render with the image error.

**MCP and monitoring**
- A tool result has a second text block with the data as JSON.
- New alert rules `AtcEventsLost`, `AtcEventOutboxDead` and `AtcRenderAnnouncementsLost`; `AtcEventPublishBacklog` fires at 250 (it could not fire at 500). Copy [prometheus/alerts.yml](prometheus/alerts.yml) again.

## Upgrading to 1.50

Fixes the high-severity findings of the 2026-12-31 review and everything found in the gateway, delivery and identity services. 838 operations, 193 tools; the new operations are `POST /v1/chain/acknowledgements` of atc-audit and its console counterpart. Databases migrated forward on start: atc-payments 7, atc-notify 9, atc-media 8, atc-audit 6, atc-auth 7 and 8, atc-console. A migrated database does not open in the older service; go back with `stack rollback` ("Rollback decision").

**atc-scheduler: a target key goes to its own service only**
- Every `TARGET_KEYS` entry now ends with where it may be sent: `name:secret@https://host[:port]`, more origins joined with `+`. **The service does not start with an entry without one.** `setup` rewrites the entries it issued and keeps your own when they have an origin; an entry of yours without one is dropped and named in the output, so **add the origin before the upgrade**.
- Scheme, host and port are compared exactly. **A job that uses a key with another address of the same service (`localhost` instead of `127.0.0.1`) fails** with `target key "…" may not be sent to …`; change the job's target or the entry. Saving such a job answers `400 TARGET_KEY_MISMATCH`.
- In a cron expression, a day field that starts with `*` and has a step (`*/2`) has to match together with the other day field, as in Vixie cron. Before, either one was enough: `0 12 */2 * mon` ran on every odd day and every Monday, now on odd days that are Mondays.
- `jitterSec` delays a firing by at most half the way to the next occurrence, so no occurrence is lost.

**atc-gateway**
- Per-client limits count an IPv6 client by its /64. Overrides in atc-ratelimit for single IPv6 addresses must be set for `ip:<prefix>::/64`.
- New `CLIENT_IDLE_TIMEOUT_MS` (120000): how long a client may take nothing of an answer. `BODY_IDLE_TIMEOUT_MS` now measures the upstream only.
- An upstream that breaks off in the middle of a body counts as a failure for the circuit breaker and is logged as `502`.

**atc-webhook-out**
- An `Idempotency-Key` used again with another type or other data is refused with `409 IDEMPOTENCY_MISMATCH`; before, the second event was dropped without a word. The services of the stack use a random key per event, so a restored database no longer repeats keys.

**atc-queue**
- Queues whose dead-letter queues form a ring are refused. **A ring stored earlier is not taken apart**: change one `deadLetterQueue` by hand.
- An expired message is kept as dead in its own queue when the dead-letter queue is full; before, it was deleted.

**atc-payments**
- `payment_intent.*` events older than the state already applied are `ignored`. Before, a late `processing` could take a failed payment out of `pending`.
- `payment.failed` is sent once per failed attempt, also when two fail with the same message.

**atc-audit**
- A NUL or half a surrogate pair in a text field is refused with `400 INVALID_EVENT`. The services of the stack replace them before sending.
- Such text in events of older versions made `GET /v1/chain/verify` report a broken chain. Where the event's own hash proves the original text, the event now stands and is listed under `exceptions`. What nothing can prove, an administrator can accept with `POST /v1/chain/acknowledgements`; this needs `ANCHOR_PRIVATE_KEY_PATH`.
- `previous` in `/.well-known/audit-anchor-key` is an array. The file at `ANCHOR_PREVIOUS_PUBLIC_KEY_PATH` may hold several PEM blocks, one per rotated-out key.

**atc-auth**
- Refresh tokens are up to 128 characters long (they were 43). **Check columns and cookies that hold them.** Sessions stay open through the upgrade.
- Any earlier refresh token of a session is recognised as a replay and ends the session; before, only the one just replaced. Two parallel refreshes with one token are a replay too.
- Wrong MFA codes count toward the account-wide lock. Counting starts over once a lock has run out.
- A corrected address of an e-mail change is mailed at once and its link replaces the earlier one; more than five within the cooldown wait.
- The personal-data export has sections for every table that names the person, and `sessions` includes ended ones.

**atc-flags**
- An environment added to the configuration gets a disabled state for every flag at start (`env.create` in the history). Evaluation there answers `disabled` instead of `missing`.

**Console**
- The audit log no longer stores push secrets, target headers or target bodies; the migration masks them in the rows already stored. **They were readable by every viewer, are still in older backups of `console.db`, and were sent to atc-audit**, which masks fields named `secret` by default: rotate the push secrets of queues that were created or changed in the console.
- Numbers can be typed and emptied in every form; cancelling a message of atc-notify works.
- The chain verification panel lists proven and acknowledged events and lets an admin acknowledge the broken one.

## Upgrading to 1.49

Shared infrastructure moved into atc-service-core. The rest of the findings of the 2026-12-30 review are fixed. 836 operations, 193 tools, as in 1.48. No new environment variables; event types, existing metric names and idempotency keys stay the same. Three databases are migrated forward on start: atc-content migration 8 (about 0.3 s per 200,000 values), atc-media 7 (under 1 s per 200,000 files) and atc-flags 7 (about 0.4 s per 500,000 history rows). A migrated database does not open in the older service; go back with `stack rollback` ("Rollback decision").

**atc-auth and atc-status refuse an `http` `WEBHOOK_OUT_URL`**
- Both now follow the rule of the other services: **`https` only, otherwise the service does not start** (`configuration error: ...`). `ALLOW_INSECURE_URLS=true` allows `http`; `setup` writes it on a local install, so nothing changes there. On a split deployment check the two `.env` files before the upgrade.

**Error texts**
- A call that used up its time reads `<target> timed out after <n>ms` everywhere, with ` resolving the address` when the DNS lookup took it. Anything that matches the older texts in delivery logs needs the new one.
- The console answers `502 UPSTREAM_UNREACHABLE` when a service breaks off in the middle of an answer (it was a `500`), and `502 UPSTREAM_TOO_LARGE` above 64 MiB.

**atc-payments**
- With `WEBHOOK_OUT_URL` unset, events left in the outbox from before are deleted after `EVENT_RETENTION_DAYS`, as atc-media and atc-notify already do.

**atc-search: content sync**
- A text over `MAX_DOC_BYTES` is left out and the rest is synced; before, one such text failed the whole sync. The answer then has `oversizedCount` and `oversized` (the first 100 ids). **Alert on `search_content_sync_oversized_total`**: a failed sync no longer signals it.
- A content namespace that was deleted and created again is picked up with its next release.

**atc-shortlink**
- Safe Browsing looks up a batch in parts of 500 URLs, so a full batch uses several requests of your quota and `shortlink_safe_browsing_failures_total` can rise by more than one per batch. Before, a batch above 500 URLs was not checked.
- The click export and the recent clicks of a link are ordered by time, then id (the export was in insertion order).
- New metric `shortlink_click_rows_dropped_total`: click rows given up because the database stayed unwritable while 20,000 of them waited.

**atc-geo**
- Turkish numbers in 850 (`voip`), 811 and 812 (`uan`), 888 and 898 (`premium`) are valid. A form that branches on `type` may see these for Turkey for the first time.
- `lang` with a language the runtime has no data for gets `DEFAULT_LANG`; before, it got the language of the server process.
- A failed MMDB refresh is tried again after 5 minutes, doubling up to `MMDB_REFRESH_HOURS`. If the source counts downloads, expect more requests during an outage.

**atc-media**
- `q` ignores accents as well as case, and `ı`, `I`, `İ` and `i` are one letter: `sirket` finds `ŞİRKET.pdf`. A search can return more files than before.

**atc-flags**
- `GET /v1/changes?key=` returns the changes of the flag only. **Changes of a segment are under the new `segment=`**; before, `key` mixed both when a flag and a segment had the same key.
- An archived flag is refused as a prerequisite (`400 INVALID_VALUE`), also when an archived flag that lists one is restored; send `archived: false` with a new `prerequisites` list in that case.
- Deleting a segment closes its pending change requests. Rejected and expired segment changes are in the history under `segment:<key>`; the migration moves the old rows whose change request is still stored.

**atc-notify: nodemailer 11**
- `SMTP_FROM` must be one address (`user@host` or `Name <user@host>`), otherwise **atc-notify does not start**. Before, a value with text after the address was sent with an empty sender; nodemailer 11 sends nothing from it. Quotes around the whole value (as `docker run --env-file` hands them through) are removed.
- `SMTP_URL`: `smtp://host:465` now uses TLS from the start (`?secure=false` for plain text on that port). `false`, `no`, `off` and `0` in the URL are now read as false; **before, `?tls.rejectUnauthorized=false` or `?requireTLS=false` did not do what they say**, so check the URL. The URL can set SMTP, TLS, pool, proxy, logging and access options only.
- A recipient address the mail library cannot put in an envelope fails at once; it is not retried. The API accepts no such address.

**Dependencies**
- typescript 7.1, `@fastify/rate-limit` 11.3.1, jose 6.3.1, sharp 0.35.6, pdfkit 0.21.0, SvelteKit 3.7, a patch release of the MCP SDK and refreshed lockfiles. No action needed; `stack upgrade` runs `npm ci`.

**Console API**
- `GET /api/services/{sid}/atc-flags/changes` takes `segment`, as atc-flags does.

## Upgrading to 1.48

New console screens and one atc-backup fix. 836 operations, 193 tools. No database migrations and no new environment variables in this release, and `setup` issues the same keys and roles: run `stack upgrade` as usual.

**Console API: reconcile takes a body**
- `POST /api/services/:sid/atc-backup/reconcile` needs a JSON body. **A caller that sends none gets `400`**; send `{}` with `Content-Type: application/json` for the comparison alone. `{"deleteOrphans":["<file id>"]}` (1 to 100 ids) also deletes the named orphaned files in atc-media, for good. The generated TypeScript client requires the body. atc-backup's own `/v1/reconcile` is unchanged.

**New in the console**

"Admin" operations need the console's `admin` role; "read" ones are open to viewers too. All ids start with `atc-console.`; none of them is an MCP tool.

| Screen | What it does | Operations |
|---|---|---|
| Undelivered events (notify, media, payments) | Lists events that used up their attempts towards atc-webhook-out; an admin queues some or all again | `atc-notify.outbox.listDead`, `.requeueDead` (admin); the same pair under `atc-media.outbox` and `atc-payments.outbox` |
| Ledger (payments) | Money movements with the balance per currency | `atc-payments.ledger.list` (read) |
| Customer page, Anonymize (payments) | Removes the person from the customer and all their payments, here and at Stripe. Irreversible; repeat while payments remain | `atc-payments.customers.anonymize` (admin) |
| Files (media) | Usage and quota of the console's own key; change a file's key or end user; filter by end user (`endUser`, `unassigned` on `atc-media.files.list`) | `atc-media.usage.get` (read), `atc-media.files.assign` (admin) |
| Sync content (search) | Mirrors a content namespace's newest release into its index now | `atc-search.content.sync` (admin) |
| Import backup files (backup) | Registers files in the backup folder that have no record, for example after atc-backup lost its database. Files without a valid signature only when asked for | `atc-backup.backups.import` (admin) |
| Compare with media (backup) | Pick orphaned files in the result and delete them | `atc-backup.copies.reconcile` (admin) |

Also: a message page names the recipients the mail server refused or deferred, the sources table shows each source's media copy state, and the backup history filters by safety copy and authentication (`safety`, `authenticated` on `atc-backup.backups.list`). The console now asks before it changes an admin's service access, blocks a rate-limit subject or suppresses an address.

**atc-backup: its copies in atc-media are recognised again**
- atc-media names a file after its content: a `.db` copy is listed there as `.sqlite`, an `.enc` copy as `.atcbk` (`.tar.gz` stays). Until now reconcile compared the listed name with the local one. For those files it could not adopt a copy that no record named, so it uploaded the backup again, and it refused to delete them as orphans (`not a backup file of this service`).
- After upgrading, run **Compare with media** once: copies left over from before are listed as orphans and can now be deleted. The backup key must not be limited to one source (the key the console gets from `setup` is not).

## Upgrading to 1.47

Availability, from the 2026-12-30 review. Contracts are replaced outright, no compatibility paths. 824 operations, 193 tools. `stack upgrade` takes the snapshot first and runs `setup`. Stored data is migrated forward on start: atc-audit migration 5, atc-queue 4, atc-notify 8, atc-status 5, atc-render 7. A migrated database does not open in the older service; go back with `stack rollback` ("Rollback decision").

**An installation made with `install:all` cannot start this upgrade by itself.** Releases up to 1.46 refuse to upgrade a detached checkout, which is what `install:all` creates. Move atc-stack by hand once, then let the new code do the rest:

```bash
cd atc-stack
npm run backup
git fetch --tags origin
git checkout --detach <tag>   # the release you upgrade to
npm ci
npm run upgrade
```

`upgrade` then takes a snapshot of its own; name that one in a rollback. From 1.47 on it accepts repositories on `main` and detached at a release.

**Every service: `TRUST_PROXY_HOPS` is now `TRUSTED_PROXIES`**
- `TRUSTED_PROXIES` lists the reverse proxies whose `X-Forwarded-*` headers count: addresses and CIDR ranges, comma separated, no host names. The client is the first address from the right that is not listed. The headers of any other peer are ignored, so a service may be reachable through the gateway and directly. A service with `TRUST_PROXY` or `TRUST_PROXY_HOPS` set, even to `0`, does not start.
- `setup`, `up` and `upgrade` remove both and write the gateway's address for every service it routes to: `127.0.0.1,::1` on one host, its fixed address in the compose network. The value has a `# set by atc-stack` line; without that line it is yours and never changes.
- **If something stands in front of the gateway or the console, set their lists before upgrading**: the address of the TLS terminator or load balancer (`127.0.0.1,::1` on the same host), or the ranges a CDN publishes. An old number that cannot be translated stops the command before anything is changed and names the files.
- With loopback listed, every process on that host can name a client address. List proxies only, never a range clients connect from; `doctor` reports container bridges and wide ranges.
- `compose/docker-compose.yml` now has a network with a fixed subnet and a fixed address for atc-gateway: run `npm run compose` again and recreate the containers (`docker compose down`, then `up`).
- Either variable set outside `.env` (a shell or PM2 environment) is not removed by the stack; remove it yourself.

**The stack**
- An installation remembers whether it is local or public and which host it uses (a comment in `atc-console/.env`). `upgrade`, `setup` and `up` without `--host`, `--public` or `--local` keep that. Where the files of an older installation disagree, the command stops and asks for one of the flags once.
- A local installation must listen on loopback only: with a service on another `HOST`, `setup` stops. Add `--public` for a server.
- `stack rollback` is new and replaces the manual sequence: code, configuration and data go back together, and no service starts before the old code has accepted the schema. It starts from the configuration in use now, so keys and limits you changed since stay.
- `restore` starts what ran before, split workers included, and exits 1 when a service does not become ready. Where a signing key was replaced since the snapshot it asks for `--keep-credentials` or `--old-credentials`. `routes.json` and `services.json` stay as they are now, unless `--old-credentials` is given.
- `doctor` also checks file modes, missing variables, an interrupted upgrade or rollback, and `/ready` of every running service.
- Limits in atc-notify that still have the old default move: `MAX_ATTEMPTS` 8 to 16, `LOCK_TTL_MS` 120000 to 30000. Your own values stay. New: `SOFT_BOUNCE_WINDOW_DAYS` (30) and, in atc-audit, `CHAIN_FULL_CHECK_DAYS` (7).

**atc-webhook-out**
- `POST /v1/subscriptions/:id/replay` works a page at a time: at most `limit` events (default 200, at most 1000) per call, `202 { scanned, queued, nextCursor }`. **A caller that sends one request now replays only the first page**; repeat with `cursor` until `nextCursor` is `null`.
- `Retry-After` of a receiver postpones the retry, up to `MAX_BACKOFF_CAP_SEC`.
- `BODY_LIMIT` must be at least `MAX_EVENT_BYTES` + 4096 or the service does not start (the stack writes 131072 and 65536). Check it if you raised `MAX_EVENT_BYTES`.

**atc-status**
- A heartbeat monitor alerts after one missed ping: `failThreshold` defaults to 1. **The migration turns 2 into 1 for every heartbeat**, also where 2 was chosen on purpose, because the two cannot be told apart. Set it to 2 again where you want to wait one more whole interval.
- Operator alerts wait in the database and are retried for up to 72 hours. The idempotency key atc-notify sees is `atc-status:<incident>:<opened|closed>:<digest of the recipients>` (was without the digest); `notifyError` holds the latest failure of one channel (`opened: email: atc-notify responded 503`; was both channels in one text) and is `null` again after a delivery. Change filters that match the old forms.
- A seeded monitor that is no longer in `MONITOR_SEEDS` can be deleted (`deletable: true`).

**atc-notify**
- `lastError`, events and logs hold the SMTP command and codes, never the server's text or an address. New field `rejected`: the recipients the server refused or deferred, with the address only for a `to`.
- A message with several recipients is settled one by one: `failed` can mean that some of them got it. Retry the message instead of sending it again; only those in `rejected` get it.
- `POST /v1/messages/:id/retry` counts against the send quotas (`429 QUOTA_EXCEEDED`).
- The same idempotency key with another `sendAt` is `409 IDEMPOTENCY_MISMATCH`.
- A wrong SMTP login no longer fails mails at once; they are retried for 3 to 6.5 hours with the defaults.

**atc-render and atc-export**
- A render job may go from `running` back to `queued` after a temporary failure, up to six tries in half an hour; `error` then holds the last failure, `attempts` and `retryAt` say what comes next. **Treat only `succeeded`, `failed` and `cancelled` as final**, and do not read `error` as the end of a job. A job that was running each of three times the process died fails with `INTERRUPTED`.
- atc-render lists and deletes its own leftover files in atc-media. Its key stays `readwrite`; it reaches no file of another owner.
- The event id of a finished export is `atc-export:<job>:<status>:<finished at, ms>` (was without the time), also in `X-Export-Delivery`: a job that is retried and ends again is announced again. Receivers that build the id themselves must change.

**atc-gateway and atc-ratelimit**
- An upstream that cannot be connected to in time, TLS handshake included, answers `502 UPSTREAM_UNREACHABLE` (was `504 UPSTREAM_TIMEOUT`). A `retry` policy for it needs the trigger `connect`. `504` means the upstream took the request and did not answer.
- The access log has no upstream paths, see [OBSERVABILITY.md](OBSERVABILITY.md). Log searches by path or address find nothing any more, in every service.
- `retryAfter` of atc-ratelimit is when a retry succeeds, which can be later than `resetAt`. Wait for `retryAfter`.

**Monitoring**
- New metrics and rules: `audit_chain_full_check_age_seconds`, `status_alert_delivery_pending`, `status_alert_delivery_total`, `render_job_events_total`. Load [`prometheus/alerts.yml`](prometheus/alerts.yml) again.

## Upgrading to 1.46

Identity and access from the 2026-12-30 review. Contracts are replaced outright, no compatibility paths. 824 operations, 193 tools. `stack upgrade` takes the snapshot first and runs `setup`.

### Security: two findings in the generated gateway routes

Both concern installs with the generated `atc-gateway/routes.json`, **releases 1.0.0 to 1.45.x**.

- **User management was public.** The route `auth-public` forwarded anonymous `POST` requests for all of `/api/auth/` with the gateway's atc-auth key, not only sign-up and sign-in. Administrative actions on any account under `/v1/users/` were reachable without signing in.
- **Signed-in users shared one set of files.** The route `media-user` injected one atc-media key for everybody, and atc-media separated files by key only. Every signed-in user could act on every file uploaded through the gateway.

**Now, without upgrading** (edit `atc-gateway/routes.json`, then restart the gateway):
- change the `pathPrefix` of `auth-public` to `/api/auth/v1/auth/`. Sign-in, refresh and password reset keep working; **public sign-up stops**;
- remove the `media-user` route. Signed-in uploads and file management through the gateway stop; public downloads under `/files/` keep working.

Apply the same to routes you added yourself that inject `AUTH_API_KEY` or `MEDIA_API_KEY`. Then look for account and file changes you cannot explain (atc-audit holds the events of both services).

**Upgrading** (`setup`, `up` and `upgrade` do this):
- an unmodified `auth-public` route is replaced by `auth-public` (prefix `/api/auth/v1/auth/`) and `auth-signup` (`"exact": true`, `/api/auth/v1/users`, `POST` only). The previous file is kept as `atc-gateway/data/routes-backup-<time>.json` (0600);
- a route you edited stays as it is. If it still reaches more than sign-up and `/v1/auth/`, `setup` and `up` warn and `doctor` fails: narrow it yourself;
- if you narrowed or removed it yourself, no sign-up route is added back. To open sign-up again, add it (values as for `auth-public`):
  `{ "id": "auth-signup", "pathPrefix": "/api/auth/v1/users", "exact": true, "stripPrefix": "/api/auth", "upstreams": [...], "methods": ["POST", "OPTIONS"], "injectApiKey": "AUTH_API_KEY", ... }`;
- if you removed `media-user`, `setup --public` adds it again; with end users separated it is safe;
- the gateway's media key becomes `readwrite` with the flag `enduser` (the secret stays), and `KEY_QUOTA_BYTES` gains `atc-gateway:209715200` (200 MiB for each user) unless you set a quota. Your values stay.

**Files uploaded through the gateway before the upgrade belong to no user** (atc-media migration 6): users no longer see them, only admin keys do, until each one is assigned with `PUT /v1/files/:id/owner` and `{ "endUser": "<user id>" }`. List them with `GET /v1/files?owner=atc-gateway&unassigned=true`; your application knows which file belongs to whom. See atc-media `examples/end-user-files.md`.

**Gateway, atc-auth, atc-media and the key flag change together.** With only one side new:
- new atc-media, key without the flag: every gateway request on `media-user` answers `403 END_USER_NOT_ALLOWED`;
- key with the flag, old atc-media: the flag is ignored, users still share files (and now one 200 MiB quota);
- key with the flag, old atc-gateway: it sends `X-User-Id` already, so users are separated; `auth-signup` needs the new gateway, an old one refuses a `routes.json` with `exact`;
- new atc-media, flagged key without a quota: atc-media does not start.

A route with `auth: "user"` that injects another service's key (one you added) shares that key between all users: none but atc-media separates them. `setup` and `doctor` warn.

**Every service: `TRUST_PROXY` is now `TRUST_PROXY_HOPS`**
- `TRUST_PROXY_HOPS` is the number of reverse proxies in front (0-10, default 0); the client address is no longer whatever the client wrote into `X-Forwarded-For`. A service with a non-empty `TRUST_PROXY`, `false` included, does not start.
- `setup` and `up` remove `TRUST_PROXY` from the `.env` files. `false` is dropped. Where `TRUST_PROXY=true` and no number can be derived (the gateway, the console, a service reachable without the gateway, a service no route reaches), nothing is changed and the files to edit are named: write `TRUST_PROXY_HOPS` there, or delete `TRUST_PROXY` if no proxy is in front. **If you had `TRUST_PROXY=true`, set the numbers before upgrading**; otherwise the upgrade stops before `setup`, and you finish with `npm run setup` and `npm run up` (running `upgrade` again finds nothing to move).
- Services behind the gateway get the gateway's number plus one only where nothing else reaches them (loopback `HOST`, or no published compose port). Elsewhere, so on every `--public` install, they get 0 and take the gateway's address for the client's; `setup`, `up` and `doctor` name them. Choose per service: close its port to all but the gateway and write `TRUST_PROXY_HOPS=<gateway's + 1>` in its `.env`, or accept it by deleting the `# set by atc-stack` line there. A number without that line is never changed. Per-address limits are shared meanwhile (atc-status: 10 subscription or preference requests a minute for all visitors).
- The gateway's atc-auth key gains the `proxy` flag (`setup` and `up` add it; the secret stays), so auth records real client addresses through the gateway without trusting `X-Forwarded-For`.
- `TRUST_PROXY` set outside `.env` (a shell or PM2 environment) is not removed by the stack; remove it yourself.

**atc-content, atc-export, atc-render and atc-console (deploy together)**
- `ACTOR_KEYS` and `ACTOR_SIGNING_KEY` come together or the service does not start. The console signs `X-Actor` for these services as it already did for atc-flags; a new console needs new services and the other way round. `setup` and `up` generate one secret per service and add `CONTENT_ACTOR_SIGNING_KEY`, `EXPORT_ACTOR_SIGNING_KEY`, `RENDER_ACTOR_SIGNING_KEY` and `actorSigningKeyEnv` to the console. An unsigned `X-Actor` from the console's key is `400 ACTOR_REQUIRED`.
- The console's atc-auth key has role `admin` (`setup` and `up` change it in place; the secret stays): changing a user's e-mail and removing MFA need it. Give other keys that do this the same role.

**atc-auth**
- Deleting and anonymizing a user need an `admin` key; give backends that do either that role.
- Changing a user's e-mail and removing MFA need an `admin` key (above); a change that keeps colliding with concurrent ones answers `409 ACCOUNT_CHANGED`.
- The event `password.reset_failed` no longer exists; a reset link of a disabled account answers `INVALID_TOKEN`.
- Requested link mails are queued (migration 6); new metrics `auth_mail_pending` and `auth_mail_total`.

**atc-gateway**
- A `policy` with `subject: "key"` is accepted only on a route with `auth: "user"`; a `routes.json` with it elsewhere does not load. The generated routes follow this.
- Do not put a `retry` policy on an upload route: it holds each retryable request body in memory, up to the route's `bodyLimit`.

**atc-flags, atc-media, atc-webhook-out, atc-shortlink**
- atc-flags: an environment-scoped key cannot create, archive, delete or reshuffle flags (nor change prerequisites or segments). Migration 6.
- atc-media: routes that take JSON are limited to 64 KiB (`413 TOO_LARGE`); uploads are not affected.
- atc-webhook-out: moving a receiver to another origin drops its custom headers, like its credential, unless the request sends `headers` again.
- atc-shortlink: every `BLOCKED_HOSTS` entry must be a bare host name, or the service does not start.

**MCP**
- A tool is offered only when the `atc-mcp` key may call it: `atc-media.quarantine.list`, `atc-media.outbox.listDead` and `atc-search.indexes.integrity` are gone (admin routes); they answered 403.
- In read-only mode (`STACK_MCP_READ_ONLY=true`, the default) the server registers only reads a `read` key can make; write tools are no longer listed.

## Upgrading to 1.45

The money and data fixes of the 2026-12-30 review. Contracts are replaced outright, no compatibility paths. 823 operations, 196 tools. `stack upgrade` takes the snapshot first and runs `setup`. Stored data is migrated forward on start: atc-payments migrations v5 and v6, atc-notify v7, atc-backup 3, atc-media 5. A migrated database does not open in the older service; go back only with the snapshot.

**Every service**
- Audit events the audit service refuses (wrong key or URL) are kept and retried instead of dropped; new gauge `audit_forward_refused_status`, and `audit_forward_pending` is a whole number. Add the alerts in [OBSERVABILITY.md](OBSERVABILITY.md). The gateway and console buffers are in memory: what waits is lost if they stop while the audit service refuses them.
- An inbound `X-Request-Id` over 128 characters is replaced by a new UUID (was taken over).
- atc-auth without `AUDIT_URL` no longer accumulates audit outbox rows.
- atc-queue: redriving a message drops its TTL.

**atc-payments**
- An `Idempotency-Key` is bound for good to the caller and body that used it first; reuse by another caller or with another body is `409 IDEMPOTENCY_MISMATCH`. A retry looks an unknown outcome up at Stripe before it charges again.
- Audit actions are now `atc-payments.setup_intent.create` and `atc-payments.payment_method.detach`; update saved audit queries.
- New admin operations `customers.anonymize`, `outbox.listDead`, `outbox.requeueDead`; new gauge `payments_orphan_intents`, event `payment.orphaned` and `ops.payments.orphan_intent`.
- After restoring a payments backup, run `POST /v1/reconciliation` with `repair` over the time since the backup **before** clients retry: it brings back payments the backup does not know and syncs the changed ones.

**atc-notify and atc-media**
- Dead delivery and file events are listed and requeued with `outbox.listDead` and `outbox.requeueDead` (admin key).
- Without `WEBHOOK_OUT_URL` no event is written.

**atc-backup**
- A tree that holds the storage of the receiving atc-media is no longer copied there (`MEDIA_COPY_EXCLUDE`; setup sets `atc-media-files`). Copies made before stay until retention removes their backups. A copy on an atc-media of the same host is not an off-host copy.
- A failed scheduled backup is retried after minutes; a backup longer than `BACKUP_TIMEOUT_MS` (default 1 h) fails.
- Each backup file has a signed `<file>.json` manifest beside it; new admin operation `backups.import` registers signed backups after the records are lost.
- `POST /v1/reconcile` takes `{ deleteOrphans }` and also answers `adopted`, `orphansDeleted`, `orphansKept`. Backups of sources that are no longer configured are not copied.

**atc-export**
- An audit export past `EXPORT_MAX_ROWS` fails with `TOO_MANY_ROWS`; it is complete or it fails.

**atc-console**
- The audit actions `atc-payments.paymentMethod.detach` and `atc-notify.message.retryMany` were refused by atc-audit for their capitals and are renamed to accepted ones.

**atc-stack**
- `backup --dir` must be a new or empty directory; a backup never overwrites or removes a file it did not create.
- Database, data and config paths outside a service's folder are stored under `<service>/_external/`, with manifest version 2 (an older stack refuses such a snapshot). `restore` writes to the paths configured in the current `.env`, not to the paths of the time of the backup.
- `.env` files, the gateway routes, the console services file, `mcp.env` and `.mcp.json` are mode 0600 (`setup` and `up` fix existing ones), so the services must run as the user that runs the stack.
- `keys rotate` changes only the key variables of the issuer and the holders; every other byte of the files stays. If it fails, run the same command again.
- MCP: three new read tools (`outbox.listDead` of media, notify, payments); the media and notify ones need an admin key.

## Upgrading to 1.43

Same rule as 1.42: no users yet, so contracts are replaced outright, no compatibility paths. Breaks are listed old, then new. `stack upgrade` takes the snapshot first; `npm run up` now also writes any `.env.example` key your `.env` lacks (see the stack section), so a plain pull plus `npm run up` is enough for new knobs.

**atc-service-core**
- `Cursor.MAX_LENGTH` 512 to 2048; `Cursor.decode(raw, check, { maxLength })` takes a per-call limit. Services whose query schemas cap `cursor` at 512 keep refusing longer ones at the schema.
- `ServiceClient`: a DNS lookup that outlives the attempt budget was unbounded (or `TARGET_BLOCKED` in wrappers); it is now `TIMEOUT` (504, retryable). `NetGuard.resolve(url, { signal })` is additive; new `NetGuardError` codes `TIMEOUT` (504) and `ABORTED` (499).

**DNS deadline in the other services**
- audit (anchor and alert webhooks), export and render (completion events), queue (push), scheduler (job calls), shortlink (click webhooks), status (checks and alerts) and webhook-out (deliveries, OAuth token) bound the DNS lookup by their configured timeout. A hung resolver now fails at the timeout with a `TIMEOUT` code instead of waiting for the OS resolver; only the error text differs in events and run records.
- atc-webhook-out: an OAuth token-URL DNS timeout or transient DNS failure was `OAUTH_TOKEN_URL`, non-retryable (the delivery failed for good); it is now `OAUTH_TOKEN`, retryable.

**atc-geo**
- Place search cursor `{ n, c, id }` (normalised name) or the key-only `{ c, id }` is now `{ name, c, id }` (stored name); the list cursor `{ id }` is now `{ name, id }`. Old cursors answer `400 INVALID_CURSOR`; restart any stored paging. The place cursor query `maxLength` is 3342 (was 512) and a cursor outlives deletion of its row.
- Place `id` is 1 to 200 characters of any text (the 200-byte JSON-escaped cap is gone). `GET` and `DELETE /v1/collections/{name}/places/{id}` accept such ids (they answered 414 above 100 encoded characters).

**atc-console**
- A service `403` other than `INVALID_API_KEY` or `UNAUTHENTICATED` is relayed as `403` with the service's own code (was `502 UPSTREAM_AUTH`). The console's own refused key stays `UPSTREAM_AUTH`.
- Relay cursor schemas accept 1 to 4096 characters (were 512). New relay `GET /api/services/{sid}/atc-render/renders/{id}/url` signs a fresh PDF URL for a stored render job (admin).

**MCP server and typed clients**
- Regenerated: 815 operations, 193 tools (the new console relay route is classified and, like every console operation, not a tool). Description-only changes in scheduler job `timeoutMs` and webhook-out subscription `timeoutMs`; geo cursor `maxLength` 3342.

**atc-stack**
- `release:prepare` is rerunnable after a late fix (see README, "Releasing"): per-repository gate shas, a new `release: v<version>` commit on top of a fix, candidate regeneration, previous manifest read from git history. A fix on `atc-service-core` after its tag is refused.
- `npm run up` writes the `.env.example` keys a service's `.env` lacks (manifest value, else the example default) before starting; nothing else in any `.env` changes. `npm run down` deletes `<id>`, `<id>-api` and `<id>-worker` of every service: the `--split-workers` flag of `down` is gone (it was only needed to pick the topology).
- `npm run doctor` adds `stack` (release from `supported.json`) and `clock` (HTTP `Date` of each running service against this host, warning above 2 s).
- `npm run contracts:check` fails on a spec route nobody declared (it warned before). 72 console relay routes and 69 service routes were missing from `openapi-validation/routes/*.json` and are now declared; `openapi-validation/internal-routes.json` is the one allowlist for an intentional exception (empty).
- Every key of a service's `.env.example` is now in the manifest or in `src/env-knobs.js`: `npm run setup` adds the optional knobs (`MT_*`, `WAL_SHIP_*`, `ALERT_WEBHOOK_*`, `TLS_WARN_DAYS`, `SCHEDULES_*`, `COMPLETION_*`, `CHECK_TIMEOUT_MS`, `REQUEST_BUDGET_MS`, `LEASE_MS`, `HEARTBEAT_MS` and the rest) with their documented defaults to an older `.env` and never changes a key that is already there, empty values included.

## Upgrading to 1.42

No service has users yet, so 1.42 replaces contracts outright and carries no compatibility paths. Every break is listed as old, then new. Stored data is migrated forward on start (migrations run once, in place); `stack upgrade` takes the snapshot first.

Run `npm run setup` after the pull: it adds `REQUEST_BUDGET_MS` to the gateway `.env` and keeps every other value. Delete `MAX_BACKDATE_SEC` from `atc-audit/.env` and `BACKUP_ENCRYPTION_KEY` from `atc-backup/.env` if an older setup left them (both are ignored or refused now).

**All list endpoints (every service)**
- Cursors are opaque (core `Cursor`, base64url JSON, 1 to 512 characters). Raw ids, names, sequence numbers, `<ms>~<id>` joins and base64 `ms:id` strings are refused with `400 INVALID_CURSOR` (was `400 VALIDATION_FAILED` or accepted). Always send `nextCursor` back unchanged; a stored cursor (for example a nightly audit export) must restart once.
- Lists affected: auth (users, user events), notify (messages, suppressions), media (files, quarantine), flags (flags, segments, changes, history), scheduler (jobs, runs), webhook-out (subscriptions, events, deliveries), queue (messages), geo (place search, collection places), payments (payments, customers, payouts, disputes, provider events, ledger), backup, status, ratelimit, content, export, render, audit, search.

**atc-service-core**
- `CursorError.httpStatus` is now `statusCode` (400). `NetGuardError`, `CallError` and `ServiceClientError` carry `statusCode` too.
- `Signer` signs and verifies `v2` only and requires a scope; `acceptUnscoped` and `v1` tags are gone. `parseApiKeys` lost `roleErrorMessage`. `SecretBox.isSealed()` is removed.

**atc-gateway**
- New `REQUEST_BUDGET_MS` (default 150000, 1000 to 900000): the longest one proxied exchange, retries included. A route whose worst case is above it fails startup, and a reload with such a route is refused (the previous table stays).
- Shutdown: forced exit is `REQUEST_BUDGET_MS + AUDIT_DRAIN_MS + 5000` (160 s by default, was 70 s). PM2 `kill_timeout` 75 s to 165 s; the Docker stop budget follows it (compose `stop_grace_period` is derived from the ecosystem file, so `npm run compose` regenerates 165s). Raise both together if you raise the budget.

**atc-backup**
- `BACKUP_ENCRYPTION_KEY` is removed. Use `BACKUP_KEYS=<id:hex,...>` and `BACKUP_ACTIVE_KEY` (see [BACKUP.md](BACKUP.md)); backups written under the old single key need `BACKUP_KEYS=default:<hex>`. `npm run decrypt` and `npm run standby` read `BACKUP_KEYS` only.
- New `CHECK_TIMEOUT_MS` (default 600000) bounds integrity checks and drills.

**atc-status**
- `PATCH /v1/subscribers/:token/preferences` is gone; use `POST /status/preferences/:token` with `Content-Type: application/json` (same body and answer). The route lives under the public `/status` prefix the gateway already forwards.
- Subscriber links mailed before the HMAC link scheme (random tokens) stop working; the schema migration drops `subscribers.unsub_hash`.

**atc-ratelimit**
- `GET /v1/policies` is paged (default 50, max 200); `GET /v1/policies/:name/top` limit default 20, max 1000 becomes default 50, max 200, with a real `nextCursor`.

**atc-shortlink**
- Click webhooks use a durable SQLite queue: events carry `seq`, delivery is at least once, 5 attempts with exponential backoff (was 3 immediate attempts, in memory).
- Clicks are attributed to the domain stored with each click (history is backfilled once from the link's current domain). `GET /v1/info` gains `hosts`.

**atc-export**
- `POST /v1/schedules` requires `timezone` (IANA) and `catchUp` (`none`, `one` or `all`); existing schedules migrate to `UTC` and `none`. Missed runs are no longer always fired once.
- `LEASE_MS` default 60000 becomes 15000 and `HEARTBEAT_MS` 15000 becomes 5000.

**atc-content**
- `review` with `decision: reject`, and `rollback` with `restoreDraft: true`, need `REVIEWER_ROLE` (was `write`).
- Bundles answer conditional GETs on `ETag` and `If-None-Match` only; `Last-Modified` and `If-Modified-Since` are removed.

**atc-render**
- Explicit bidi controls (U+202A to U+202E, U+2066 to U+2069) are honoured per UAX #9 (were stripped); `align: justify` justifies RTL and CJK text (was start-aligned). Job views gain `eventStatus` (`pending`, `sent`, `failed`, `disabled`).

**atc-audit**
- `MAX_BACKDATE_SEC` is removed; only `AT_SKEW_PAST_MS` is read.
- `/metrics` `*_total` counters persist across restarts (they count since the database was created); new counter lines were added. An empty chain gets no anchor.

**atc-search**
- Browse (`GET /v1/indexes/:name/documents`) takes `q`, `facets` and `filter.<key>` and answers `query`, `corrected`, `facets`; with `q` it is ordered by id. The search GET refuses unknown query parameters (`400`, was ignored) and more than 20 `filter.*`.

**atc-webhook-out**
- Bulk redeliver: body `cursor` and answer `nextCursor` are opaque strings (were integers). The local signer wrapper is gone; deliveries are signed through core `Signer`.

**atc-geo**
- Place `id` is also capped at 200 bytes (JSON-escaped UTF-8), `400 INVALID_PLACE` above it.

**atc-console**
- Relay schemas accept any cursor string up to 512 characters; export schedule create requires `timezone` and `catchUp`; redeliver `cursor` is a string; the policies list is paged; shortlink batch items take the full create shape; new relay `GET /api/services/{sid}/atc-shortlink/info`.

**MCP server and typed clients**
- Regenerated (`npm run clients:generate`, `npm run mcp:catalog`): 814 operations, 193 tools. `atc-status.subscribers.setPreferences` no longer exists (the public preferences pages stay excluded); `atc-export.schedules.create` takes the required `timezone` and `catchUp`.

## Preflight

- Read the target version's changelog/diff for every service you're upgrading, specifically for a
  new `MIGRATIONS` entry in its `src/db.js` (each service extends
  `@atc-web/atc-service-core`'s `Database` with its own `static MIGRATIONS` array — see "DB migration
  implications" below) and for any new required env var (`Config.fromEnv` in that service throws
  `ConfigError` at startup if one is missing — see "Config validation" below).
- `atc-stack status --matrix` (from `atc-stack/`) to record the current `version`/`schemaVersion`/
  `serviceCore` of every service before you touch anything — this is your rollback reference point,
  and the same command you'll re-run at the end to confirm the upgrade (`atc-stack/src/stack.js:182-255`,
  `Stack#matrix`).

## Backup

```
npm run backup            # from stack/ — see BACKUP.md for exactly what this captures/excludes
```

Do this before touching any service's code or config, even for a same-day rollout — it is the
supported rollback path, not merely a precaution (see "Rollback decision" below). `stack backup`
does not stop anything and is safe to run against a live stack (`VACUUM INTO` against each live
database, per BACKUP.md).

## Service-core compatibility check

Every service pins its own `@atc-web/atc-service-core` version and reports it at `GET /v1/info` as
`serviceCore` (Stage 7, `atc-stack/src/manifest.js` / each service's `/v1/info` route). `atc-stack status
--matrix` reads this from every service and prints a warning line when more than one `serviceCore`
major is present across the fleet (`Stack#matrix` → `#printMatrix`, `atc-stack/src/stack.js:232-255`;
proven by `atc-stack/test/matrix.test.js`, "a mismatched serviceCore major never affects the
ok/exit-code semantics").

**This warning is informational only.** Per that same test and the code it exercises: a
`serviceCore` major mismatch across services never blocks a service from starting, never appears as
a startup check anywhere, and never affects `matrix()`'s or `status()`'s `ok`/exit-code semantics —
`ok` reflects only `/health`+`/ready` reachability, exactly like plain `status()`. A `serviceCore`
**minor** difference is not flagged as incompatible at all — the mismatch grouping in
`#printMatrix` buckets purely by major version (`stack.js:245-251`; also proven by the matrix test
suite's "grouping is by MAJOR only" assertion).

**Services in this workspace are independently deployable — there is no global lockstep
requirement.** Do not read the `serviceCore` warning as "every service must be on the same version
before upgrading the next one." It exists so an operator upgrading services one at a time (the
normal case — see "Service rollout" below) can see the fleet's version spread at a glance, nothing
more.

**Two separate concerns, do not conflate them:**
- **API compatibility** — whether callers of a service's HTTP `/v1` contract still work after the
  upgrade. This is about the wire contract that service exposes, unrelated to `serviceCore`.
- **DB schema compatibility** — whether that service's *own* database's migrations are
  forward-only-safe (see next section). This is purely local to one service and its own database
  file; it has nothing to do with any other service's `serviceCore` version or schema.
A `serviceCore` major mismatch says nothing about either of these on its own — it only tells you
which shared-library generation each service was built against.

## Config validation

There is no separate "validate config" command. Configuration validation happens as an unavoidable
part of a service actually starting: every service's entry point builds its `Config` via
`Config.fromEnv(process.env)` as the first argument to its `Application` constructor (e.g.
`atc-notify/src/application.js:76-78`, and the equivalent in every other service), which runs — and can
throw `ConfigError` — strictly before that service's `Database` is even constructed, let alone
migrated. A missing or malformed required env var therefore always fails fast, before any migration
is attempted, as part of the normal `pm2 start`/`stack up` step below. There is nothing to run ahead
of that step beyond the preflight changelog read above (to know what a new required var would be).

## DB migration implications

Every stateful service's `Database` (`@atc-web/atc-service-core/src/db.js`, subclassed per service with
that service's own `static MIGRATIONS` array) applies any pending migration the moment its
constructor runs, inside the service's own normal startup path — there is no separate migration
step or command, and a fresh install and an upgrade of an existing database go through the exact
same code path (`atc-service-core/src/db.js:84-107`, `#migrate`).

**Migrations are forward-only. There is no `migrate down`, in this codebase or in `atc-service-core`.**
Every migration is one SQL block in `MIGRATIONS[]`, applied in its own `BEGIN`/`COMMIT`; nothing
generates or runs an inverse.

**Never assume rolling back to the previous binary is safe once its DB schema has moved forward.**
The moment a migration has been applied and `PRAGMA user_version` has advanced, starting the
*previous* version of that service's code against that same database file is not automatically
safe — `Database`'s constructor checks `user_version` against `this.constructor.MIGRATIONS.length`
and refuses outright when the file is ahead of what the running build supports:

```
database is newer than this build supports (schema v<current>, build supports up to v<migrations.length>); refusing to open <path>
```

(the exact message thrown as `ConfigError`, `atc-service-core/src/db.js:90`). This is not a soft warning
— it is a hard refusal to open the database at all, so an older binary started against a newer
schema does not start. **This applies even if a given migration happens to be additive-only and
would, in principle, tolerate the old code reading around the new column/table** — the guard doesn't
inspect what a migration actually changed, only the version number, so it refuses uniformly. Do not
special-case a "safe" migration in an upgrade runbook on that basis. **The supported rollback path
is `stack rollback` to the pre-migration snapshot** (see "Rollback decision") — or, for one service by hand, the automatic `<DB_PATH>.pre-v<N>-<timestamp>` copy
`Database` itself writes just before applying the first pending migration (`#backup`,
`atc-service-core/src/db.js:109-122`, skipped for `:memory:` and for a brand-new database with nothing
to protect) — not simply checking out the old
code and pointing it at the now-migrated file. See [BACKUP.md](BACKUP.md) for the full restore
procedure and its outcome states.

### Worker-split rollout ordering (notify, scheduler, webhook-out)

These three services are the ones with `splitWorkers: true` in `atc-stack/src/manifest.js` and their own
`src/api-main.js`/`src/worker-main.js` entry points (Stage 6), started as `<id>-api` + `<id>-worker`
under `atc-stack up --split-workers` instead of one combined process
(`Stack#generateSplitEcosystem`, `atc-stack/src/stack.js:102-127`). Both processes independently
construct their own `Application`, and every `Application` constructor — regardless of `role` — opens
its own `Database(config.dbPath, ...)` against the same file.

**Concurrent startup against the same local SQLite database is migration-safe** (post-production
Phase 1, `@atc-web/atc-service-core` v1.10.1 — pinned by all three of these services): migration
ownership is serialized by SQLite's own `BEGIN IMMEDIATE` write lock, and `PRAGMA user_version` is
re-read fresh after that lock is acquired, not from a value cached before any lock existed. A process
that loses the race for a given migration version's lock blocks until the winner's transaction
commits, then discovers on its own fresh read that the version it was about to apply is already
there, and starts normally without re-running that migration's SQL. `atc-stack up --split-workers`
starting `<id>-api` and `<id>-worker` back-to-back with no readiness gate between them — exactly what
it already does (`Stack#up`, `atc-stack/src/stack.js:65-75`) — is the normal, supported path for a
pending migration too, not something to work around.

This is proven, not assumed: `atc-service-core/test/migration-race.test.js` reproduces the race
deterministically (barrier-synchronized real, separate OS processes, not timing luck), and
`atc-stack/test/integration/split-worker-migration-race.test.js` proves it end to end for notify,
scheduler and webhook-out specifically, spawning their real, unmodified `api-main.js`/
`worker-main.js` against a real one-version-behind fixture built from each service's own real
migration SQL. A 100-run empirical stress comparison (`atc-service-core/scripts/
migration-race-stress.mjs`) found the unfixed code failed (one process crashing, cleanly, with zero
data corruption in every case) 87–92% of the time under a genuine simultaneous start; the fixed code
succeeded 100/100 times with zero corruption and zero duplicate migration effects.

**What this guarantee does and does not cover** — read this narrowly:

- It covers *this database file's own local startup migration*, opened by processes on the *same
  host* through `node:sqlite`. It does not extend to and makes no claim about: a network filesystem
  (NFS, a shared volume across hosts — SQLite's own locking assumptions do not hold there), a
  distributed database, an unlimited number of concurrently-migrating instances (proven for the
  real two-process split-worker case; the underlying mechanism generalizes, but only two processes
  were actually tested), or normal *runtime* (post-startup) multi-process access beyond what each
  service's own lease/heartbeat model already provided before this fix — this phase changed nothing
  about that.
- It is not "normal runtime multi-process is now officially supported" — it specifically closes the
  *startup migration* race for the split-worker topology this project already ships. Runtime
  concurrency guarantees are unchanged and documented per-service (`docs/READINESS.md`'s "Scaling
  model"/lease sections).

Every other service in the manifest has no `splitWorkers` flag and only ever runs one process per
service, so this scenario does not apply to it — one process, one `Database` instance, nothing to
race. Every consumer (all 11 other backend services plus `atc-console`) is now pinned to
`@atc-web/atc-service-core` release that includes this guarantee (it first shipped in v1.10.1; see
`atc-service-core/VERSIONING.md` on why a pin bump is each service's own deliberate act). None of these 12 services run in
split mode, so this guarantee is not exercised for their own startup today, but nothing blocks a
future adoption if one of them ever gains a `splitWorkers` template.

## Service rollout

Per service you're upgrading:

```
git -C <service> pull
cd <service> && npm ci
pm2 restart <service>       # or, for a split-capable service already run with --split-workers,
                             # restart its two apps per "Worker-split rollout ordering" above
```

This is the step where config validation (above) and DB migration (above) both actually happen, as
part of that service's own normal startup — there's nothing additional to run. A fresh install and
an upgrade of an existing database go through the exact same migration code, so there's no separate
"first run" path to get out of sync with the upgrade path.

For the whole workspace at once: `atc-stack up [--split-workers]` (`npm run up` from `atc-stack/`) —
iterates every service in manifest order (`atc-stack/src/manifest.js`) and `pm2 startOrRestart`s it.

## Readiness verification

```
npm run status              # from stack/ — confirm every service reports health=200 ready=200
```

`Stack#status` (`atc-stack/src/stack.js:154-164`) probes every service's `/health` and `/ready` in
manifest order and reports `ok` only when both are `200`. Do this before moving on to the matrix
check below — a service that isn't ready yet will also just show `?` fields in the matrix, which is
less specific about what's actually wrong.

## Matrix verification

```
npm run status -- --matrix    # or: atc-stack status --matrix
```

Confirms, per service, `version`/`apiVersion`/`schemaVersion`/`serviceCore`/`capabilities` as read
from its own `GET /v1/info` (`Stack#matrix`, `atc-stack/src/stack.js:182-194`). Compare against the
preflight snapshot you took at the start: `schemaVersion` for each upgraded service should now match
that service's own highest `MIGRATIONS` index; `version`/`apiVersion` should match what you intended
to deploy. A service that hasn't adopted `/v1/info` yet, or is unreachable, reports `infoOk: false`
with a human-readable `infoError` (`no /v1/info (older version)`, `unreachable: ...`, etc.) rather
than aborting the whole command — every other row still reports normally (`Stack#info`,
`stack.js:196-230`).

## Rollback decision

**None of the migrations are reversible.** The way back is one command, with the snapshot the upgrade
took and named:

```bash
npm run rollback -- ../backups/<timestamp> --dry-run   # which repository goes to which commit
npm run rollback -- ../backups/<timestamp>
```

It brings back code, configuration and data together, in this order:

1. **Check, changing nothing.** The snapshot's checksums, a clean tree in every repository, and the
   commits to go to: from the upgrade that took the snapshot, else from the snapshot itself (since
   1.47 it records them), else from the tag of the release it was taken on.
2. **Stop** every service and wait until its port is closed.
3. **Code and configuration.** Every repository is checked out (detached) at its old commit, with
   `npm ci`; the console is built. What the upgrade changed in the `.env` files is undone,
   and nothing else ("The configuration" below). For a snapshot that belongs to no upgrade they stay as they are.
4. **Data.** The old code opens a copy of every database first and refuses a schema it does not know;
   then the snapshot is restored as `stack restore` does it. A database the newer release created is
   moved aside when its schema is unknown to the old code. No service starts before this has passed.
5. **Start.** The stack checkout goes back too, and the old stack runs `up` in the topology that ran before.

A failure before step 4 has changed data puts everything back and starts the newer release again.
After that point, and when putting back fails, everything stays stopped and the same command continues
where it stopped; `upgrade` refuses until it has finished. What the services wrote since the snapshot
is not in the restored data; it stays next to it as `.before-restore-<runId>`.

### The configuration

A rollback starts from the configuration in use now. While an upgrade runs it records every file it writes, so
the rollback can tell its changes from yours: a variable that still is as the upgrade wrote it goes back to the
value before, and everything that was changed since stays as it is now. That holds for every variable, also for
an upgrade that was interrupted and run again.

What goes back never allows more than now:

- keys, secrets and passwords in use stay, on the accepting and the presenting side. A key that was removed stays
  removed; one the upgrade issued goes. The rights of a key go back only when they are no wider than the present ones;
- limits per key, `HOST`, `PORT`, `COOKIE_SECURE`, `ALLOW_INSECURE_URLS`, `TARGET_ALLOW_*`, `routes.json`,
  `services.json` and the files of the MCP server stay, also when the data is restored;
- `TRUST_PROXY_HOPS` does not come back where `HOST` is another one now; the old stack derives it again.

The rollback stops before it changes anything, and names the service and the variable, never a value, when

- a variable was set since that the old release does not know (it might be a limit): take it out of the `.env` if
  the old release may run without it;
- the old gateway or console cannot read `routes.json` or `services.json` as it is now (the old code is asked before
  any service stops). The message names the entry and the field: a gateway before 1.46 does not know `exact`, for
  example, so remove the route `auth-signup`, which closes public sign-up;
- a key that protects stored data was replaced (below): `--keep-credentials` lets those go back and keeps the rest.

The complete configuration is decided on and kept before the first change. A rollback that was interrupted, even
while it wrote these files, is finished with the same one: run the command again. Another choice of credentials, or a
file somebody changed in between, is refused until it is finished.

The old code then reads every configuration that differs from the one it last ran with, before any data is
touched. When it does not accept one, or does not know a limit of a key and would drop it, everything is put back
and the key is named. If the old stack widens a key while it starts, the command names it and exits 1.

`--old-credentials` brings the whole configuration of that time back instead, **including credentials that leaked
and limits that were loose**. Rotate and limit them afterwards.

Keys that protect stored data are separate, because the restored data can only be read with the key it was
written with:

| Key | What happens |
|---|---|
| `MFA_SECRETS_KEY` (atc-auth), `PUSH_SECRETS_KEY` (atc-queue), `SECRETS_KEY` (atc-webhook-out) | replaced since: the rollback stops; with either option the old one goes back with the data |
| `SECRETS_KEY` (atc-console) | the current one stays when `SECRETS_PREVIOUS_KEY` is the key of the restored data; otherwise the same |
| anchor key (atc-audit) | the same, with `ANCHOR_PREVIOUS_PUBLIC_KEY_PATH` |
| `BACKUP_KEYS` (atc-backup) | the keys of both are kept, because existing backups are not rolled back; two different keys under one id stop the rollback |

What was written since the snapshot stays readable only with the replaced key. In that case the configuration
before the rollback stays in `<root>/.atc-upgrade/replaced`, and the command says so. Restored databases also bring
back what they held then: passwords, sessions and API clients changed or revoked since are as they were at the snapshot.

A backup taken *after* the upgrade already has the new schema and cannot be used to go back: the old
code refuses it in step 4. `restore` alone is not a rollback either: it keeps the new code, which
migrates the restored databases again.

See [BACKUP.md](BACKUP.md) for secret/key semantics that also matter on a rollback (a restored
database and a mismatched signing/sealing key can break verification even when the schema itself
restores cleanly).
