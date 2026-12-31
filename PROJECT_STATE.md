# ATC-WEB Project State

Last source verification: 2026-12-31 (v1.52.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `c46447f424b9090de59f5947003e7bb0ac8e03c7` | `v1.52.0` → `c46447f424b9090de59f5947003e7bb0ac8e03c7` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `87c35bbef765be85f9c07e776c06a1cf144523da` | `v1.52.0` → `87c35bbef765be85f9c07e776c06a1cf144523da` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `59d94629c3796afaad7627d49ddc4f12ff7a66cb` | `v1.52.0` → `59d94629c3796afaad7627d49ddc4f12ff7a66cb` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `463573bfb484634527c9aeae071d081abb751101` | `v1.52.0` → `463573bfb484634527c9aeae071d081abb751101` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `c7b58d6e4dea0e99db7366ea4d2aabaa2ea33f66` | `v1.52.0` → `c7b58d6e4dea0e99db7366ea4d2aabaa2ea33f66` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `79b134b9874e2dafd2c40a72295c16337b554cb8` | `v1.52.0` → `79b134b9874e2dafd2c40a72295c16337b554cb8` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `1a55ca3136f3da0225cd23160ddc1f69ade79c1e` | `v1.52.0` → `1a55ca3136f3da0225cd23160ddc1f69ade79c1e` | HEAD at release |
| atc-gateway | HTTP service: public edge | `d38083c664d122685c77896b9382512e016dcb64` | `v1.52.0` → `d38083c664d122685c77896b9382512e016dcb64` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `e214f2533b92de40018026d5d7ae69f858425314` | `v1.52.0` → `e214f2533b92de40018026d5d7ae69f858425314` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `7db9807aef44b31ae0354fb2e8e1dc0d221caf4d` | `v1.52.0` → `7db9807aef44b31ae0354fb2e8e1dc0d221caf4d` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `e737ce3311102e3b546f7bd6def52b056de9b223` | `v1.52.0` → `e737ce3311102e3b546f7bd6def52b056de9b223` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `511d9308f8b5d5e50e457eead6458921c374eabb` | `v1.52.0` → `511d9308f8b5d5e50e457eead6458921c374eabb` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `61b862e774737f658904fb2e3294c18fa1560020` | `v1.52.0` → `61b862e774737f658904fb2e3294c18fa1560020` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `e6b3f92bb0641d5fb7ae380b30921c161a4a4ab7` | `v1.52.0` → `e6b3f92bb0641d5fb7ae380b30921c161a4a4ab7` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `ecb7379f0e8d8d3c85eba814babd3908eae83bf7` | `v1.52.0` → `ecb7379f0e8d8d3c85eba814babd3908eae83bf7` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `d98eabc1f5dc7098759ef4ff572f8220cd9d1770` | `v1.52.0` → `d98eabc1f5dc7098759ef4ff572f8220cd9d1770` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `70f16f0314cd4fc5f214a7f8dd88b6eb98d09b0a` | `v1.52.0` → `70f16f0314cd4fc5f214a7f8dd88b6eb98d09b0a` | HEAD at release |
| atc-service-core | Shared runtime package | `a9deb19b90fa3d03d47f21c1caeb09c3e94b6592` | `v1.52.0` → `a9deb19b90fa3d03d47f21c1caeb09c3e94b6592` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `457dfda2720e91720e01711e5d9a307c84a49078` | `v1.52.0` → `457dfda2720e91720e01711e5d9a307c84a49078` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `ea11bd132875dce2302c88378be4564104dc9a6c` | `v1.52.0` → `ea11bd132875dce2302c88378be4564104dc9a6c` | v1.52.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `4e42b81034b515d9c0e39b989d6e0647b544ea35` | `v1.52.0` → `4e42b81034b515d9c0e39b989d6e0647b544ea35` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `552fc183a77f89ef91e759ea960b0354b8b32df6` | `v1.52.0` → `552fc183a77f89ef91e759ea960b0354b8b32df6` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.52.0`.
- `atc-stack` `v1.52.0` peels to `ea11bd132875dce2302c88378be4564104dc9a6c`; `atc-service-core`
  `v1.52.0` peels to `a9deb19b90fa3d03d47f21c1caeb09c3e94b6592`.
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
