# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.44.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `269e762018819d82cdb465299d3c240ee8065cf5` | `v1.44.0` → `e19b2e897fb9d833db89ab863896ba18b7f464f4` | Unreleased changes on main |
| atc-auth | HTTP service: identity and tokens | `1f52dc9e463ae48e57257645184ab7a4a4ddfccf` | `v1.44.0` → `110116c4078f33d3e6620b506cc516b6d602cd5d` | Unreleased changes on main |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `5e95565b4ae82462d50b4ae6e6b86e17d9643e61` | `v1.44.0` → `100a716cba3371e92cbcba03d7a1775bb708e8bd` | Unreleased changes on main |
| atc-console | HTTP service: administration UI/API | `ca00af73f09e37cf8267362259e614255c06ee9d` | `v1.44.0` → `a9903c18a06f95d4de290369d77b59377e10f6ec` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `b5715a024fc0c26157ebd05b8eb4ced2a36fdf8f` | `v1.44.0` → `f8b55fae739dfe6911937db76c3288ef1f5ce924` | Unreleased changes on main |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `76d798a8f2203fcb8620c50ec5d17319aa24e2bc` | `v1.44.0` → `96ac5824823fc4493e64d534f8a2c812056c0a7c` | Unreleased changes on main |
| atc-flags | HTTP service: feature flags/settings | `057d0119168918caeb6720a9f3e84a93c0177498` | `v1.44.0` → `012cd9ff113cee34a63822bffd1407175ad8eaf4` | Unreleased changes on main |
| atc-gateway | HTTP service: public edge | `b960cbd5662b8b5163eb4a8368b24b14da4cf1ba` | `v1.44.0` → `edf5115a078c14eb1786c9096cf4edb17dec24e1` | Unreleased changes on main |
| atc-geo | HTTP service: geolocation/reference data | `bf4666f4fc9ef88c1e9e608a40a3354cbe517f42` | `v1.44.0` → `ab414608a486cc734c5b81a0ac9af95e695679bb` | Unreleased changes on main |
| atc-media | HTTP service: uploads and delivery | `7878b9447a57dab50b4bac20baaa78ef2b5e1359` | `v1.44.0` → `571529d8088f401daaf3ca9d0b6e6b444f001b25` | Unreleased changes on main |
| atc-notify | HTTP service: queued notifications | `f5583f76c6f1064decd10dca27f5c857df3223e2` | `v1.44.0` → `6a7da64b28afd34a4095e5523ab68158a98883a7` | Unreleased changes on main |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `c9b3977d12f87f5c5ebde1f05c1d8e7b85634b69` | `v1.44.0` → `7f16f5e3ebdc5cc283190b160fcd82c9ae0c81b9` | Unreleased changes on main |
| atc-queue | HTTP service: durable task queue | `2be711c2bc352417438c362d866e43e68823a4e8` | `v1.44.0` → `6026253165abdce38b7d24252f416cc929cac52b` | Unreleased changes on main |
| atc-ratelimit | HTTP service: policies and quotas | `8357221d26f4cf790cd142a052a5a90ecf6c83b7` | `v1.44.0` → `1e935cc9e19752d1856271f37789a65194849da3` | Unreleased changes on main |
| atc-render | HTTP service: HTML/PDF rendering from templates | `1edab6209577bc186d1cf633794d8b0cea976a9b` | `v1.44.0` → `3e673124ce8ece98db8f2bf4bd95c3655f90c72a` | Unreleased changes on main |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `b5c9eff76948f1f3097a764d06a075783e090e7d` | `v1.44.0` → `f1b00dcc3b943ea87cbf289073e1921e5f953a40` | Unreleased changes on main |
| atc-search | HTTP service: SQLite FTS search | `625f554155980ae0dc4f8404875ae8150eeee2fe` | `v1.44.0` → `fbc4eda02e0de1c70571bb3f73aca5d3fb90f217` | Unreleased changes on main |
| atc-service-core | Shared runtime package | `99f8d8eeeb94d9c059ced2e6731d49080a8a41da` | `v1.44.0` → `d3fa03a3bbec40c14a0db8e68e41e3c30e733a70` | Unreleased changes on main |
| atc-shortlink | HTTP service: short links and QR | `549d34e082279e8b66dda313050a2fcfd8811a1c` | `v1.44.0` → `4471427ee40bb3eb3e1798a939a8e06506263b99` | Unreleased changes on main |
| atc-stack | Installer/orchestrator/release management | `b7a07f8146928b88fb9fa407bcb63bf20a493f47` | `v1.44.0` → `ad7802d6173d1f17d111adc418f912a3f1b47af4` | v1.44.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `ee4cb2bc7f82cd89c8bc931c39e906d592876e16` | `v1.44.0` → `fe98fe417861b3f9c54401ab8365cb83a568b973` | Unreleased changes on main |
| atc-webhook-out | HTTP service: durable outbound webhooks | `aeb5e59c2ebb583e6345cf72b64d2695030cb8eb` | `v1.44.0` → `0b353136b9b15e700d253a54d9f49619c8a86791` | Unreleased changes on main |

## Current release

- Supported release: all 22 repositories at `v1.44.0`.
- `atc-stack` `v1.44.0` peels to `ad7802d6173d1f17d111adc418f912a3f1b47af4`; `atc-service-core`
  `v1.44.0` peels to `d3fa03a3bbec40c14a0db8e68e41e3c30e733a70`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with the v1.45 money and data fixes; `docs/UPGRADE.md` lists what
  changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 262 paths, 333 operations. Suite:
  823 operations.
- Generated TypeScript clients: 20/20, 823/823 operations, no regeneration drift.
- MCP: 823 operations classified, 196 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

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
