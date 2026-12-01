# Architecture

## System overview

```
Browser ──HTTPS──▶ caddy ──┬── /api/*, /admin*, /_next/* ──▶ api × N   (Next.js 16, server/)
                           └── everything else ───────────▶ web       (Vite SPA, nginx)

api ──▶ PostgreSQL 19   (all application data, sessions, audit)
    ──▶ Redis           (shared rate limits, real-time pub/sub)
    ──▶ media storage   (local VM folder, or any S3-compatible service)

worker  ─ background jobs: retention, due reminders, blob deletion retries, session cleanup
migrate ─ one-shot: applies SQL migrations (+ demo seed) before the API starts
backup  ─ nightly pg_dump into a VM folder
```

- **SPA:** the original gr8r studio front end. It still keeps all UI state in `S.data` (`src/core/store.js`); nothing in the 2,300-line `actions.js` had to change.
- **Persistence:** on boot the SPA loads `GET /api/state`, which has exactly the shape `seed()` used to produce. After every `save()`, `src/core/sync.js` diffs `S.data` against the last state the server confirmed and sends only the changed records to `POST /api/state/sync`.
- **Validation:** the server checks every change and permission in one place, `server/src/lib/domain.ts`. If it rejects anything, the client reloads state, so the UI always converges on what is stored.
- **REST API:** the same domain functions also back a regular REST API for other clients.

## Request flow (a task edit)

1. A UI action mutates `S.data` and calls `save()` (unchanged SPA code).
2. `store.js` → `hooks.afterSave` → `sync.js` debounces for 400 ms and computes ops such as `{op:'put', c:'tasks', id:'t12', v:{…}}`.
3. `POST /api/state/sync` runs through `route()` in `http.ts`, which sets the request id, writes the access log and records the metric.
4. `requireWorkspace` in `access.ts` checks the session (`auth.ts`) and resolves the workspace role and 2FA policy.
5. `applySync` in `sync.ts` runs each op in its own savepoint: `domain.putTask` validates (zod), checks permissions, writes, and sends notifications.
6. After commit, `notifyChange` publishes a signal on Redis. Every API replica pushes it over SSE to that workspace's open tabs, which re-fetch `/api/state` with their own permissions.

## SPA modules (`src/`)

| Module                                        | Status           | Role                                                                                                                                                                                                                                                  |
| --------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/store.js`                               | changed          | `S` state; `save()` now calls `hooks.afterSave` (sync). With the API on, workspace data no longer goes to localStorage; only UI preferences do                                                                                                        |
| `core/api.js`                                 | **new**          | fetch client: same-origin `/api`, `x-workspace-id` header, `ApiError`, endpoints (`Auth`, `Workspaces`, `State`), XHR upload with progress                                                                                                            |
| `core/sync.js`                                | **new**          | diff-based sync of `S.data` ↔ server; rejected ops trigger a reload; SSE real-time with polling fallback; offline retry with backoff; routes 2FA toggles to enrollment                                                                                |
| `core/brand.js`                               | **new**          | `BRAND` (Avengers Portal defaults), `loadBranding()` from `/api/branding`; logo, mark, footer, title, favicon and banner                                                                                                                              |
| `core/boot.js`                                | **new**          | decides the mode at start-up: `ready` / `signed-out` / `no-workspace` / `mfa-required` / `local` (offline demo fallback)                                                                                                                              |
| `actions/server.js`                           | **new**          | server-backed versions of: login (+ 2FA code dialog), signup, forgot/reset, accept-invite, sign-out, workspace switch, onboarding finish, SSO buttons, real uploads, email-link handling (`#verify`, `#reset`, `#accept-invite`, `#login?sso_error=`) |
| `actions/actions.js`                          | changed (1 line) | `handleFiles()` defers to `hooks.upload` when the API is on                                                                                                                                                                                           |
| `main.js`                                     | changed          | async boot: email links → `boot()` → sets auth screen or enters the app                                                                                                                                                                               |
| `overlays/popovers.js`, `overlays/palette.js` | changed          | "Security & admin" entry → `/admin`                                                                                                                                                                                                                   |
| `vite.config.js`                              | changed          | dev proxy `/api` → `localhost:3000`                                                                                                                                                                                                                   |

