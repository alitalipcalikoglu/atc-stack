# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.38.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `9bdb8d3e5f59eb8d7ce9e713a428ddd281cc7037` | `v1.38.0` → `9bdb8d3e5f59eb8d7ce9e713a428ddd281cc7037` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `2b2bbc1e67f5dd62361386d4089ecd671d998f85` | `v1.38.0` → `2b2bbc1e67f5dd62361386d4089ecd671d998f85` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `2d0da5c97756a29256c0146ec5144ed021a1d2c9` | `v1.38.0` → `2d0da5c97756a29256c0146ec5144ed021a1d2c9` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `214dfbe14782dde4159a0d66bfe11c7fb37191bd` | `v1.38.0` → `214dfbe14782dde4159a0d66bfe11c7fb37191bd` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `5e254e7b87528d9c1d5118aa76bd5c522f2a0827` | `v1.38.0` → `5e254e7b87528d9c1d5118aa76bd5c522f2a0827` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `a071c16b3b21d866dfdbfc304152dbdd88a133da` | `v1.38.0` → `a071c16b3b21d866dfdbfc304152dbdd88a133da` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `60058b8ee5fa8511649b0513edceb2f8bfe099a6` | `v1.38.0` → `60058b8ee5fa8511649b0513edceb2f8bfe099a6` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `d050b5a1d363f0d13d29acbeb5ec126304deebbb` | `v1.38.0` → `d050b5a1d363f0d13d29acbeb5ec126304deebbb` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `0bc2e529fe50f29e9c661f79d8cb816a0d20d746` | `v1.38.0` → `0bc2e529fe50f29e9c661f79d8cb816a0d20d746` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `6cefb8dfb0175d94998b07c75a59a3b446d72fa7` | `v1.38.0` → `6cefb8dfb0175d94998b07c75a59a3b446d72fa7` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `e285b9f6087a887e3b4ca0ac4e02633918214eda` | `v1.38.0` → `e285b9f6087a887e3b4ca0ac4e02633918214eda` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `90dc6a5fb94f4d1e844daead6a8bae6e38ec4bb5` | `v1.38.0` → `90dc6a5fb94f4d1e844daead6a8bae6e38ec4bb5` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `417a048262414c184dbd195834a1a0f25cb784d0` | `v1.38.0` → `417a048262414c184dbd195834a1a0f25cb784d0` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `19b82bef70cc92e3452e7bedfa8cd3df3e89ea1c` | `v1.38.0` → `19b82bef70cc92e3452e7bedfa8cd3df3e89ea1c` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `9a7cc7f2df4fdd0b723f976fbf519ec5932ed809` | `v1.38.0` → `9a7cc7f2df4fdd0b723f976fbf519ec5932ed809` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `593e309c012a4f61f2f93286fc981790ffece774` | `v1.38.0` → `593e309c012a4f61f2f93286fc981790ffece774` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `7756607d0151e62d16f2a860931de4e587891576` | `v1.38.0` → `7756607d0151e62d16f2a860931de4e587891576` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `abab1b094f089e55edbd4d801b0b32e0dcbd2912` | `v1.38.0` → `abab1b094f089e55edbd4d801b0b32e0dcbd2912` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `e4f44ab3c0fe61e4ec915e3177920932ca606e5d` | `v1.38.0` → `e4f44ab3c0fe61e4ec915e3177920932ca606e5d` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `196154e7dfcdc071c898ff93c6eccbbd0e30b213` | `v1.38.0` → `196154e7dfcdc071c898ff93c6eccbbd0e30b213` | v1.38.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `882082d4188d9229ed967a0ce19410b0344984bf` | `v1.38.0` → `882082d4188d9229ed967a0ce19410b0344984bf` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `e84da3e55452a5df24bc0bea13cce4010fa39509` | `v1.38.0` → `e84da3e55452a5df24bc0bea13cce4010fa39509` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.38.0`.
- `atc-stack` `v1.38.0` peels to `196154e7dfcdc071c898ff93c6eccbbd0e30b213`; `atc-service-core`
  `v1.38.0` peels to `abab1b094f089e55edbd4d801b0b32e0dcbd2912`.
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
