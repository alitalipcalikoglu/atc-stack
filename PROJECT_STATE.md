# ATC-WEB Project State

Last source verification: 2026-12-14 (v1.43.0). A concise living handoff of the current state, not a
history log; Git history and tags hold the past.

## Purpose and update rules

Read this file before changing any repository, then verify the facts you rely on in source. It does
not replace source, tests, OpenAPI, installation manifests or tags.

- Update it when a release or product phase closes: verified HEADs, material decisions, debt.
- Remove debt only when its resolution is implemented and validated.
- If this document conflicts with repository source, source wins and this file is corrected.
- Keep it short: current state only, no copied registries, secrets, local paths or transcripts.

## Workspace topology

The workspace root is local-only and is not a Git repository. It holds 22 independent repositories,
all named `atc-<name>`: 20 independently deployable HTTP services (atc-notify delivers email only; outbound webhooks are atc-webhook-out), `atc-service-core` (shared runtime
package) and `atc-stack` (installer, orchestrator and release management). Every repository,
folder, package (`@atc-web/atc-<name>`), service id, PM2 name, operationId prefix and audit action
prefix uses the `atc-` name. Environment variable names, database file names, error codes, metric
names, gateway public routes and Console browser-storage keys use plain names.

## Source-of-truth hierarchy

1. Repository source, configuration and tests.
2. Each HTTP service's canonical root `openapi.yaml`.
3. `atc-stack/installation-manifests/`: the supported release pointer and its manifest.
4. Annotated Git tags and their peeled commits.
5. This summary.

No production runtime may derive a second OpenAPI source of truth or depend on a hand-maintained
route registry.

## Current repository state

All rows were clean, on `main`, synchronized with `origin/main` (0 ahead/0 behind) at verification.
Every HTTP service keeps a `docs/READINESS.md` (dependencies, idempotency, failure modes); the
2026-10-16 pass brought them up to the supported release (webhook-out events, content mirror,
Safe Browsing, clamd, HIBP, `Idempotency-Key`).
The release column is immutable; development HEAD may advance. Stack's listed HEAD is the clean
baseline immediately before the commit that updates this file, so the commit containing the newest
state update is necessarily newer.

