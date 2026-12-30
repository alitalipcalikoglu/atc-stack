# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.49.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `4f65ae901be433618ab892a443e686f4ea884a79` | `v1.49.0` → `4f65ae901be433618ab892a443e686f4ea884a79` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `bd195f4eb577c33089e12300418070bb94b8e614` | `v1.49.0` → `bd195f4eb577c33089e12300418070bb94b8e614` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `5930d3aead50662f385acc401e841b3ecf04197c` | `v1.49.0` → `5930d3aead50662f385acc401e841b3ecf04197c` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `5026b7caad334f83219f9642bd89f9287d47864a` | `v1.49.0` → `5026b7caad334f83219f9642bd89f9287d47864a` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `1b7c47d9ddb673ae5721cdcf4c2c323294377e65` | `v1.49.0` → `1b7c47d9ddb673ae5721cdcf4c2c323294377e65` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `4a272ff457d339265adcbaeb670684b25426e548` | `v1.49.0` → `4a272ff457d339265adcbaeb670684b25426e548` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `b34ffc3a4fc31a7b614d0d4c5fceedb79e496884` | `v1.49.0` → `b34ffc3a4fc31a7b614d0d4c5fceedb79e496884` | HEAD at release |
| atc-gateway | HTTP service: public edge | `f14d4e1399937499cbe60ac7c5e4bc6fefc54e89` | `v1.49.0` → `f14d4e1399937499cbe60ac7c5e4bc6fefc54e89` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `6c42e58e83cbf3db5f903e455fde31a730be84de` | `v1.49.0` → `6c42e58e83cbf3db5f903e455fde31a730be84de` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `f1e8a49550022ab8039bc3f74f61845ed5f647e7` | `v1.49.0` → `f1e8a49550022ab8039bc3f74f61845ed5f647e7` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `0a386eb8e4197190c23b7d89e6d0f487a7097a67` | `v1.49.0` → `0a386eb8e4197190c23b7d89e6d0f487a7097a67` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `f44e653642824f28a5519f782dd84e121338f02d` | `v1.49.0` → `f44e653642824f28a5519f782dd84e121338f02d` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `af6d9240e68b998124efcbbf65a85ac2a180da03` | `v1.49.0` → `af6d9240e68b998124efcbbf65a85ac2a180da03` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `163026fd58a8e4e2b12f1ba4b3cfae9e97d4c1cb` | `v1.49.0` → `163026fd58a8e4e2b12f1ba4b3cfae9e97d4c1cb` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `b5d79c3f9c1f9169cf358722547af89b2abe69da` | `v1.49.0` → `b5d79c3f9c1f9169cf358722547af89b2abe69da` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `7e8f6451f0054f4a8433315286b5a68a765b2501` | `v1.49.0` → `7e8f6451f0054f4a8433315286b5a68a765b2501` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `ee1e3a345622871084ac67fda6f6aa128d85bf43` | `v1.49.0` → `ee1e3a345622871084ac67fda6f6aa128d85bf43` | HEAD at release |
| atc-service-core | Shared runtime package | `80639fb2ef72651689b52ebe800ff4723f64e9be` | `v1.49.0` → `80639fb2ef72651689b52ebe800ff4723f64e9be` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `89f93dbf54b64aefa2c1bb793c24f068b39cc32e` | `v1.49.0` → `89f93dbf54b64aefa2c1bb793c24f068b39cc32e` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `a1d3c9ee5a19da4207e66f0deb54fc27ccea5c9b` | `v1.49.0` → `a1d3c9ee5a19da4207e66f0deb54fc27ccea5c9b` | v1.49.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `e7a4b7c71ee3bb9f4997590180beb15d335be8f0` | `v1.49.0` → `e7a4b7c71ee3bb9f4997590180beb15d335be8f0` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `8cf6e9ffd5388b0d28ad3bd06cd6546384c2bdcb` | `v1.49.0` → `8cf6e9ffd5388b0d28ad3bd06cd6546384c2bdcb` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.49.0`.
- `atc-stack` `v1.49.0` peels to `a1d3c9ee5a19da4207e66f0deb54fc27ccea5c9b`; `atc-service-core`
  `v1.49.0` peels to `80639fb2ef72651689b52ebe800ff4723f64e9be`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with new console screens and an atc-backup fix; `docs/UPGRADE.md`
  ("Upgrading to 1.48") lists what changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 274 paths, 345 operations. Suite:
  836 operations.
- Generated TypeScript clients: 20/20, 836/836 operations, no regeneration drift.
- MCP: 836 operations classified, 193 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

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
clients, documentation and audit forwarding. All 345 API operations (274 `+server` endpoints) and 67 pages live in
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
