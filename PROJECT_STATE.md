# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.45.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `20bdb9f31702f3b961cbe5e11f8a795bc0a2fe16` | `v1.45.0` → `20bdb9f31702f3b961cbe5e11f8a795bc0a2fe16` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `c1071a042609a4f3f3ce2fe0efc1ac7dd27ee6a9` | `v1.45.0` → `c1071a042609a4f3f3ce2fe0efc1ac7dd27ee6a9` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `15662acf3114ada845a6d3456451b959513ee366` | `v1.45.0` → `15662acf3114ada845a6d3456451b959513ee366` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `12717de244764ed49a57ba9930c103740469d769` | `v1.45.0` → `12717de244764ed49a57ba9930c103740469d769` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `03446f8d1a281ac5d5d502624999f4cce5a01169` | `v1.45.0` → `03446f8d1a281ac5d5d502624999f4cce5a01169` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `a47425fb43c249b793e8e7402250d74655aaf596` | `v1.45.0` → `a47425fb43c249b793e8e7402250d74655aaf596` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `fa7868ee50d91351ac91231a1346e69aec3c8c15` | `v1.45.0` → `fa7868ee50d91351ac91231a1346e69aec3c8c15` | HEAD at release |
| atc-gateway | HTTP service: public edge | `07b1c38a3186a21f30634639863f11b363917652` | `v1.45.0` → `07b1c38a3186a21f30634639863f11b363917652` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `0963f60121105aeced648b9d09e6351d37ccff7a` | `v1.45.0` → `0963f60121105aeced648b9d09e6351d37ccff7a` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `58ee61942b4c677c8d0782dbcc6b2137f80afb15` | `v1.45.0` → `58ee61942b4c677c8d0782dbcc6b2137f80afb15` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `241e3359d1f0e3da16b6028b7b16d5444f8d0c7c` | `v1.45.0` → `241e3359d1f0e3da16b6028b7b16d5444f8d0c7c` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `c388bfb647d8404963826a6b5322722f1072f44b` | `v1.45.0` → `c388bfb647d8404963826a6b5322722f1072f44b` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `e5ceb22d2c707f5c8667c1b5ff951810547dacba` | `v1.45.0` → `e5ceb22d2c707f5c8667c1b5ff951810547dacba` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `a22bdfa71537f20b9bbcd818f2fe113ee85e686d` | `v1.45.0` → `a22bdfa71537f20b9bbcd818f2fe113ee85e686d` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `de0c949c9b66dc2e253f022433a312abe89e6206` | `v1.45.0` → `de0c949c9b66dc2e253f022433a312abe89e6206` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `078f7eb32a25b38bf28992690b9a98754d8e853f` | `v1.45.0` → `078f7eb32a25b38bf28992690b9a98754d8e853f` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `ee09560970e04c46201695857d14cfabb9c97d72` | `v1.45.0` → `ee09560970e04c46201695857d14cfabb9c97d72` | HEAD at release |
| atc-service-core | Shared runtime package | `94d0f60389c0dd545062d1690fc4ec604a0c0c54` | `v1.45.0` → `94d0f60389c0dd545062d1690fc4ec604a0c0c54` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `4f7a0fad0ef5b20bbd7fef3dc04317b4af05a45c` | `v1.45.0` → `4f7a0fad0ef5b20bbd7fef3dc04317b4af05a45c` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `7eac12ed17e91ca5edbbb81c6ffb6470cfb43201` | `v1.45.0` → `7eac12ed17e91ca5edbbb81c6ffb6470cfb43201` | v1.45.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `a034fe62eedd02f657082c43cfff9eb07ec7e0d5` | `v1.45.0` → `a034fe62eedd02f657082c43cfff9eb07ec7e0d5` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `14cda3cd6b3d6cb8a2a7b3b751cc999f25061af9` | `v1.45.0` → `14cda3cd6b3d6cb8a2a7b3b751cc999f25061af9` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.45.0`.
- `atc-stack` `v1.45.0` peels to `7eac12ed17e91ca5edbbb81c6ffb6470cfb43201`; `atc-service-core`
  `v1.45.0` peels to `94d0f60389c0dd545062d1690fc4ec604a0c0c54`.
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
