# ATC-WEB Project State

Last source verification: 2026-12-14 (v1.41.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `69f03b46bb9bb8c3e69a3febf14d9d4b61ba0b9b` | `v1.41.0` → `69f03b46bb9bb8c3e69a3febf14d9d4b61ba0b9b` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `8ea0d331cd3e7f2b4f5a147b0cdfcd94d699b580` | `v1.41.0` → `8ea0d331cd3e7f2b4f5a147b0cdfcd94d699b580` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `764a307430c4115d4431df1b89f23f8f44c306b5` | `v1.41.0` → `764a307430c4115d4431df1b89f23f8f44c306b5` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `b9d87b6f367ef42bf26abcfdf181e9d4e2d0a4da` | `v1.41.0` → `b9d87b6f367ef42bf26abcfdf181e9d4e2d0a4da` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `613bfb8696cd69b6ec61eac522f3b259450cf6cc` | `v1.41.0` → `613bfb8696cd69b6ec61eac522f3b259450cf6cc` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `7cd81913b5c3023ac1a2ba1fe30b9cb89a43343e` | `v1.41.0` → `7cd81913b5c3023ac1a2ba1fe30b9cb89a43343e` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `e183053048c33b2c31713c7f47d8de601e5059c2` | `v1.41.0` → `e183053048c33b2c31713c7f47d8de601e5059c2` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `50edf1548568f704dca9ee57f634ee28e5674586` | `v1.41.0` → `50edf1548568f704dca9ee57f634ee28e5674586` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `4daeeb0d9c9e065b6e95d1debc490c52c6e8bba7` | `v1.41.0` → `4daeeb0d9c9e065b6e95d1debc490c52c6e8bba7` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `c5a5a2baf6ed08a19e8310c92db542fa07d6d01c` | `v1.41.0` → `c5a5a2baf6ed08a19e8310c92db542fa07d6d01c` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `41fd50656e2d81078e1a6be1032b9c567efe544f` | `v1.41.0` → `41fd50656e2d81078e1a6be1032b9c567efe544f` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `6a19ad819222bedeb5511ed54bc007db25691344` | `v1.41.0` → `6a19ad819222bedeb5511ed54bc007db25691344` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `1c2469eddef565c0bb00e3f160ceb601168e8c52` | `v1.41.0` → `1c2469eddef565c0bb00e3f160ceb601168e8c52` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `60ca6e0a770c10b35d9a243f780e0944de61403d` | `v1.41.0` → `60ca6e0a770c10b35d9a243f780e0944de61403d` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `2c28e4602038857891c3ec7412cef8cef5f1c06f` | `v1.41.0` → `2c28e4602038857891c3ec7412cef8cef5f1c06f` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `a7d5b9e7b47e3cff3fce60ef34570b825d5bfd2f` | `v1.41.0` → `a7d5b9e7b47e3cff3fce60ef34570b825d5bfd2f` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `3aec2dd3b13abbd425e1027b39a990a87709d81a` | `v1.41.0` → `3aec2dd3b13abbd425e1027b39a990a87709d81a` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `fd4e2f95078d85b99916fc194b01ae78db78f7e0` | `v1.41.0` → `fd4e2f95078d85b99916fc194b01ae78db78f7e0` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `0b363ffabf189c017971612eca4197c02f151909` | `v1.41.0` → `0b363ffabf189c017971612eca4197c02f151909` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `7e6f74e2a8d1c5e42c709a39deab53f3ca116d7b` | `v1.41.0` → `7e6f74e2a8d1c5e42c709a39deab53f3ca116d7b` | v1.41.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `55fc94d23589fee097740028de61d488ef37d1c7` | `v1.41.0` → `55fc94d23589fee097740028de61d488ef37d1c7` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `5473f4f496799524a95b246afbde6976f9c6d31f` | `v1.41.0` → `5473f4f496799524a95b246afbde6976f9c6d31f` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.41.0`.
- `atc-stack` `v1.41.0` peels to `7e6f74e2a8d1c5e42c709a39deab53f3ca116d7b`; `atc-service-core`
  `v1.41.0` peels to `fd4e2f95078d85b99916fc194b01ae78db78f7e0`.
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