| Repository | Role | Verified development HEAD | Immutable current release | State / note |
|---|---|---|---|---|
| atc-audit | HTTP service: append-only audit log | `66da0481bb38505deb26b338db8228ca257babec` | `v1.43.0` → `66da0481bb38505deb26b338db8228ca257babec` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `983fb1f172a85c701d2ec32b5a49cf01ff0d8c35` | `v1.43.0` → `983fb1f172a85c701d2ec32b5a49cf01ff0d8c35` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `e505488d43faa81794bfd7765b110c4b777a44ce` | `v1.43.0` → `e505488d43faa81794bfd7765b110c4b777a44ce` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `842ddde153f83c08be0bc510352dfdb44813eedb` | `v1.43.0` → `842ddde153f83c08be0bc510352dfdb44813eedb` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `23ef1ae7c7ca08604ae4c2b748af80dc2396b0cd` | `v1.43.0` → `23ef1ae7c7ca08604ae4c2b748af80dc2396b0cd` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `ced04df19b944bd9f02f733205449b2f274b3afd` | `v1.43.0` → `ced04df19b944bd9f02f733205449b2f274b3afd` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `80f48d72014be714c581081c293880382a700fe8` | `v1.43.0` → `80f48d72014be714c581081c293880382a700fe8` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `00bc8752e92baeedd38b87d9db311bcd2fb48979` | `v1.43.0` → `00bc8752e92baeedd38b87d9db311bcd2fb48979` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `5482950a7ab9ea0fc927b6a49dd671610943818f` | `v1.43.0` → `5482950a7ab9ea0fc927b6a49dd671610943818f` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `f1d60b24a5361f33b200119a8566baf705368902` | `v1.43.0` → `f1d60b24a5361f33b200119a8566baf705368902` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `32559d1be3ae4ffbde737febf0ea223cd556aaff` | `v1.43.0` → `32559d1be3ae4ffbde737febf0ea223cd556aaff` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `eb762ed221018943007d63a35b3ab8ea85654342` | `v1.43.0` → `eb762ed221018943007d63a35b3ab8ea85654342` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `5418d6f6c1c714c456f94d060ea09b9daddbbe20` | `v1.43.0` → `5418d6f6c1c714c456f94d060ea09b9daddbbe20` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `6f5e3b54e5206d2722855d35ee1236fcce26e649` | `v1.43.0` → `6f5e3b54e5206d2722855d35ee1236fcce26e649` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `9d5417ce9e03f432248cb305e6e0a8b3a4bb1026` | `v1.43.0` → `9d5417ce9e03f432248cb305e6e0a8b3a4bb1026` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `d41d6a354db6b1d3c5ab370970fce31213f51e14` | `v1.43.0` → `d41d6a354db6b1d3c5ab370970fce31213f51e14` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `677091a0a171ce48923c9c0903ee75c811680604` | `v1.43.0` → `677091a0a171ce48923c9c0903ee75c811680604` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `df0f0b78663daa9457c4e1227464488c159b7925` | `v1.43.0` → `df0f0b78663daa9457c4e1227464488c159b7925` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `2214d9ee435096d9da1d7f81748351874aaf6d7a` | `v1.43.0` → `2214d9ee435096d9da1d7f81748351874aaf6d7a` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `d60dd02426cd7dcc20caabcbc1646bf54996843a` | `v1.43.0` → `d60dd02426cd7dcc20caabcbc1646bf54996843a` | v1.43.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `62d04dc99eba11fa32ea5e66f09b0b68c1bc47c3` | `v1.43.0` → `62d04dc99eba11fa32ea5e66f09b0b68c1bc47c3` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `04a9cbbb2cd01677b112dbb479b04dce319d0c51` | `v1.43.0` → `04a9cbbb2cd01677b112dbb479b04dce319d0c51` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.43.0`.
- `atc-stack` `v1.43.0` peels to `d60dd02426cd7dcc20caabcbc1646bf54996843a`; `atc-service-core`
  `v1.43.0` peels to `df0f0b78663daa9457c4e1227464488c159b7925`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.

## Current suite contract

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 206 paths, 261 operations. Suite:
  658 operations (repositories added on `main` after the supported release enter the next release manifest).
- Generated TypeScript clients: 20/20, 658/658 operations, no regeneration drift.
- MCP: 658 operations classified, 168 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

Boundaries:

- Canonical OpenAPI is the API source of truth; tests may derive oracles, runtime code must not
  gain a duplicate contract registry.
- Service API keys stay server-side. Console sessions are opaque and server-side.
- Long-lived process-owned SQLite connections; no request-per-connection database access.
- No generic downstream proxy. Large upload, download and export paths stream.
- Authenticated APIs and session-aware HTML never enter a service-worker cache.

## Installer and release

The public workflow is `stack install:all`, `stack setup`, `stack dev`, `stack up`, `stack down`
and `stack status`. `install:all` installs the supported release; `--ref main` is the explicit
moving development selection. GitHub supplies source and tags. There is no CI; release validation
runs locally through `release:prepare`, `release:verify` and `release:publish` (README,
"Releasing"). Do not change the supported pointer, manifests or tags as a side effect of other work.

## Console architecture

One full-stack SvelteKit 3 application on adapter-node 6 (Node 22.17+): one Node process, one HTTP framework, one
filesystem router, SSR pages and filesystem API/operational endpoints. Root `server.mjs` wraps the
adapter handler with HTTP/HTTPS, IPC readiness and graceful shutdown. `src/hooks.server.ts` owns the
request, security and session lifecycle; the process-scoped runtime owns SQLite, maintenance,
clients, documentation and audit forwarding. All 261 API operations (206 `+server` endpoints) and 55 pages live in
`src/routes/`. The service worker caches only its own static assets and owns only its own
`atc-console-static-` caches; SvelteKit version polling is off. CSRF is the required
`X-Console-Request` header on every API mutation (login/TOTP: JSON only); SvelteKit's origin check
is disabled. Navigation is a left sidebar that becomes an off-canvas drawer below
900 px, with the signed-in user and sign-out at its bottom. Stack rebuilds the Console at every
`setup` and starts it through `server.mjs`.

Excluded by design: Fastify, a separate SPA or BFF, a custom router, `adapter-static`, a generic
downstream proxy, and extra controller/service/repository layering.

## Known debt

None open. Media byte ranges are forwarded (single range, 206/416), binary routes keep their
private cache lifetimes, and the lazy Swagger chunk is bounded at 400 KB brotli by the M7 smoke.

## Operational constraints

- No GitHub workflow files. Validation, tagging and release checks stay local.
- Preserve server-side credentials, opaque sessions, schema compatibility, streaming, graceful
  shutdown, native TLS/proxy semantics and PM2 readiness/shutdown contracts.
- Never create, move or delete tags without an explicit release.

## Next controlled stage

None. Future work is ordinary product maintenance.

## Update checklist

1. Verify all 22 repositories: branch, remote, HEAD, clean tree.
2. Update the repository table, the current release and the contract counts from source.
3. Record decisions and debt; remove debt only with validated evidence.
4. Validate affected repositories locally, inspect the diff, then commit focused changes.
