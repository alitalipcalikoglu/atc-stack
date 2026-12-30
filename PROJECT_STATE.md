# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.47.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `577ab621e8f3307247de2bad3695dcc210a42586` | `v1.47.0` → `577ab621e8f3307247de2bad3695dcc210a42586` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `c2089cb43c2f92f51b6ed4e861dfbe0da320127d` | `v1.47.0` → `c2089cb43c2f92f51b6ed4e861dfbe0da320127d` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `31d547f573fdaf26c7fd2e3829ee6c674e1c3546` | `v1.47.0` → `31d547f573fdaf26c7fd2e3829ee6c674e1c3546` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `914bf8a759aebf288f43a6c0639dd1e6813781c4` | `v1.47.0` → `914bf8a759aebf288f43a6c0639dd1e6813781c4` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `321d408a9b733d3d6cc80bdd60fd8f10e4e5a3e4` | `v1.47.0` → `321d408a9b733d3d6cc80bdd60fd8f10e4e5a3e4` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `4139758102d40898a4dd5a18ff46e9723d6866b8` | `v1.47.0` → `4139758102d40898a4dd5a18ff46e9723d6866b8` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `7e8013710accb1a451e3b0b7ba3ff9e9ebd2ebac` | `v1.47.0` → `7e8013710accb1a451e3b0b7ba3ff9e9ebd2ebac` | HEAD at release |
| atc-gateway | HTTP service: public edge | `e43da2b2c6059bca7e812ae4539b8a15450a0c01` | `v1.47.0` → `e43da2b2c6059bca7e812ae4539b8a15450a0c01` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `5e18bea196b4786d24fe7f1f6f31a7ca80b9a549` | `v1.47.0` → `5e18bea196b4786d24fe7f1f6f31a7ca80b9a549` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `114f746b970f810cec0c161104aa17bbd3a21451` | `v1.47.0` → `114f746b970f810cec0c161104aa17bbd3a21451` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `09fc5108dffb004960e5e4f19aee6ff808cd38ab` | `v1.47.0` → `09fc5108dffb004960e5e4f19aee6ff808cd38ab` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `3cfff076fda9d1a40850dfea9a4aa97eafe33eac` | `v1.47.0` → `3cfff076fda9d1a40850dfea9a4aa97eafe33eac` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `ddfcff044d68262f21e6d93118800a64c1bba240` | `v1.47.0` → `ddfcff044d68262f21e6d93118800a64c1bba240` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `8620e7df5ea64f6b3afc28ee03c74d936a6a721d` | `v1.47.0` → `8620e7df5ea64f6b3afc28ee03c74d936a6a721d` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `4f120546a4eda660d4588378a95f05b3955bc1d0` | `v1.47.0` → `4f120546a4eda660d4588378a95f05b3955bc1d0` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `cafc81d109eb9aff7153d42dc0ae4434510d1793` | `v1.47.0` → `cafc81d109eb9aff7153d42dc0ae4434510d1793` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `ace4d5909bf5f51ab7d7c0a2a0650b33b284af2b` | `v1.47.0` → `ace4d5909bf5f51ab7d7c0a2a0650b33b284af2b` | HEAD at release |
| atc-service-core | Shared runtime package | `c50a50ebceb5304b49f2c6d93b5a878a8d7656c8` | `v1.47.0` → `c50a50ebceb5304b49f2c6d93b5a878a8d7656c8` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `61b1de9eb39ded964415b745385675bf0a09b6b5` | `v1.47.0` → `61b1de9eb39ded964415b745385675bf0a09b6b5` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `6cbda9ff8ad67c1b22824a54bfe94236eca988ea` | `v1.47.0` → `6cbda9ff8ad67c1b22824a54bfe94236eca988ea` | v1.47.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `91e9ea3e71da7f97755931e2080f684fe479ff7c` | `v1.47.0` → `91e9ea3e71da7f97755931e2080f684fe479ff7c` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `8b84a3ab482a760fba95fce9c4cd09afc23b3104` | `v1.47.0` → `8b84a3ab482a760fba95fce9c4cd09afc23b3104` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.47.0`.
- `atc-stack` `v1.47.0` peels to `6cbda9ff8ad67c1b22824a54bfe94236eca988ea`; `atc-service-core`
  `v1.47.0` peels to `c50a50ebceb5304b49f2c6d93b5a878a8d7656c8`.
- `installation-manifests/supported.json` selects the install matrix; `releases/` holds the current
  release notes and verification evidence. Tags are never moved.
- `main` is ahead of the release with new console screens and an atc-backup fix; `docs/UPGRADE.md`
  ("Upgrading to 1.48") lists what changes for an operator.

## Current suite contract

Counted on `main`.

- 20 canonical `openapi.yaml` files, all OpenAPI 3.1.0. Console: 274 paths, 345 operations. Suite:
  836 operations.
- Generated TypeScript clients: 20/20, 836/836 operations, no regeneration drift.
- MCP: 836 operations classified, 193 tools (reads everywhere plus safe writes; nothing destructive; atc-auth read-only), STDIO transport only.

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
