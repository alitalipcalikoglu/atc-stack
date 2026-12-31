# ATC-WEB Project State

Last source verification: 2026-12-31 (v1.50.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `bc91ce02cb4afa481b9eb7fa48b013fa91a5f4e6` | `v1.50.0` → `bc91ce02cb4afa481b9eb7fa48b013fa91a5f4e6` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `c23834842a27c12646925a410db4ec5dc5f62772` | `v1.50.0` → `c23834842a27c12646925a410db4ec5dc5f62772` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `e43091cbe371956f89219f781c6e8f84a9c611bd` | `v1.50.0` → `e43091cbe371956f89219f781c6e8f84a9c611bd` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `a46a5fe98bda7fe6715e721fb99bacfe18712c55` | `v1.50.0` → `a46a5fe98bda7fe6715e721fb99bacfe18712c55` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `7ef1ce14c70980b230767b53c55c11131b809970` | `v1.50.0` → `7ef1ce14c70980b230767b53c55c11131b809970` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `6e4f4928f48b249a288ba4f972383fada22c3fb3` | `v1.50.0` → `6e4f4928f48b249a288ba4f972383fada22c3fb3` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `439e1b1c7d36398c3b0d03728418e8cc64d73fe1` | `v1.50.0` → `439e1b1c7d36398c3b0d03728418e8cc64d73fe1` | HEAD at release |
| atc-gateway | HTTP service: public edge | `a9d460ca93b2d1d2f2f9f297020ef08d7a4f4421` | `v1.50.0` → `a9d460ca93b2d1d2f2f9f297020ef08d7a4f4421` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `35bfb18c818db917be795ef6d076e0cb9c836e9e` | `v1.50.0` → `35bfb18c818db917be795ef6d076e0cb9c836e9e` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `61d8a3cd1ec878d462991b962174f1c28ec8ad74` | `v1.50.0` → `61d8a3cd1ec878d462991b962174f1c28ec8ad74` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `5bdcc400603f89ff1d4425e70cd5bddcbc33dcda` | `v1.50.0` → `5bdcc400603f89ff1d4425e70cd5bddcbc33dcda` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `460c59e3aab483b4774bc5f766d9ddede48a851b` | `v1.50.0` → `460c59e3aab483b4774bc5f766d9ddede48a851b` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `4ab9ed566157340c1dec22855d3bf66ea659f7f7` | `v1.50.0` → `4ab9ed566157340c1dec22855d3bf66ea659f7f7` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `c527f28f5aa4b6ab7006f5a7b0892316181fd179` | `v1.50.0` → `c527f28f5aa4b6ab7006f5a7b0892316181fd179` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `51a5b3d1ee83151d15cdac291376e640185b44bf` | `v1.50.0` → `51a5b3d1ee83151d15cdac291376e640185b44bf` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `59204e3f5f58543ab6b3ce02ba9a5db55cdc4d16` | `v1.50.0` → `59204e3f5f58543ab6b3ce02ba9a5db55cdc4d16` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `026ea93a1eab2ce51f70993878aec126f1a67c58` | `v1.50.0` → `026ea93a1eab2ce51f70993878aec126f1a67c58` | HEAD at release |
| atc-service-core | Shared runtime package | `3e1a7583d5c7324f7576d9b5a103ff7e8e0ae5a7` | `v1.50.0` → `3e1a7583d5c7324f7576d9b5a103ff7e8e0ae5a7` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `7ca8542cd901e2c0f6e1fc2677f39224bf43366b` | `v1.50.0` → `7ca8542cd901e2c0f6e1fc2677f39224bf43366b` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `919e1bb771289bbffe562774a713738ff2e5178f` | `v1.50.0` → `919e1bb771289bbffe562774a713738ff2e5178f` | v1.50.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `d6f6175cf8ef3aa4dc0a2c47294cb09a57a91f87` | `v1.50.0` → `d6f6175cf8ef3aa4dc0a2c47294cb09a57a91f87` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `36a18987f99c7cfb83666f70a2af4051fb56d41d` | `v1.50.0` → `36a18987f99c7cfb83666f70a2af4051fb56d41d` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.50.0`.
- `atc-stack` `v1.50.0` peels to `919e1bb771289bbffe562774a713738ff2e5178f`; `atc-service-core`
  `v1.50.0` peels to `3e1a7583d5c7324f7576d9b5a103ff7e8e0ae5a7`.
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
