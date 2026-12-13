# ATC-WEB Project State

Last source verification: 2026-12-13 (v1.40.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `95dfb388a4ee37a9b3988c0a08fb59a553d3d3cb` | `v1.40.0` → `95dfb388a4ee37a9b3988c0a08fb59a553d3d3cb` | Readiness docs ahead of release |
| atc-auth | HTTP service: identity and tokens | `d6a29ae7d0fd5a40903d300e54fda7d4c4c7a940` | `v1.40.0` → `d6a29ae7d0fd5a40903d300e54fda7d4c4c7a940` | Readiness docs ahead of release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `44f9aaaade12d3c2ab46e944f7d091a8eab1bb41` | `v1.40.0` → `44f9aaaade12d3c2ab46e944f7d091a8eab1bb41` | Readiness docs ahead of release |
| atc-console | HTTP service: administration UI/API | `716341fd59d6727e01251ee28624c1528bec4aec` | `v1.40.0` → `716341fd59d6727e01251ee28624c1528bec4aec` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `59c3ef1eb1236ee489bce2261d391ebc1b90507e` | `v1.40.0` → `59c3ef1eb1236ee489bce2261d391ebc1b90507e` | Readiness docs ahead of release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `078d8d7819a710e87aebaf968f43e612ab62a354` | `v1.40.0` → `078d8d7819a710e87aebaf968f43e612ab62a354` | Readiness docs ahead of release |
| atc-flags | HTTP service: feature flags/settings | `1b7489b338df0766672f7a9599104d3bd411effd` | `v1.40.0` → `1b7489b338df0766672f7a9599104d3bd411effd` | Readiness docs ahead of release |
| atc-gateway | HTTP service: public edge | `6a28c7d3283485020e84aaa98af048fd4baf717a` | `v1.40.0` → `6a28c7d3283485020e84aaa98af048fd4baf717a` | Readiness docs ahead of release |
| atc-geo | HTTP service: geolocation/reference data | `72a816a753f92047710c3aa7aa65fb9fdb682bbd` | `v1.40.0` → `72a816a753f92047710c3aa7aa65fb9fdb682bbd` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `b680578a8efaf1e89fb58485ce9fafdbdab23a35` | `v1.40.0` → `b680578a8efaf1e89fb58485ce9fafdbdab23a35` | Readiness docs ahead of release |
| atc-notify | HTTP service: queued notifications | `66eeca8112e376a17306975d73a2c8da626257bf` | `v1.40.0` → `66eeca8112e376a17306975d73a2c8da626257bf` | Email only |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `c42e1f23ab0679cc4a89b01d5604b33c9a86a082` | `v1.40.0` → `c42e1f23ab0679cc4a89b01d5604b33c9a86a082` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `5150291159502667cc817f8ca288cf4bcea45dec` | `v1.40.0` → `5150291159502667cc817f8ca288cf4bcea45dec` | Readiness docs ahead of release |
| atc-ratelimit | HTTP service: policies and quotas | `ed5499ccfd8b6f3e246254925c505158d5fdf159` | `v1.40.0` → `ed5499ccfd8b6f3e246254925c505158d5fdf159` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `28da673bb9dc5009b1a8b56958f727e4b7347991` | `v1.40.0` → `28da673bb9dc5009b1a8b56958f727e4b7347991` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `21494c6f8cf665cff77080f30fefcfa1fe1cfe0b` | `v1.40.0` → `21494c6f8cf665cff77080f30fefcfa1fe1cfe0b` | Readiness docs ahead of release |
| atc-search | HTTP service: SQLite FTS search | `adc69d30d4a91df50c3f5ec2396bcdf829ef49cf` | `v1.40.0` → `adc69d30d4a91df50c3f5ec2396bcdf829ef49cf` | Readiness docs ahead of release |
| atc-service-core | Shared runtime package | `3b6a9ef39c0162606e862f2755f42e53889646f8` | `v1.40.0` → `3b6a9ef39c0162606e862f2755f42e53889646f8` | Readiness docs ahead of release |
| atc-shortlink | HTTP service: short links and QR | `59ed5deca730ece132f0f121a5006cbecc362e94` | `v1.40.0` → `59ed5deca730ece132f0f121a5006cbecc362e94` | Readiness docs ahead of release |
| atc-stack | Installer/orchestrator/release management | `786344cd0922b7ae9b8b75d20b561b3e0c9848c2` | `v1.40.0` → `786344cd0922b7ae9b8b75d20b561b3e0c9848c2` | v1.40.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `62a0f01c7644fe325cf8ed7eacb93fb06b42e321` | `v1.40.0` → `62a0f01c7644fe325cf8ed7eacb93fb06b42e321` | Readiness docs ahead of release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `2b47d187415f52051e066419eb10c93bc5ff3e85` | `v1.40.0` → `2b47d187415f52051e066419eb10c93bc5ff3e85` | Readiness docs ahead of release |

## Current release

- Supported release: all 22 repositories at `v1.40.0`.
- `atc-stack` `v1.40.0` peels to `786344cd0922b7ae9b8b75d20b561b3e0c9848c2`; `atc-service-core`
  `v1.40.0` peels to `3b6a9ef39c0162606e862f2755f42e53889646f8`.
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