All original handlers are kept. `VITE_API=off`, or an unreachable API, falls back to the original local-only demo mode.

## API modules (`server/src/`)

### Core (`lib/`)

| Module         | Role                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env.ts`       | validated environment (zod), lazily so builds need no secrets                                                                                                                                   |
| `db.ts`        | postgres.js pool singleton; camelCase column names only (JSON values are untouched); `tx()` helper                                                                                              |
| `http.ts`      | `route()` wrapper: request id + AsyncLocalStorage context, JSON access log, latency histogram, uniform errors (ApiError / zod / PG error codes)                                                 |
| `errors.ts`    | `ApiError` and helpers (400/401/403/404/409/429)                                                                                                                                                |
| `auth.ts`      | bcrypt (cost 12), HS256 session JWT bound to a revocable `sessions` row, cookie helpers, presence (`last_seen_at`)                                                                              |
| `session.ts`   | standard sign-in response, MFA challenge tokens, SSO-enforcement lookup                                                                                                                         |
| `access.ts`    | workspace resolution (header / `?workspace=` / default), roles Owner>Admin>Member>Guest, private-project visibility predicate, 2FA policy enforcement                                           |
| `model.ts`     | DB rows → SPA object shapes; `loadState()` builds the full `S.data`                                                                                                                             |
| `domain.ts`    | **the single write path**: put/delete for teams, members, projects, tasks (+ sub-task tree, attachments), comments (+ reactions), files, events, saved views, activity, notifications, settings |
| `sync.ts`      | applies SPA op batches, one savepoint per op, collects rejections and invite links                                                                                                              |
| `resources.ts` | id generation, "current record" loader for REST PATCH merges                                                                                                                                    |
| `handlers.ts`  | `withCtx()` (transaction + workspace context) and change publishing after commit                                                                                                                |
| `sanitize.ts`  | HTML allow-list for task descriptions                                                                                                                                                           |
| `tokens.ts`    | single-use hashed tokens (verify / reset / invite)                                                                                                                                              |
| `mailer.ts`    | outgoing mail → `MAIL_WEBHOOK_URL` (JSON), or logged                                                                                                                                            |

### Enterprise (`lib/`)

| Module                     | Role                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `totp.ts`                  | RFC 6238 TOTP (checked against the RFC test vectors), ±1 step window, replay protection, recovery codes, QR enrollment                           |
| `crypto.ts`                | AES-256-GCM for secrets at rest (`ENCRYPTION_KEY`), sha256                                                                                       |
| `sso.ts`                   | OIDC (discovery, PKCE, nonce, JWKS-verified id_token) and SAML (`@node-saml`, signed assertions, replay cache); domain routing; JIT provisioning |
| `sso-http.ts`              | finishing SSO (session cookie + redirect) and redirecting failures to the login screen                                                           |
| `sso-admin.ts`             | connection schema, write-only client secrets, domain uniqueness                                                                                  |
| `scim.ts`                  | SCIM 2.0 helpers: bearer auth, filters, Users/Groups mapping (groups = teams), Okta and Entra PATCH dialects                                     |
| `audit.ts`                 | immutable audit trail; user-level events fan out to each workspace the user belongs to                                                           |
| `policy.ts`                | workspace security and retention policies (zod)                                                                                                  |
| `redis.ts`, `ratelimit.ts` | optional Redis; fixed-window limiter shared across replicas (fails open)                                                                         |
| `realtime.ts`              | change signals over Redis pub/sub → per-replica fan-out to SSE connections                                                                       |
| `storage.ts`               | blob drivers: `local` (VM folder) or `s3` (AWS / MinIO / R2 / Wasabi); failed deletes leave tombstones for the worker                            |
| `logger.ts`, `metrics.ts`  | pino JSON logs with request ids; Prometheus registry and counters                                                                                |

### Platform administration (`lib/`)

| Module                               | Role                                                                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `platform.ts`                        | super-admin settings: branding, email, storage, integrations and general groups; encrypted write-only secrets; cache plus Redis invalidation; `requireSuperAdmin`; first-account bootstrap |
| `mailer.ts`                          | `sendTemplate()`: template + layout rendering, per-module routing with fallback across admin-managed SMTP/webhook providers, delivery log                                                  |
| `email-templates.ts`                 | built-in templates, modules, variables; `{{var}}` / `{{{raw}}}` / `{{#if}}` renderer                                                                                                       |
| `email-admin.ts`                     | provider schemas, write-only encrypted credentials                                                                                                                                         |
| `notify-mail.ts`, `security-mail.ts` | notification emails (worker outbox, honours user preferences); password / 2FA security alerts                                                                                              |
| `telegram.ts`, `telegram-bot.ts`     | Bot API client (HTML-safe messages); account linking via one-time `/start` codes, `/stop`, `/chatid`; worker polling with a per-bot offset                                                 |
| `integrations.ts`                    | connections (Slack, Teams, Discord, Telegram, signed webhooks) with per-connection events and workspace scope, fed from the activity feed                                                  |
| `brand-assets.ts`                    | generated default logo and icon; SVG safety check                                                                                                                                          |

### Routes (`app/api/`)

- **auth**: `register`, `login`, `logout`, `me` (GET/PATCH/DELETE = erasure), `verify`, `forgot`, `reset`, `accept-invite`, `password`, `sessions`
  - `2fa`: `setup`, `enable`, `disable`, `verify`, `recovery-codes`
  - `sso`: `lookup`, `start`, `oidc/callback`, `saml/[id]/metadata`, `saml/[id]/acs`
- **state** (SPA load), **state/sync** (SPA writes)
- **resources**: `workspaces`, `members`, `teams`, `projects`, `tasks` (+ `subtasks` = child tasks, `comments`), `comments`, `files` (multipart upload, streamed download), `events`, `views`, `activity`, `notifications`, `search`, `dashboard`
- **admin**: `sso`, `scim-tokens`, `settings`, `audit` (JSON / CSV / NDJSON), `export`
- **me/export** (GDPR), **scim/v2** (`Users`, `Groups`, `ServiceProviderConfig`, `ResourceTypes`, `Schemas`)
- **realtime** (SSE), **health**, **ready**, **metrics**
- **`app/admin/`**: the enterprise admin console (React client page): 2FA, privacy, SSO, SCIM, policies, audit log, export
- **`app/admin/platform.tsx`**: the super-admin Platform section (overview, branding, email, storage, integrations, sign-up, users, platform audit)
- **branding** (public), **platform/** (super admin): settings, assets, tests, overview, users, workspaces, audit

### Scripts (`server/scripts/`)

`migrate.ts` (advisory-locked runner), `seed.ts` (port of `src/data/seed.js`), `worker.ts` (jobs), `smoke.ts` and `enterprise-test.ts` (end-to-end suites). They are bundled to `dist-scripts/*.mjs` for the container.

## Deployment pieces (repo root)

- `compose.yaml`: production stack — caddy, web, migrate, api × N, worker, db, redis, backup, optional minio
- `compose.dev.yaml`: exposes db and redis for local development
- `deploy/caddy/Caddyfile`: TLS, routing, security headers/CSP, SSE flushing
- `deploy/backup/`: `backup.sh` (nightly pg_dump), `restore.sh`
- `docker/nginx.conf`: SPA server (also proxies `/api` when used without Caddy)
- `.env.example`: every setting, documented
- `deploy-local.command`: one-click local run on Docker Desktop (untracked helper)
- `scripts/patch-frontend.mjs`: the idempotent script that applied the SPA integration edits
