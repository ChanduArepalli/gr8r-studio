# Changelog

Newest first. Each entry records what changed, where, and why.

## 2026-11-28 — Local deployment running; demo data removed

- **First local deployment on Docker Desktop succeeded:** every service healthy and `/api/ready` all green (database, migrations, Redis, local storage) at `http://localhost:8080`.
- **Seeded demo data cleared (requested).**
  - The local `.env` now has `SEED_DEMO=false`, an empty `SEED_PASSWORD` and `SIGNUP_MODE=open`, so the first real account can be created through `/#signup`.
  - `deploy-local.command` (untracked helper) now defaults to an empty database and opens the sign-up page.
  - New untracked helper `reset-data.command`: asks you to type `CLEAR`, then stops the stack, deletes `data/postgres`, `data/media` and `data/backups`, and restarts with an empty database.
- **Production defaults** stay at `SEED_DEMO=false` (`.env.example`). The demo seed (`server/scripts/seed.ts`) is only for development and tests.
- **Not changed:** the SPA's original offline seed (`src/data/seed.js`). It is shown only in local-only mode, when no API is configured or reachable.

## 2026-11-28 — Integration into the codebase, local deployment fixes, docs

- **Integrated into the repo** on branch `feat/enterprise-backend`: `server/`, compose and deploy files, docs, and the SPA patches (applied with `scripts/patch-frontend.mjs`; all 17 edits matched).
  - Verified with the project's own Prettier, ESLint and Vite production build.
  - Confirmed the strict CSP fits `index.html`: no inline scripts, fonts only from Google.
- **Stack fixes found before the first boot:**
  - `deploy/caddy/Caddyfile`: removed the global `email {$ACME_EMAIL}` (a parse error when unset; Let's Encrypt doesn't require it). `ACME_EMAIL` is gone from compose, `.env.example` and `DEPLOY.md`.
  - `compose.yaml`, Redis: `--save ''`. Default RDB snapshots fail on the read-only filesystem, which makes Redis refuse writes.
  - `compose.yaml`, api: tmpfs for `/app/.next/cache` (Next.js needs it writable with a read-only root filesystem).
- **Local deploy helper:** `deploy-local.command` (untracked). It generates a local `.env` with fresh secrets and runs the stack on `http://localhost:8080` with demo data and data in `./data/`.
- **Added `docs/`:** architecture, database, decisions, testing and this changelog.

## 2026-11-27 — Enterprise edition

Requested: global-business standards, Docker-only deployment, plus SSO + SCIM, TOTP 2FA, compliance and real-time.

- **Platform:**
  - Redis (shared rate limits, pub/sub)
  - pino JSON logs with request ids
  - Prometheus `/api/metrics` (internal or token)
  - `/api/ready`
  - AES-256-GCM secrets (`ENCRYPTION_KEY`)
  - storage drivers `local` (VM folder) and `s3`
- **2FA:**
  - RFC 6238 TOTP with replay protection, 10 recovery codes and QR enrollment
  - a 2FA step in password login
  - a workspace `require2fa` policy with a lockout guard
  - enabling 2FA signs out other devices
- **SSO:**
  - OIDC with PKCE, nonce and JWKS
  - SAML via `@node-saml` with replay protection
  - routed by email domain, with JIT provisioning and enforcement (owner break-glass)
  - admin APIs, SP metadata and ACS
- **SCIM 2.0:** Users (create/filter/PUT/PATCH/deactivate/delete) and Groups → teams, with the Okta and Entra PATCH dialects; per-workspace hashed bearer tokens.
- **Compliance:**
  - immutable `audit_events`, with user events fanned out to workspaces
  - audit CSV/NDJSON export
  - workspace export (streamed JSON)
  - personal data export and account erasure (GDPR Art. 15/17/20)
  - retention policies
- **Worker** (`scripts/worker.ts`): retention, due-tomorrow reminders, blob-deletion retries, session cleanup; advisory-locked so multiple replicas are safe.
- **Real-time:** `/api/realtime` SSE with Redis fan-out; the SPA refreshes when idle and falls back to polling.
- **Admin console:** `/admin` (2FA, privacy, SSO, SCIM, policies, audit, export), linked from the user menu and command palette.
- **Docker:**
  - Caddy edge (HTTPS, HSTS, CSP, SSE flush)
  - scaled API replicas
  - one-shot `migrate`, a `worker`, nightly `backup` and `restore.sh`
  - optional MinIO
  - read-only containers and an internal backend network
  - `DEPLOY.md` runbook
- **Bugs fixed during testing:**
  - JSON keys were camelCased by the DB driver (broke `notifPrefs`)
  - a self-deadlock in the 2FA verify path (an audit insert on a second connection waited on a row lock)
  - failed-login audits for unknown emails were dropped (empty actor id)
  - workspace audit logs missed user-level events
  - the per-IP login limit was too low for offices behind NAT (now 300 per 15 min and configurable; per-account limit stays 10)
  - `/api/metrics` exposure check
  - a Turbopack tracing warning in the storage driver
- **Tests:** enterprise suite (88 checks) including a mock OIDC IdP.

## 2026-11-27 — Backend and persistence

Requested: develop the complete system with a Next.js (latest) backend, PostgreSQL 19 and Docker.

- **`server/`**: Next.js 16 API.
  - schema `001_init.sql` matching the SPA vocabulary
  - `GET /api/state` (SPA shape) and `POST /api/state/sync` (batched, per-op savepoints)
  - full REST API
  - auth: sessions, invites, verify, reset
  - notifications for assignments, @mentions, comments and status changes
  - real file uploads
  - full-text search and a dashboard endpoint
- **SPA integration:** `core/api.js`, `core/sync.js`, `core/boot.js`, `actions/server.js`, plus hooks in `store.js`, `main.js` and `actions.js` (uploads), and a Vite `/api` proxy. Local demo mode is kept as a fallback.
- **Seed:** port of `src/data/seed.js` (same ids and content, dates relative to today).
- **Tests:** core smoke suite (85 checks, later 86).
