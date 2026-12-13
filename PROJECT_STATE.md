# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.34.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `69e0dcb63735e7d71e2684e5a6a45bff7c9c5657` | `v1.34.0` → `69e0dcb63735e7d71e2684e5a6a45bff7c9c5657` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `3c83176fb09bf3fd53dedca56154c41f8623384f` | `v1.34.0` → `3c83176fb09bf3fd53dedca56154c41f8623384f` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `c5e8298eed14915077cb0aec1d43c178a78a8441` | `v1.34.0` → `c5e8298eed14915077cb0aec1d43c178a78a8441` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `5a8f0f8acc2473de6c572ae52a7827209884523a` | `v1.34.0` → `5a8f0f8acc2473de6c572ae52a7827209884523a` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `db4ea31b4cadf0475ff8cb3b14236f4ea9ed7b37` | `v1.34.0` → `db4ea31b4cadf0475ff8cb3b14236f4ea9ed7b37` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `55958895cd45f8b619590511a4cbf2780c6e66a6` | `v1.34.0` → `55958895cd45f8b619590511a4cbf2780c6e66a6` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `8587ed9ebc074bb4878f830e0445c7f225f5e5d9` | `v1.34.0` → `8587ed9ebc074bb4878f830e0445c7f225f5e5d9` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `d99582edd451ee2f34bd7d3d3365590ed4e49546` | `v1.34.0` → `d99582edd451ee2f34bd7d3d3365590ed4e49546` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `ac444cbec6c7a980b6ec1684dd713660cd39a60a` | `v1.34.0` → `ac444cbec6c7a980b6ec1684dd713660cd39a60a` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `3fe6ff696e659d16c3831bba48af8017b5da2143` | `v1.34.0` → `3fe6ff696e659d16c3831bba48af8017b5da2143` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `66f109a3a6cda9fc06bbc5daad338e8b724d7c11` | `v1.34.0` → `66f109a3a6cda9fc06bbc5daad338e8b724d7c11` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `78fed643c21edf0cf955abf78cecadd07aaad599` | `v1.34.0` → `78fed643c21edf0cf955abf78cecadd07aaad599` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `017a83fa2bdb1f490beda5a28562262624091db7` | `v1.34.0` → `017a83fa2bdb1f490beda5a28562262624091db7` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `d3468f643ccae464f7ecf686d6d340e7f82c44b0` | `v1.34.0` → `d3468f643ccae464f7ecf686d6d340e7f82c44b0` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `174579b622ddf29592755f86ebeb39c50c52b185` | `v1.34.0` → `174579b622ddf29592755f86ebeb39c50c52b185` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `7b561f792e5f8792d2be8273214a625e3dad6635` | `v1.34.0` → `7b561f792e5f8792d2be8273214a625e3dad6635` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `d0f62d98676895ce4aa3ab140058e208435b4aa0` | `v1.34.0` → `d0f62d98676895ce4aa3ab140058e208435b4aa0` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `bb6fd708f7cf95542c36c862a1c1b982d73a58fa` | `v1.34.0` → `bb6fd708f7cf95542c36c862a1c1b982d73a58fa` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `99e9cec98e81c8e067fcd16cb9ef6a910efdc2d1` | `v1.34.0` → `99e9cec98e81c8e067fcd16cb9ef6a910efdc2d1` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `eb48af47200d1f73525b76636b14b93f75467901` | `v1.34.0` → `eb48af47200d1f73525b76636b14b93f75467901` | v1.34.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `5d667ced42ff05d429d2681c00dfc0904ceb3ab0` | `v1.34.0` → `5d667ced42ff05d429d2681c00dfc0904ceb3ab0` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `796a604f11a81a225e77de2207fefe6c1908a343` | `v1.34.0` → `796a604f11a81a225e77de2207fefe6c1908a343` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.34.0`.
- `atc-stack` `v1.34.0` peels to `eb48af47200d1f73525b76636b14b93f75467901`; `atc-service-core`
  `v1.34.0` peels to `bb6fd708f7cf95542c36c862a1c1b982d73a58fa`.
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
