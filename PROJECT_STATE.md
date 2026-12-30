# ATC-WEB Project State

Last source verification: 2026-12-30 (v1.48.0). A concise living handoff of the current state, not a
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
| atc-audit | HTTP service: append-only audit log | `16df66dfed6c30b658e63ae3f3d68c2e11543c15` | `v1.48.0` → `16df66dfed6c30b658e63ae3f3d68c2e11543c15` | HEAD at release |
| atc-auth | HTTP service: identity and tokens | `b4262acb5d563530720d87c5dfd4b31d36d86ab2` | `v1.48.0` → `b4262acb5d563530720d87c5dfd4b31d36d86ab2` | HEAD at release |
| atc-backup | HTTP service: SQLite backups, restore and standby pulls | `3274b22e4084a9b51ea3a20dab9fb9877e170e4c` | `v1.48.0` → `3274b22e4084a9b51ea3a20dab9fb9877e170e4c` | HEAD at release |
| atc-console | HTTP service: administration UI/API | `6e68ef61e26e4259017c1474344514aa4fbdfec7` | `v1.48.0` → `6e68ef61e26e4259017c1474344514aa4fbdfec7` | SvelteKit 3; sidebar drawer below 900 px |
| atc-content | HTTP service: structured content and releases | `c850b7daec5232083366a2af7bca020c587a7f35` | `v1.48.0` → `c850b7daec5232083366a2af7bca020c587a7f35` | HEAD at release |
| atc-export | HTTP service: CSV/NDJSON exports into atc-media | `75b620b1de4c93a317738c514b741f4e2faa347a` | `v1.48.0` → `75b620b1de4c93a317738c514b741f4e2faa347a` | HEAD at release |
| atc-flags | HTTP service: feature flags/settings | `2ae0a133dfb96734abd8f66f073395f048cf6cd8` | `v1.48.0` → `2ae0a133dfb96734abd8f66f073395f048cf6cd8` | HEAD at release |
| atc-gateway | HTTP service: public edge | `d5cbdd399caa76d920250bbc0c21a524a2e074fc` | `v1.48.0` → `d5cbdd399caa76d920250bbc0c21a524a2e074fc` | HEAD at release |
| atc-geo | HTTP service: geolocation/reference data | `4253ea1e44d110754a5f13b98d7a250ffd5cce99` | `v1.48.0` → `4253ea1e44d110754a5f13b98d7a250ffd5cce99` | HEAD at release |
| atc-media | HTTP service: uploads and delivery | `d6d02a7976f8322d224fa8c67737297d02a28b92` | `v1.48.0` → `d6d02a7976f8322d224fa8c67737297d02a28b92` | HEAD at release |
| atc-notify | HTTP service: queued notifications | `1edfe006519800b7b7638fbfe5ba457099ebbc98` | `v1.48.0` → `1edfe006519800b7b7638fbfe5ba457099ebbc98` | HEAD at release |
| atc-payments | HTTP service: Stripe payments, refunds and disputes | `94474d19384893a5f12dd253f774d45fbb71009b` | `v1.48.0` → `94474d19384893a5f12dd253f774d45fbb71009b` | HEAD at release |
| atc-queue | HTTP service: durable task queue | `2066c2296a355855eba4e4fa102b9b47bccb3567` | `v1.48.0` → `2066c2296a355855eba4e4fa102b9b47bccb3567` | HEAD at release |
| atc-ratelimit | HTTP service: policies and quotas | `58cdf6038b755d428cba4a71c89655fae53ebd92` | `v1.48.0` → `58cdf6038b755d428cba4a71c89655fae53ebd92` | HEAD at release |
| atc-render | HTTP service: HTML/PDF rendering from templates | `99ee8aa940330722376587fab541785cafbcc856` | `v1.48.0` → `99ee8aa940330722376587fab541785cafbcc856` | HEAD at release |
| atc-scheduler | HTTP service: scheduled HTTP jobs | `0b806f897a7467e1462b9f4a79436baa411c4056` | `v1.48.0` → `0b806f897a7467e1462b9f4a79436baa411c4056` | HEAD at release |
| atc-search | HTTP service: SQLite FTS search | `4a480938653278aa535930a17717852a91dca302` | `v1.48.0` → `4a480938653278aa535930a17717852a91dca302` | HEAD at release |
| atc-service-core | Shared runtime package | `f6da9dfc862d6c99b1ca7b618bdf49ee4e56315e` | `v1.48.0` → `f6da9dfc862d6c99b1ca7b618bdf49ee4e56315e` | HEAD at release |
| atc-shortlink | HTTP service: short links and QR | `310628a1330da451d8c12b0fb2cad285797aa98a` | `v1.48.0` → `310628a1330da451d8c12b0fb2cad285797aa98a` | HEAD at release |
| atc-stack | Installer/orchestrator/release management | `af000be2c0f8031ccc4f0c1e51ad4bd72dbe52da` | `v1.48.0` → `af000be2c0f8031ccc4f0c1e51ad4bd72dbe52da` | v1.48.0 published and verified |
| atc-status | HTTP service: uptime checks, incidents and status page | `a643f7295d6a68cbb6d936f9f3a1d140280e7932` | `v1.48.0` → `a643f7295d6a68cbb6d936f9f3a1d140280e7932` | HEAD at release |
| atc-webhook-out | HTTP service: durable outbound webhooks | `573dd5f0e1d5d4a364e5833c31f1235e5d0c01e6` | `v1.48.0` → `573dd5f0e1d5d4a364e5833c31f1235e5d0c01e6` | HEAD at release |

## Current release

- Supported release: all 22 repositories at `v1.48.0`.
- `atc-stack` `v1.48.0` peels to `af000be2c0f8031ccc4f0c1e51ad4bd72dbe52da`; `atc-service-core`
  `v1.48.0` peels to `f6da9dfc862d6c99b1ca7b618bdf49ee4e56315e`.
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
