# gr8r studio — API

Next.js 16 (App Router route handlers) on **PostgreSQL 19**. It persists everything the gr8r studio SPA does, enforces permissions on the server, and serves a REST API for other clients.

**Enterprise features:**
- SSO: OIDC and SAML 2.0, routed by email domain, with JIT provisioning and enforcement
- SCIM 2.0 provisioning
- TOTP 2FA with recovery codes and a workspace "require 2FA" policy
- real-time updates over Server-Sent Events, fanned out through Redis
- immutable audit log with CSV/NDJSON export
- GDPR export and erasure
- retention policies run by a background worker
- Redis-backed rate limits
- Prometheus metrics, JSON logs with request ids, and readiness checks
- media storage on a local VM folder or any S3-compatible service
- an admin console at `/admin`

**Platform administration (super admin):**
- **Branding:** company and product name (default **Avengers Portal**), copyright, colour, logos and favicon.
- **Email:** SMTP, webhook or log.
- **File storage:** local folder or S3.
- **Integrations:** Slack, plus HMAC-signed webhooks.
- **Sign-up policy.**

All of it is stored in Postgres, with secrets encrypted; see [Platform settings](#platform-settings-super-admin).

Production deployment: see **[../DEPLOY.md](../DEPLOY.md)**.

```
server/
├─ db/migrations/        plain SQL, applied in order (000_extensions, 001_init)
├─ scripts/
│  ├─ migrate.ts         transactional runner with an advisory lock (safe with N replicas)
│  ├─ seed.ts            port of the SPA's src/data/seed.js (same ids, relative dates)
│  ├─ worker.ts          background jobs (advisory-locked): retention, reminders, blob + session cleanup
│  ├─ smoke.ts           86-check end-to-end test of the core API
│  ├─ enterprise-test.ts 88 checks: 2FA, mock-IdP OIDC round-trip, SAML, SCIM, SSE, audit, GDPR, worker
│  └─ platform-test.ts   58 checks: super admin, branding + assets, SMTP sink, S3 switch, Slack/webhooks (HMAC), sign-up policy
├─ src/
│  ├─ proxy.ts           CORS, CSRF origin check, security headers (Next 16 "proxy", ex-middleware)
│  ├─ lib/
│  │  ├─ domain.ts       ← every write: validation (zod), permissions, notifications
│  │  ├─ sync.ts         applies SPA change batches (one savepoint per op)
│  │  ├─ model.ts        DB rows → the SPA's S.data shapes; full-state loader
│  │  ├─ access.ts       workspace roles, private-project visibility
│  │  ├─ auth.ts         bcrypt, HS256 session JWT + revocable sessions table
│  │  ├─ totp.ts         RFC 6238 TOTP (verified against the RFC test vectors), recovery codes
│  │  ├─ sso.ts          OIDC (PKCE, nonce, JWKS) + SAML (@node-saml, replay-protected), JIT provisioning
│  │  ├─ scim.ts         SCIM 2.0 Users/Groups, Okta + Entra PATCH dialects
│  │  ├─ audit.ts        immutable audit trail (fans user-level events out to each workspace)
│  │  ├─ storage.ts      blob drivers: local (VM folder) | s3 (AWS, MinIO, R2, Wasabi)
│  │  ├─ realtime.ts     change signals over Redis pub/sub → SSE
│  │  └─ …               logger (pino), metrics (prom-client), crypto (AES-256-GCM), policies, mailer hook
│  ├─ app/admin/         enterprise admin console (React, same-origin session)
│  └─ app/api/…          route handlers (below)
└─ Dockerfile            multi-stage, standalone output, runs migrations on boot
```

## Run it

**With Docker (whole stack)** — from the repo root:

```bash
cp .env.example .env              # set POSTGRES_PASSWORD and JWT_SECRET (openssl rand -base64 48)
docker compose up -d --build
open http://localhost:8080        # demo: hello@gr8rstudio.com / gr8r-demo-2026!
```

`db` (postgres:19-alpine) → `api` (this service; migrates, optionally seeds, then starts) → `web` (nginx serving the SPA and proxying `/api`). Data lives in the `pgdata` and `uploads` volumes.

**Local development:**

```bash
docker compose up -d db           # or any local Postgres 18+ (uncomment the db port in compose.yaml)
cd server && cp .env.example .env && npm install
npm run db:migrate && npm run db:seed
npm run dev                       # http://localhost:3000
# in another terminal, repo root:
bun run dev                       # Vite proxies /api → :3000
```

`npm run db:reset` drops and rebuilds the schema with demo data. `npm run test:smoke` runs the end-to-end checks (re-seed with `npx tsx scripts/seed.ts --force` first).

## How the SPA talks to it

The UI keeps mutating `S.data` exactly as before. On boot it loads `GET /api/state` (the same shape as `seed()`), and after every `save()` the sync module diffs `S.data` against the last confirmed state and sends only the changed records to `POST /api/state/sync`:

```json
{ "ops": [
  { "op": "put", "c": "tasks", "id": "t12", "v": { "...": "the task object" } },
  { "op": "del", "c": "comments", "id": "c4" },
  { "op": "set", "c": "projOrder", "v": ["p2", "p1"] }
] }
```

Each op is validated and permission-checked by `lib/domain.ts` in its own savepoint. The response lists `rejected` ops; the client then reloads state so the UI converges on what was stored. Teammates' changes arrive by polling (every 30s, and on window focus).

Server-side rules the SPA can't bypass:

- **Workspace roles:** Owner > Admin > Member > Guest. Guests are read-only except for comments. Only admins invite, change roles or delete teams. Only the owner changes the plan or transfers ownership.
- **Private projects** (and their tasks, comments, files, activity) are visible only to project members and admins.
- The **activity actor** is always the signed-in user, whatever the client sends.
- **Reactions:** you can only add or remove your own.
- **Comments:** only the author can edit; the author or an admin can delete.
- **Task HTML** is sanitized against an allow-list.
- **Task keys** (`WEB-103`) are unique per workspace; a server-side sequence keeps them collision-free.
- **Notifications** are generated by the server: assignment, @mention (`@Full Name`), comments on tasks you created or are assigned to, and status changes.

## REST API

Authenticate with the `gr8r_session` cookie or `Authorization: Bearer <token>` (returned by login). Select a workspace with the `x-workspace-id` header (default: your first). Bodies use the SPA's field names (`status`, `assignee`, `due`, `desc`, `labels`, …). PATCH merges and re-validates the whole record. Errors look like `{ "error": { "code", "message", "details" } }`.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register · login · logout · forgot · reset · verify · verify/resend · accept-invite · password`, `GET/PATCH /api/auth/me`, `GET/DELETE /api/auth/sessions`, `DELETE /api/auth/sessions/:id` |
| SPA state | `GET /api/state`, `POST /api/state/sync` |
| Workspaces | `GET/POST /api/workspaces`, `GET/PATCH/DELETE /api/workspaces/current`, `POST /api/workspaces/current/transfer` |
| Members | `GET/POST /api/members` (POST invites by email and returns the invite link), `PATCH/DELETE /api/members/:id` |
| Teams | `GET/POST /api/teams`, `PATCH/DELETE /api/teams/:id` |
| Projects | `GET/POST /api/projects` (with progress stats), `GET/PATCH/DELETE /api/projects/:id`, `GET /api/projects/:id/tasks` |
| Tasks | `GET /api/tasks?project=&status=&priority=&assignee=me&label=&dueFrom=&dueTo=&overdue=&q=&archived=`, `POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/:id`, `POST /api/tasks/:id/subtasks`, `PATCH/DELETE /api/tasks/:id/subtasks/:sid` |
| Comments | `GET/POST /api/tasks/:id/comments`, `PATCH/DELETE /api/comments/:id`, `POST /api/comments/:id/reactions` |
| Files | `GET /api/files?project=&task=`, `POST /api/files` (multipart `file`, `project`, `task`), `GET/PATCH/DELETE /api/files/:id`, `GET /api/files/:id/download[?inline=1]` |
| Calendar | `GET/POST /api/events`, `PATCH/DELETE /api/events/:id` |
| Saved views | `GET/POST /api/views`, `PATCH/DELETE /api/views/:id` |
| Feeds | `GET /api/activity?project=&task=&before=`, `GET /api/notifications[?unread=true]`, `PATCH/DELETE /api/notifications/:id`, `POST /api/notifications/read-all` |
| Search and stats | `GET /api/search?q=` (tasks full-text + trigram, projects, people, files, comments), `GET /api/dashboard` |
| 2FA | `GET /api/auth/2fa`, `POST /api/auth/2fa/setup · enable · disable · verify · recovery-codes` |
| SSO | `GET /api/auth/sso/lookup?email=`, `GET /api/auth/sso/start?email=\|connection=`, `GET /api/auth/sso/oidc/callback`, `GET /api/auth/sso/saml/:id/metadata`, `POST /api/auth/sso/saml/:id/acs` |
| SCIM 2.0 | `/api/scim/v2/Users[/:id]`, `/api/scim/v2/Groups[/:id]`, `ServiceProviderConfig`, `ResourceTypes`, `Schemas` (Bearer token) |
| Admin | `GET/POST /api/admin/sso`, `GET/PATCH/DELETE /api/admin/sso/:id`, `GET/POST /api/admin/scim-tokens`, `DELETE /api/admin/scim-tokens/:id`, `GET/PATCH /api/admin/settings`, `GET /api/admin/audit[?format=csv\|ndjson]`, `GET /api/admin/export` |
| Privacy | `GET /api/me/export`, `DELETE /api/auth/me` (erasure, re-auth required) |
| Real-time | `GET /api/realtime` (Server-Sent Events) |
| Branding (public) | `GET /api/branding`, `GET /api/branding/asset/:logo\|logo_dark\|icon\|favicon` |
| Platform (super admin) | `GET/PATCH /api/platform/settings/:branding\|email\|storage\|integrations\|general`, `POST/DELETE /api/platform/assets/:name`, `POST /api/platform/email/test`, `POST /api/platform/storage/test`, `POST /api/platform/integrations/test`, `GET /api/platform/overview`, `GET /api/platform/users`, `PATCH /api/platform/users/:id`, `GET /api/platform/workspaces`, `GET /api/platform/audit` |
| Ops | `GET /api/health`, `GET /api/ready`, `GET /api/metrics` |

## Configuration

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | `postgres://user:pass@host:5432/db` |
| `JWT_SECRET` | — | ≥ 32 chars, required |
| `SESSION_TTL_DAYS` | 14 | |
| `COOKIE_SECURE` | false | `true` behind HTTPS |
| `CORS_ORIGINS` | — | comma list, only needed when the SPA is on another origin |
| `APP_URL` | http://localhost:8080 | used in emailed links |
| `SIGNUP_MODE` | open | `invite` = only invited emails can register |
| `UPLOAD_DIR` / `MAX_UPLOAD_MB` | ./uploads / 25 | local disk storage (Docker volume) |
| `SEED_DEMO` / `SEED_PASSWORD` | false / gr8r-demo-2026! | seed demo data on first boot (container) |
| `MAIL_WEBHOOK_URL` / `MAIL_WEBHOOK_TOKEN` | — | outgoing mail is POSTed here as JSON; otherwise links are logged (`docker compose logs api \| grep '\[mail\]'`) |

## Platform settings (super admin)

**Super admins** run the whole installation. They are separate from workspace owners and admins, who manage only their own workspace.

**Who becomes super admin:**
- **First account:** on a fresh installation, the first account created becomes super admin automatically.
- **By email:** any address listed in `SUPERADMIN_EMAILS` (comma-separated) is promoted when it signs in.
- **From the console:** existing super admins can grant or revoke it under **Admin → Platform → Users & super admins**. The last super admin can't be removed.

| Group | What it controls | Secrets (encrypted, write-only) |
|---|---|---|
| `branding` | company and product name, tagline, copyright (`{year}`), colour, support email, website/terms/privacy URLs; logo, dark logo, icon and favicon uploads (PNG, JPEG, SVG without scripts, WebP, ICO; max 1 MB) | — |
| `email` | `smtp` / `webhook` / `log`, from name and address, reply-to, SMTP host, port, security and user | SMTP password, webhook token |
| `storage` | `env` (use `STORAGE_DRIVER`) / `local` / `s3`, plus bucket, region, endpoint, path style, access key id, prefix and SSE | S3 secret access key |
| `integrations` | Slack on/off and events; outbound webhooks (URL, events) | Slack webhook URL, each webhook's signing secret |
| `general` | sign-up mode (`env` / `open` / `invite`), allowed sign-up domains, announcement banner | — |

How it behaves:
- **Caching:** settings are cached for 15 seconds per API replica. Saving publishes a Redis message so every replica reloads immediately.
- **Environment variables:** these remain fallbacks until a group is saved. Bootstrap secrets (`DATABASE_URL`, `JWT_SECRET`, `ENCRYPTION_KEY`, `REDIS_URL`) always stay in the environment.
- **Webhook deliveries:**
  - one JSON POST per activity event
  - headers `X-Event`, `X-Delivery` (idempotency id) and `X-Signature: sha256=<HMAC-SHA256(secret, raw body)>`
  - sent by the worker within about 30 seconds, with up to 3 attempts
  - private-project activity is never sent

## Notes and limits

- **Email:** configure SMTP (or a webhook) under Platform → Email. Before that, invite and reset links are logged.
- **File storage** is local disk. To use S3 or GCS, replace the three functions in `lib/storage.ts`.
- **Two-factor (`tfa`)** and **billing** are stored and displayed, but no real TOTP or payment provider is wired up.
- **Real-time:** updates arrive by polling, not websockets.
- **Rate limiting** (login, register, forgot) is per process. Put a shared limiter in front if you run several API replicas.
