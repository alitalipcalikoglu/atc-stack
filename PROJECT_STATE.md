# ATC-WEB Project State

Last source verification: 2026-12-31 (v1.49.1). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `9dc2b1a7036adbdea8fae54c96bac24ecf35affd` | `v1.49.1` → `9dc2b1a7036adbdea8fae54c96bac24ecf35affd` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `c9dafd769b8d20b9e581b3e01a2206f63fa0daca` | `v1.49.1` → `c9dafd769b8d20b9e581b3e01a2206f63fa0daca` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `796405286ad23da6adde73e8a407954517122374` | `v1.49.1` → `796405286ad23da6adde73e8a407954517122374` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `7c3ace7e11a177b9f275b7b0e33060c96502cc80` | `v1.49.1` → `7c3ace7e11a177b9f275b7b0e33060c96502cc80` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `9ae65403d48a557b56e5a41dc345371425ae601f` | `v1.49.1` → `9ae65403d48a557b56e5a41dc345371425ae601f` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `68eed0007dd4fe1005ca11d1780af2b0d57c06f0` | `v1.49.1` → `68eed0007dd4fe1005ca11d1780af2b0d57c06f0` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `d83761f8ba7b94d85aafdd530a7ee6d2257e318b` | `v1.49.1` → `d83761f8ba7b94d85aafdd530a7ee6d2257e318b` | HEAD at release |
| atc-gateway | HTTP service: public edge | `95f2d7c358b7d60b0a2657986cb6151240c15543` | `v1.49.1` → `95f2d7c358b7d60b0a2657986cb6151240c15543` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `a7fc40394fcfb5efdbc966c05ac7fd04ddcd13b0` | `v1.49.1` → `a7fc40394fcfb5efdbc966c05ac7fd04ddcd13b0` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `4e94d2406b139049cb689af861403f003ff81fdb` | `v1.49.1` → `4e94d2406b139049cb689af861403f003ff81fdb` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `ee2cc22257267804c54f52c0cddee9578ddae70c` | `v1.49.1` → `ee2cc22257267804c54f52c0cddee9578ddae70c` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `e47012a705a7717962e4a766b49cea58f3636d2b` | `v1.49.1` → `e47012a705a7717962e4a766b49cea58f3636d2b` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `2917507705753579f118b6c4aa0cd1aebf9145a0` | `v1.49.1` → `2917507705753579f118b6c4aa0cd1aebf9145a0` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `096e77420315352535363084031cdfe43ca64ac5` | `v1.49.1` → `096e77420315352535363084031cdfe43ca64ac5` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `911de3cece2c92e041780ffebda1565053ab540c` | `v1.49.1` → `911de3cece2c92e041780ffebda1565053ab540c` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `ad63a15ea1c08f6d10582ff24d4895ac02edd729` | `v1.49.1` → `ad63a15ea1c08f6d10582ff24d4895ac02edd729` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `33a95c2cf89764edf046d8a0b3b9783353c9de89` | `v1.49.1` → `33a95c2cf89764edf046d8a0b3b9783353c9de89` | HEAD at release |
| atc-service-core | Shared runtime package | `3efd0587c6b9f8755783be61b1170adc0be65a87` | `v1.49.1` → `3efd0587c6b9f8755783be61b1170adc0be65a87` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `f81534edcb9c1c7f968f1ff64ef10a34dbf689be` | `v1.49.1` → `f81534edcb9c1c7f968f1ff64ef10a34dbf689be` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `3fa1f352853246887fd18a86afcafe2fef67c8b8` | `v1.49.1` → `3fa1f352853246887fd18a86afcafe2fef67c8b8` | v1.49.1 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `dc6679a21dbefa38048c9a16b3beffc123397779` | `v1.49.1` → `dc6679a21dbefa38048c9a16b3beffc123397779` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `888f22a8aaf3e67be035768563d7ad87527398d0` | `v1.49.1` → `888f22a8aaf3e67be035768563d7ad87527398d0` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.49.1`.
- `atc-stack` `v1.49.1` peels to `3fa1f352853246887fd18a86afcafe2fef67c8b8`; `atc-service-core`
  `v1.49.1` peels to `3efd0587c6b9f8755783be61b1170adc0be65a87`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with new console screens and an atc-backup fix; `docs/UPGRADE.md`
  ("Upgrading to 1.48") lists what changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 274 paths, 345 operations. Suite:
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
