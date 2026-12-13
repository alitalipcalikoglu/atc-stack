# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.37.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `dfb799eb0a38384239086cc3ca2a847d0f0c42a0` | `v1.37.0` → `dfb799eb0a38384239086cc3ca2a847d0f0c42a0` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `8df68ca16a877d5e34396051a601fc7377139af9` | `v1.37.0` → `8df68ca16a877d5e34396051a601fc7377139af9` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `327f2c41618be8b2d6b12bd6062999a90cf64436` | `v1.37.0` → `327f2c41618be8b2d6b12bd6062999a90cf64436` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `541c2e44239025b8b301b333b1676eaa599354e2` | `v1.37.0` → `541c2e44239025b8b301b333b1676eaa599354e2` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `b18fa3420b47dd700959e59cf42c038f9cbc1dab` | `v1.37.0` → `b18fa3420b47dd700959e59cf42c038f9cbc1dab` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `65bed5d6e96c67a1f65d3468c835d072b68e511c` | `v1.37.0` → `65bed5d6e96c67a1f65d3468c835d072b68e511c` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `6f7e192cf231e173179b7f0254240446caedda38` | `v1.37.0` → `6f7e192cf231e173179b7f0254240446caedda38` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `613b2f968343a40fb9776a7d58e22cf9406cf557` | `v1.37.0` → `613b2f968343a40fb9776a7d58e22cf9406cf557` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `238a6d2e0357d1703082e62d9a8deb29201f472f` | `v1.37.0` → `238a6d2e0357d1703082e62d9a8deb29201f472f` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `a3b5c94f8b7d301aa2ae019b5a895f2ffc7a411d` | `v1.37.0` → `a3b5c94f8b7d301aa2ae019b5a895f2ffc7a411d` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `c336e5f262778065b54f64db0baad4c9b84ee7a8` | `v1.37.0` → `c336e5f262778065b54f64db0baad4c9b84ee7a8` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `0e67f7dd121dccf01d91188e1b73231f95b5c953` | `v1.37.0` → `0e67f7dd121dccf01d91188e1b73231f95b5c953` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `8bce7c95f9e7a03e347a0150f54f1dbc1786d817` | `v1.37.0` → `8bce7c95f9e7a03e347a0150f54f1dbc1786d817` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `5d526c46767b069e275d09df12cf50a33128e221` | `v1.37.0` → `5d526c46767b069e275d09df12cf50a33128e221` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `a3983d97cc1a6bc259e17acab41e587367e1d70c` | `v1.37.0` → `a3983d97cc1a6bc259e17acab41e587367e1d70c` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `c0a52c345070892ef02e8dc8145e93a592fa64e3` | `v1.37.0` → `c0a52c345070892ef02e8dc8145e93a592fa64e3` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `bbded5ead0ecbb3abf1d6b9a1cbfced41ede95a6` | `v1.37.0` → `bbded5ead0ecbb3abf1d6b9a1cbfced41ede95a6` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `b097d809dcd45200dc2b501e7b127fe2c9efaa1f` | `v1.37.0` → `b097d809dcd45200dc2b501e7b127fe2c9efaa1f` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `cfda350c10fee349a8ae5384b5877a5c5196cc11` | `v1.37.0` → `cfda350c10fee349a8ae5384b5877a5c5196cc11` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `bf1143eef26d577c9747f51eb2df112a56e6aa5f` | `v1.37.0` → `bf1143eef26d577c9747f51eb2df112a56e6aa5f` | v1.37.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `256a5ab3b083a02cc545f34831daf48417e6ce45` | `v1.37.0` → `256a5ab3b083a02cc545f34831daf48417e6ce45` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `c1b92f97ce5c253bcf2e3ddbf7696de81e25f1b5` | `v1.37.0` → `c1b92f97ce5c253bcf2e3ddbf7696de81e25f1b5` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.37.0`.
- `atc-stack` `v1.37.0` peels to `bf1143eef26d577c9747f51eb2df112a56e6aa5f`; `atc-service-core`
  `v1.37.0` peels to `b097d809dcd45200dc2b501e7b127fe2c9efaa1f`.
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
