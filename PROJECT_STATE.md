# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.33.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `5cf453b30965337eede6eccdb16a9b67ba9565a9` | `v1.33.0` → `5cf453b30965337eede6eccdb16a9b67ba9565a9` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `8d523bae754696220f2ee5b3c4f87bd3e640b41b` | `v1.33.0` → `8d523bae754696220f2ee5b3c4f87bd3e640b41b` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `cf5c8726d56563e1f94b2678828bc674bc76e7ee` | `v1.33.0` → `cf5c8726d56563e1f94b2678828bc674bc76e7ee` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `dfd3c0858acfdc5e5621dd2246b62323b1ac4252` | `v1.33.0` → `dfd3c0858acfdc5e5621dd2246b62323b1ac4252` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `e8604972fd0309a174b5d68750910e332296de90` | `v1.33.0` → `e8604972fd0309a174b5d68750910e332296de90` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `f1f03067398cbd1664e088b93648cf9c3e64f6e1` | `v1.33.0` → `f1f03067398cbd1664e088b93648cf9c3e64f6e1` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `40ba2f1d8d416a4a5d0bff80ff44d3c2911b9608` | `v1.33.0` → `40ba2f1d8d416a4a5d0bff80ff44d3c2911b9608` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `9f0c862785299fb153ded91a2717bd75e6d8ce02` | `v1.33.0` → `9f0c862785299fb153ded91a2717bd75e6d8ce02` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `8c9e51b5f5a66e3dc4fe9b7a277b7208070f4c0d` | `v1.33.0` → `8c9e51b5f5a66e3dc4fe9b7a277b7208070f4c0d` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `80f0b32fc91034f896985343e312b639b76b88d3` | `v1.33.0` → `80f0b32fc91034f896985343e312b639b76b88d3` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `73feffbd54d7f50eb69cdcdd91a2e21760885de6` | `v1.33.0` → `73feffbd54d7f50eb69cdcdd91a2e21760885de6` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `7bda0b04d0610165c402e0c395c77a0e36f080bc` | `v1.33.0` → `7bda0b04d0610165c402e0c395c77a0e36f080bc` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `223630daa3e20ee98e13bc4581fe9843ac640307` | `v1.33.0` → `223630daa3e20ee98e13bc4581fe9843ac640307` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `7ca5445e010cc0aeada7d8beb73eec11c66a4dce` | `v1.33.0` → `7ca5445e010cc0aeada7d8beb73eec11c66a4dce` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `bbf95bc5ee6aff73c0e893c93993797d85e9a10a` | `v1.33.0` → `bbf95bc5ee6aff73c0e893c93993797d85e9a10a` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `1853e1e6ac83499dd885e673ddaa3bfdf473fbf0` | `v1.33.0` → `1853e1e6ac83499dd885e673ddaa3bfdf473fbf0` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `d168b5e6d19a351078e6ec2b1d158a540cd7c88e` | `v1.33.0` → `d168b5e6d19a351078e6ec2b1d158a540cd7c88e` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `224411e139e56b36cbf2a124d3a90b5b06735c3f` | `v1.33.0` → `224411e139e56b36cbf2a124d3a90b5b06735c3f` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `bd7a37b456d0a8800c404c983b44f349a243fd24` | `v1.33.0` → `bd7a37b456d0a8800c404c983b44f349a243fd24` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `680c7028624aed38f9d81e59417d1af6182c91f2` | `v1.33.0` → `680c7028624aed38f9d81e59417d1af6182c91f2` | v1.33.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `76059ac02f59ac9b90ff907c240680e01cc19259` | `v1.33.0` → `76059ac02f59ac9b90ff907c240680e01cc19259` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `eff598627cdac4694e6a0dce68b701408dc27373` | `v1.33.0` → `eff598627cdac4694e6a0dce68b701408dc27373` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.33.0`.
- `atc-stack` `v1.33.0` peels to `680c7028624aed38f9d81e59417d1af6182c91f2`; `atc-service-core`
  `v1.33.0` peels to `224411e139e56b36cbf2a124d3a90b5b06735c3f`.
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
