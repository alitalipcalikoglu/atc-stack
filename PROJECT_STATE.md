# ATC-WEB Project State

Last source verification: 2026-12-31 (v1.51.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `cebd4f7639508e8a9cb75e1249adfdc06aa62b6c` | `v1.51.0` → `cebd4f7639508e8a9cb75e1249adfdc06aa62b6c` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `6fc020573134f756fe70552fd6cae9b56f2d63ff` | `v1.51.0` → `6fc020573134f756fe70552fd6cae9b56f2d63ff` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `01552903fd0ee01b6d20dc8bf8ca112f621c8a88` | `v1.51.0` → `01552903fd0ee01b6d20dc8bf8ca112f621c8a88` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `0c9c9dfa0eb3473b5b0eeb29ee68743cf9e3ddb3` | `v1.51.0` → `0c9c9dfa0eb3473b5b0eeb29ee68743cf9e3ddb3` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `e15f7deaa10b08d01737db1d0c837ee8bbc12a48` | `v1.51.0` → `e15f7deaa10b08d01737db1d0c837ee8bbc12a48` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `e064bcc5024becb0c2cb82da170b12813fc38792` | `v1.51.0` → `e064bcc5024becb0c2cb82da170b12813fc38792` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `502232d0636089c648d48b84986a6957343e92cd` | `v1.51.0` → `502232d0636089c648d48b84986a6957343e92cd` | HEAD at release |
| atc-gateway | HTTP service: public edge | `0875d9c8bca5b5d40400d897d3b451a9bf43daae` | `v1.51.0` → `0875d9c8bca5b5d40400d897d3b451a9bf43daae` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `c20b6968dd6e6a2fedd58319c511e1e481cda01b` | `v1.51.0` → `c20b6968dd6e6a2fedd58319c511e1e481cda01b` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `0a8b8b32c7c10d1ee8aab41324883910b761ee1b` | `v1.51.0` → `0a8b8b32c7c10d1ee8aab41324883910b761ee1b` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `1ccf1146e46daff14e758a37d85060cd31d9c39a` | `v1.51.0` → `1ccf1146e46daff14e758a37d85060cd31d9c39a` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `1b9e1c58246d16f1bc4fd0e4b12b422e1251dabc` | `v1.51.0` → `1b9e1c58246d16f1bc4fd0e4b12b422e1251dabc` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `4e7e5d627f1f3c54cfa3e5aa58a93785fe734562` | `v1.51.0` → `4e7e5d627f1f3c54cfa3e5aa58a93785fe734562` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `6d796b4f4a620d5755cb8b1888da73a73a70ab34` | `v1.51.0` → `6d796b4f4a620d5755cb8b1888da73a73a70ab34` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `40bd52b9e7526b16821bf986bda44a9e18a11c4d` | `v1.51.0` → `40bd52b9e7526b16821bf986bda44a9e18a11c4d` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `faa4a22bb1f3a789a2da825556df076f237048b2` | `v1.51.0` → `faa4a22bb1f3a789a2da825556df076f237048b2` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `2cf7343645b4706f92bbec482ce90808d33b3b09` | `v1.51.0` → `2cf7343645b4706f92bbec482ce90808d33b3b09` | HEAD at release |
| atc-service-core | Shared runtime package | `2cc03d7dc5f74ec29419530f697b3f0c46cab5a9` | `v1.51.0` → `2cc03d7dc5f74ec29419530f697b3f0c46cab5a9` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `5f059b396133b6ce1f1eb598902e2607ec0c5b25` | `v1.51.0` → `5f059b396133b6ce1f1eb598902e2607ec0c5b25` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `208207da572c40149e733f368e6ac685ec22a5ef` | `v1.51.0` → `208207da572c40149e733f368e6ac685ec22a5ef` | v1.51.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `49f403411fe1380a22bc8714dc8b1cbe5c2749f7` | `v1.51.0` → `49f403411fe1380a22bc8714dc8b1cbe5c2749f7` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `8cc7a458387878a6ca895db2970c74e15cf3700a` | `v1.51.0` → `8cc7a458387878a6ca895db2970c74e15cf3700a` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.51.0`.
- `atc-stack` `v1.51.0` peels to `208207da572c40149e733f368e6ac685ec22a5ef`; `atc-service-core`
  `v1.51.0` peels to `2cc03d7dc5f74ec29419530f697b3f0c46cab5a9`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with new console screens and an atc-backup fix; `docs/UPGRADE.md`
  ("Upgrading to 1.48") lists what changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 275 paths, 346 operations. Suite:
  838 operations.
- Generated TypeScript clients: 20/20, 838/838 operations, no regeneration drift.
- MCP: 838 operations classified, 193 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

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
clients, documentation and audit forwarding. All 346 API operations (275 `+server` endpoints) and 67 pages live in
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
