# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.35.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `0b7d0cb33afcd014aa241133f96b6f96499eb092` | `v1.35.0` → `0b7d0cb33afcd014aa241133f96b6f96499eb092` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `c1296566eaa551a39128342c54cb80ad82d51443` | `v1.35.0` → `c1296566eaa551a39128342c54cb80ad82d51443` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `fa5e1f142e0d22418d3aff829085120dfeb64e9e` | `v1.35.0` → `fa5e1f142e0d22418d3aff829085120dfeb64e9e` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `822c379c0e8b647a171a71d514e404921cdd6c7d` | `v1.35.0` → `822c379c0e8b647a171a71d514e404921cdd6c7d` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `01f82553fb358bcc3e8374048ccc3d941f1d3dc4` | `v1.35.0` → `01f82553fb358bcc3e8374048ccc3d941f1d3dc4` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `20cf33da7e9db3e6b2fb25f480e4c41540516fc0` | `v1.35.0` → `20cf33da7e9db3e6b2fb25f480e4c41540516fc0` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `8cca0a76ff801f19d2f51f219ded49913a003577` | `v1.35.0` → `8cca0a76ff801f19d2f51f219ded49913a003577` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `6d442dac1983f90fba83a44e9a75e455846b6680` | `v1.35.0` → `6d442dac1983f90fba83a44e9a75e455846b6680` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `0e4617bdf8199a54cb1dc42c4bd6326eace97a13` | `v1.35.0` → `0e4617bdf8199a54cb1dc42c4bd6326eace97a13` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `e86127baf57dc9d743e69b0b63ef4be0eb6faed7` | `v1.35.0` → `e86127baf57dc9d743e69b0b63ef4be0eb6faed7` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `ad2a04cfdbe41c496daabc046a5b4769776543d0` | `v1.35.0` → `ad2a04cfdbe41c496daabc046a5b4769776543d0` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `de1bec4cc0c252e6bf5a1bc48d0e93f80e56d1c1` | `v1.35.0` → `de1bec4cc0c252e6bf5a1bc48d0e93f80e56d1c1` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `f6407ce882a28f7788c255a87581a1c036255862` | `v1.35.0` → `f6407ce882a28f7788c255a87581a1c036255862` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `4ed95bd4a47bd6278b57b5e311c7a0f3b0d686c2` | `v1.35.0` → `4ed95bd4a47bd6278b57b5e311c7a0f3b0d686c2` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `973ba47060a7096d6656238c9510aac7f93b68ad` | `v1.35.0` → `973ba47060a7096d6656238c9510aac7f93b68ad` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `b0c136cc23328371a25f5ad5fb74fb45e1544c1f` | `v1.35.0` → `b0c136cc23328371a25f5ad5fb74fb45e1544c1f` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `c7bd11c3f9f1f52433d8a4454ad5795560211fbf` | `v1.35.0` → `c7bd11c3f9f1f52433d8a4454ad5795560211fbf` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `53f96e31517a928473f17d1ec02d1723a8bc26d3` | `v1.35.0` → `53f96e31517a928473f17d1ec02d1723a8bc26d3` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `99a5b25bfeb7f2122c8773dcd31bf264aade6332` | `v1.35.0` → `99a5b25bfeb7f2122c8773dcd31bf264aade6332` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `4b989e9a557e78676f843c2055d8dff7d1bb1477` | `v1.35.0` → `4b989e9a557e78676f843c2055d8dff7d1bb1477` | v1.35.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `19c0104fa28c59e15a2b57c0608602e6058cce7c` | `v1.35.0` → `19c0104fa28c59e15a2b57c0608602e6058cce7c` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `a8790314c7d79f5575bb783a5f222b828ba183b8` | `v1.35.0` → `a8790314c7d79f5575bb783a5f222b828ba183b8` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.35.0`.
- `atc-stack` `v1.35.0` peels to `4b989e9a557e78676f843c2055d8dff7d1bb1477`; `atc-service-core`
  `v1.35.0` peels to `53f96e31517a928473f17d1ec02d1723a8bc26d3`.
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
