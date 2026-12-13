# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.36.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `cf21edc4e5d376d3fcc595d964eab16eda09d893` | `v1.36.0` → `cf21edc4e5d376d3fcc595d964eab16eda09d893` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `876ce9916b89042013e8d624b8c0ba22ba074f91` | `v1.36.0` → `876ce9916b89042013e8d624b8c0ba22ba074f91` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `3ae25000d7b3ca1749a26ca13102e3abfae3c6cb` | `v1.36.0` → `3ae25000d7b3ca1749a26ca13102e3abfae3c6cb` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `ebe11a3a27af2495975a5847ab9df7f26b820870` | `v1.36.0` → `ebe11a3a27af2495975a5847ab9df7f26b820870` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `8a8459dfcac50d2273afdc8fbfdbe5029d7ae47d` | `v1.36.0` → `8a8459dfcac50d2273afdc8fbfdbe5029d7ae47d` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `e7b171890f18b174764af50f9c520af972d37bbc` | `v1.36.0` → `e7b171890f18b174764af50f9c520af972d37bbc` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `36269e6f7badc66a06d66314b1c2bfba5862e526` | `v1.36.0` → `36269e6f7badc66a06d66314b1c2bfba5862e526` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `7b55d7c864e31ad7e50bda9e1cb5bb171f5be871` | `v1.36.0` → `7b55d7c864e31ad7e50bda9e1cb5bb171f5be871` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `41f9790a1866d7d934116e7a0f82542e7d8db66b` | `v1.36.0` → `41f9790a1866d7d934116e7a0f82542e7d8db66b` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `c812a8402fce494bf16ea987907336895fb40e62` | `v1.36.0` → `c812a8402fce494bf16ea987907336895fb40e62` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `d87ef3d325d7982cfa87cb55f5caa83a33e0ba61` | `v1.36.0` → `d87ef3d325d7982cfa87cb55f5caa83a33e0ba61` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `2cdb39e5fc07e753587ae3e764f622c7b7596a86` | `v1.36.0` → `2cdb39e5fc07e753587ae3e764f622c7b7596a86` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `ac4d4cf6b46cad8c8c6f201b1bd3f24e6d960877` | `v1.36.0` → `ac4d4cf6b46cad8c8c6f201b1bd3f24e6d960877` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `5aa4286c012ee8f398fece5097efcdaa3ae15bd7` | `v1.36.0` → `5aa4286c012ee8f398fece5097efcdaa3ae15bd7` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `fcc8e7d5ef2c17c7ae85448ae88c9456bf313892` | `v1.36.0` → `fcc8e7d5ef2c17c7ae85448ae88c9456bf313892` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `c56d44f00343c9f5be2bb527645a1a32c15e92e5` | `v1.36.0` → `c56d44f00343c9f5be2bb527645a1a32c15e92e5` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `2ba6cafc7e0e4daba670a4d60815c713864c6432` | `v1.36.0` → `2ba6cafc7e0e4daba670a4d60815c713864c6432` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `1b1f08ca880093124a55542d81635bc5f07fadfb` | `v1.36.0` → `1b1f08ca880093124a55542d81635bc5f07fadfb` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `9a30ad4f802c0895523bdccc5c1200854f52a56e` | `v1.36.0` → `9a30ad4f802c0895523bdccc5c1200854f52a56e` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `f9f3c7c450c6c16d1b21acefab90fe6d456fe16a` | `v1.36.0` → `f9f3c7c450c6c16d1b21acefab90fe6d456fe16a` | v1.36.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `8d0d4c88ee6372345282a8a8c47f882105144f73` | `v1.36.0` → `8d0d4c88ee6372345282a8a8c47f882105144f73` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `b7bebc4ede317caa4b2868901e5a7ada668152d9` | `v1.36.0` → `b7bebc4ede317caa4b2868901e5a7ada668152d9` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.36.0`.
- `atc-stack` `v1.36.0` peels to `f9f3c7c450c6c16d1b21acefab90fe6d456fe16a`; `atc-service-core`
  `v1.36.0` peels to `1b1f08ca880093124a55542d81635bc5f07fadfb`.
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
