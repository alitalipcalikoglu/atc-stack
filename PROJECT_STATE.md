# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.39.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `08c0b04e6a600012f9db2dd7fa5dafe004545242` | `v1.39.0` → `08c0b04e6a600012f9db2dd7fa5dafe004545242` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `beec521a4d0bce0fdbc84a09a0c3b69506111ad5` | `v1.39.0` → `beec521a4d0bce0fdbc84a09a0c3b69506111ad5` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `cbc167e2bf736333fd7d32b3eb6e07b6676ae0d7` | `v1.39.0` → `cbc167e2bf736333fd7d32b3eb6e07b6676ae0d7` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `5094a96f4845b7cf275298e976ed5401dafffcd4` | `v1.39.0` → `5094a96f4845b7cf275298e976ed5401dafffcd4` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `c531bbae488be18b287987212e90062632a662e8` | `v1.39.0` → `c531bbae488be18b287987212e90062632a662e8` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `d633d1fa460c88d5bcf0d295266d23db1a08b548` | `v1.39.0` → `d633d1fa460c88d5bcf0d295266d23db1a08b548` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `ac65117eeaa2a3bff1d324cc3eaeb63908fc19fb` | `v1.39.0` → `ac65117eeaa2a3bff1d324cc3eaeb63908fc19fb` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `df962bc2fbb1335eadd85ea34703453e1e4c0637` | `v1.39.0` → `df962bc2fbb1335eadd85ea34703453e1e4c0637` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `2750f5c876ad1735bb3f7e113561fea8495ab60a` | `v1.39.0` → `2750f5c876ad1735bb3f7e113561fea8495ab60a` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `092e45813b323f2aa0bc57f8e823e694687d7f48` | `v1.39.0` → `092e45813b323f2aa0bc57f8e823e694687d7f48` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `9c42902947d389fc78c13d2198d05b5265318772` | `v1.39.0` → `9c42902947d389fc78c13d2198d05b5265318772` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `0563c254c26ea6c4e93c490b6d1b5d5823aa7f46` | `v1.39.0` → `0563c254c26ea6c4e93c490b6d1b5d5823aa7f46` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `f27298c9826da2dd98d2179fea32a0e9697bc1bb` | `v1.39.0` → `f27298c9826da2dd98d2179fea32a0e9697bc1bb` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `43add75ffa605209032aad29a392911426686bd9` | `v1.39.0` → `43add75ffa605209032aad29a392911426686bd9` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `94be52ead957e3a5cd705d8dc28f1fedf4ea2589` | `v1.39.0` → `94be52ead957e3a5cd705d8dc28f1fedf4ea2589` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `cd0ec63af754e888c4a988423995f44e514b026e` | `v1.39.0` → `cd0ec63af754e888c4a988423995f44e514b026e` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `9d51bab7707c7be39d6959cd02bfa89ff8a414b1` | `v1.39.0` → `9d51bab7707c7be39d6959cd02bfa89ff8a414b1` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `82c47e4192acfdafba67052975209f2e2ed7bf02` | `v1.39.0` → `82c47e4192acfdafba67052975209f2e2ed7bf02` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `8430bf396198ea81b5331f00d16b9041a35b4e42` | `v1.39.0` → `8430bf396198ea81b5331f00d16b9041a35b4e42` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `21f4e8af0ed4a30671c2542d92edc4a78b9a6741` | `v1.39.0` → `21f4e8af0ed4a30671c2542d92edc4a78b9a6741` | v1.39.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `b58969c82eeee5e38ee1654ceec6d2bbf0ca60e9` | `v1.39.0` → `b58969c82eeee5e38ee1654ceec6d2bbf0ca60e9` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `118ff339b18148f20cff5957bdb9c1ac4d288a8e` | `v1.39.0` → `118ff339b18148f20cff5957bdb9c1ac4d288a8e` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.39.0`.
- `atc-stack` `v1.39.0` peels to `21f4e8af0ed4a30671c2542d92edc4a78b9a6741`; `atc-service-core`
  `v1.39.0` peels to `82c47e4192acfdafba67052975209f2e2ed7bf02`.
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
