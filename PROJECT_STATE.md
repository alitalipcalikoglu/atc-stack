# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.46.0). A concise living handoff of the current state, not a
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
Every HTTP service keeps a `docs/READINESS.md` (dependencies, idempotency, failure modes).
The release column is immutable; development HEAD may advance. Stack's listed HEAD is the clean
baseline immediately before the commit that updates this file, so the commit containing the newest
state update is necessarily newer.

| Repository | Role | Verified development HEAD | Immutable current release | State / note |
|---|---|---|---|---|
| atc-audit | HTTP service: append-only audit log | `dbe3ff71ef723a90553bf3bdc1fc54e01c12b47e` | `v1.46.0` → `dbe3ff71ef723a90553bf3bdc1fc54e01c12b47e` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `d4bc5ea645eb77b14ac1bf65700063c29b34dff0` | `v1.46.0` → `d4bc5ea645eb77b14ac1bf65700063c29b34dff0` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `0b96d53c5cc945d81a49b494a0ce53b141a86f85` | `v1.46.0` → `0b96d53c5cc945d81a49b494a0ce53b141a86f85` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `a2052b9eaa0bcd799b4e583f494a65b89009d4b6` | `v1.46.0` → `a2052b9eaa0bcd799b4e583f494a65b89009d4b6` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `a11c364993edf1e1d15e70ac5a54c089365d9a22` | `v1.46.0` → `a11c364993edf1e1d15e70ac5a54c089365d9a22` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `33e0f4ce895574b0c82d5c0ca45b184bd46d2e3b` | `v1.46.0` → `33e0f4ce895574b0c82d5c0ca45b184bd46d2e3b` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `086a8206aef5c602ea6cb6c8a75811c3dbde6501` | `v1.46.0` → `086a8206aef5c602ea6cb6c8a75811c3dbde6501` | HEAD at release |
| atc-gateway | HTTP service: public edge | `3c13449a161be99dffdd98d9020aaf218bd70c99` | `v1.46.0` → `3c13449a161be99dffdd98d9020aaf218bd70c99` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `b2a8bb12975c25b0bf08143ebe7041a06215e0aa` | `v1.46.0` → `b2a8bb12975c25b0bf08143ebe7041a06215e0aa` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `323a767137c50066064f32cc42e9506163eb2e80` | `v1.46.0` → `323a767137c50066064f32cc42e9506163eb2e80` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `66a87f012009eb9d09f01be92983f0a274a64006` | `v1.46.0` → `66a87f012009eb9d09f01be92983f0a274a64006` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `857640885884cdb1ea241d9c538b47e56530e431` | `v1.46.0` → `857640885884cdb1ea241d9c538b47e56530e431` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `cb41fff471a827afafc6ccbb9b58f92aa5cffb19` | `v1.46.0` → `cb41fff471a827afafc6ccbb9b58f92aa5cffb19` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `7b344358384aae53b7ba72fb2181a9883c4cb5e3` | `v1.46.0` → `7b344358384aae53b7ba72fb2181a9883c4cb5e3` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `770ea3c98cf88ebb8000a4b596114b0030f71705` | `v1.46.0` → `770ea3c98cf88ebb8000a4b596114b0030f71705` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `7262c956d1a594f91bcf52e2e6cab237165a5fd6` | `v1.46.0` → `7262c956d1a594f91bcf52e2e6cab237165a5fd6` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `d08a1ccb07b4ddcbbab7dc1e357626c4739cad4a` | `v1.46.0` → `d08a1ccb07b4ddcbbab7dc1e357626c4739cad4a` | HEAD at release |
| atc-service-core | Shared runtime package | `66d70e3046eb0fda96768438d485dbc69afc2673` | `v1.46.0` → `66d70e3046eb0fda96768438d485dbc69afc2673` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `c8cbd43ea845174b726f5bb8d951f90d385b79a0` | `v1.46.0` → `c8cbd43ea845174b726f5bb8d951f90d385b79a0` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `b4f769db8bfe364dbdef285a82aca9cd2e500447` | `v1.46.0` → `b4f769db8bfe364dbdef285a82aca9cd2e500447` | v1.46.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `519833bbb0bf395d86a2af3150213ee4b9ddde54` | `v1.46.0` → `519833bbb0bf395d86a2af3150213ee4b9ddde54` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `f9ae16f5dffa42b6901ae56a06439ac080161e6d` | `v1.46.0` → `f9ae16f5dffa42b6901ae56a06439ac080161e6d` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.46.0`.
- `atc-stack` `v1.46.0` peels to `b4f769db8bfe364dbdef285a82aca9cd2e500447`; `atc-service-core`
  `v1.46.0` peels to `66d70e3046eb0fda96768438d485dbc69afc2673`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with the v1.45 money and data fixes; `docs/UPGRADE.md` lists what
  changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 262 paths, 333 operations. Suite:
  824 operations.
- Generated TypeScript clients: 20/20, 824/824 operations, no regeneration drift.
- MCP: 824 operations classified, 193 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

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
clients, documentation and audit forwarding. All 333 API operations (262 `+server` endpoints) and 63 pages live in
`src/routes/`. The service worker caches only its own static assets and owns only its own
`atc-console-static-` caches; SvelteKit version polling is off. CSRF is the required
`X-Console-Request` header on every API mutation (login/TOTP: JSON only); SvelteKit's origin check
is disabled. Navigation is a left sidebar that becomes an off-canvas drawer below
900 px, with the signed-in user and sign-out at its bottom. Stack rebuilds the Console at every
`setup` and starts it through `server.mjs`.

Excluded by design: Fastify, a separate SPA or BFF, a custom router, `adapter-static`, a generic
downstream proxy, and extra controller/service/repository layering.

## Known debt

A full review of all 22 repositories on 2026-12-30 found defects. The money and data group is fixed
on `main` (v1.45); identity and access, availability, console and core groups are still open and
planned as v1.46 to v1.49.

## Operational constraints

- No GitHub workflow files. Validation, tagging and release checks stay local.
- Preserve server-side credentials, opaque sessions, schema compatibility, streaming, graceful
  shutdown, native TLS/proxy semantics and PM2 readiness/shutdown contracts.
- Never create, move or delete tags without an explicit release.

## Next controlled stage

Release v1.45, then v1.46 (identity and access).

## Update checklist

1. Verify all 22 repositories: branch, remote, HEAD, clean tree.
2. Update the repository table, the current release and the contract counts from source.
3. Record decisions and debt; remove debt only with validated evidence.
4. Validate affected repositories locally, inspect the diff, then commit focused changes.
