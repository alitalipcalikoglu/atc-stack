# ATC-WEB Project State

Last source verification: 2026-12-14 (v1.44.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `e19b2e897fb9d833db89ab863896ba18b7f464f4` | `v1.44.0` → `e19b2e897fb9d833db89ab863896ba18b7f464f4` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `110116c4078f33d3e6620b506cc516b6d602cd5d` | `v1.44.0` → `110116c4078f33d3e6620b506cc516b6d602cd5d` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `100a716cba3371e92cbcba03d7a1775bb708e8bd` | `v1.44.0` → `100a716cba3371e92cbcba03d7a1775bb708e8bd` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `a9903c18a06f95d4de290369d77b59377e10f6ec` | `v1.44.0` → `a9903c18a06f95d4de290369d77b59377e10f6ec` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `f8b55fae739dfe6911937db76c3288ef1f5ce924` | `v1.44.0` → `f8b55fae739dfe6911937db76c3288ef1f5ce924` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `96ac5824823fc4493e64d534f8a2c812056c0a7c` | `v1.44.0` → `96ac5824823fc4493e64d534f8a2c812056c0a7c` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `012cd9ff113cee34a63822bffd1407175ad8eaf4` | `v1.44.0` → `012cd9ff113cee34a63822bffd1407175ad8eaf4` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `edf5115a078c14eb1786c9096cf4edb17dec24e1` | `v1.44.0` → `edf5115a078c14eb1786c9096cf4edb17dec24e1` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `ab414608a486cc734c5b81a0ac9af95e695679bb` | `v1.44.0` → `ab414608a486cc734c5b81a0ac9af95e695679bb` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `571529d8088f401daaf3ca9d0b6e6b444f001b25` | `v1.44.0` → `571529d8088f401daaf3ca9d0b6e6b444f001b25` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `6a7da64b28afd34a4095e5523ab68158a98883a7` | `v1.44.0` → `6a7da64b28afd34a4095e5523ab68158a98883a7` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `7f16f5e3ebdc5cc283190b160fcd82c9ae0c81b9` | `v1.44.0` → `7f16f5e3ebdc5cc283190b160fcd82c9ae0c81b9` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `6026253165abdce38b7d24252f416cc929cac52b` | `v1.44.0` → `6026253165abdce38b7d24252f416cc929cac52b` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `1e935cc9e19752d1856271f37789a65194849da3` | `v1.44.0` → `1e935cc9e19752d1856271f37789a65194849da3` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `3e673124ce8ece98db8f2bf4bd95c3655f90c72a` | `v1.44.0` → `3e673124ce8ece98db8f2bf4bd95c3655f90c72a` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `f1b00dcc3b943ea87cbf289073e1921e5f953a40` | `v1.44.0` → `f1b00dcc3b943ea87cbf289073e1921e5f953a40` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `fbc4eda02e0de1c70571bb3f73aca5d3fb90f217` | `v1.44.0` → `fbc4eda02e0de1c70571bb3f73aca5d3fb90f217` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `d3fa03a3bbec40c14a0db8e68e41e3c30e733a70` | `v1.44.0` → `d3fa03a3bbec40c14a0db8e68e41e3c30e733a70` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `4471427ee40bb3eb3e1798a939a8e06506263b99` | `v1.44.0` → `4471427ee40bb3eb3e1798a939a8e06506263b99` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `ad7802d6173d1f17d111adc418f912a3f1b47af4` | `v1.44.0` → `ad7802d6173d1f17d111adc418f912a3f1b47af4` | v1.44.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `fe98fe417861b3f9c54401ab8365cb83a568b973` | `v1.44.0` → `fe98fe417861b3f9c54401ab8365cb83a568b973` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `0b353136b9b15e700d253a54d9f49619c8a86791` | `v1.44.0` → `0b353136b9b15e700d253a54d9f49619c8a86791` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.44.0`.
- `atc-stack` `v1.44.0` peels to `ad7802d6173d1f17d111adc418f912a3f1b47af4`; `atc-service-core`
  `v1.44.0` peels to `d3fa03a3bbec40c14a0db8e68e41e3c30e733a70`.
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
