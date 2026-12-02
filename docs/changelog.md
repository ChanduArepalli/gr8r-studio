# Changelog

Newest first. Each entry records what changed, where, and why.

## 2026-12-02 — Copy invite links; drag to reorder statuses, labels and Assigned by

Requested: a way to copy an invite link and share it offline while email isn't set up, and drag and drop to reorder labels.

**Invite links**

- After **Invite**, a dialog lists one link per person with a **Copy** button and shows whether each invite was emailed.
- On the Members page, invited people have a link icon, and the member menu has **Copy invite link** and **Resend invite email**. Both create a fresh link and cancel the previous one.
- New `POST /api/members/:id/invite-link` (admins; `{ "send": true }` also emails it) returns `{ link, email, emailed, expiresInDays }`. Sync results and `POST /api/members` now say whether the email was delivered (`emailed`).
- Links are kept in memory only, never saved in the browser.
- The accept page for an invite now says "Join …" instead of "Reset password".

**Security fix (accept-invite):** before this change, if the invited email already had an account, anyone holding the invite link could set a new password and sign in as that person. Now an existing account (password, verified email, SSO identity or another active workspace) must be signed in to accept. Otherwise the API answers `409 sign_in_required`, and the app keeps the invite and accepts it right after sign-in. New accounts still choose a password from the link; without one the API answers `400 password_required`. The token isn't used up by a refused attempt.

**Reordering:** Settings → Statuses, Labels and Assigned by have a drag handle on each row (mouse, pen or touch). The up/down buttons stay for keyboard users.

Tests: smoke 134 (invite links, old link cancelled, members can't create links, existing-account takeover blocked, password unchanged, accept after sign-in).

## 2026-12-02 — "Assigned by" and "Assigned date" on tasks

Requested: two more task columns: Assigned by (with options set per workspace) and Assigned date.

- **Assigned by:** pick any workspace member, or a name from the workspace's own list (clients, managers, departments). Manage the list in Settings → Assigned by. Anyone can add a name, also by typing it in the task's picker. Owners and admins can rename, reorder and delete names; deleting a name clears it from its tasks.
- **Assigned date:** filled with today when a task gets an assignee or is reassigned, and editable on every task. Existing assigned tasks get their creation date.
- **Where they show:** Table view (two new columns, toggled under Columns), the task panel, and the new-task form (Assigned by). Filter, sort and group by Assigned by; filter and sort by Assigned date.
- **Database (`008_assignment.sql`):** `workspace_assigners` table; `tasks.assigned_by_user` (FK users), `tasks.assigned_by_option` (FK to the workspace's list, cleared on delete), and `tasks.assigned_at` (date, set by the `tasks_assigned_at` trigger for API clients).
- **API:** tasks carry `assignedBy` (a member id or an `ab-…` option id) and `assignedAt` (`YYYY-MM-DD`). `/api/state` returns `assigners`, and sync accepts the `assigners` collection. A client that doesn't send these fields leaves them unchanged.

## 2026-12-01 — Install as a desktop app (PWA)

Requested: "install as desktop app".

- The app is now an installable web app: a web manifest, app icons (192, 512, maskable, Apple touch icon) and a service worker.
- **Install button:** in Chrome and Edge, an **Install app** item appears in the sidebar, and Settings → Desktop app has an **Install app** button. Safari (Mac: File → Add to Dock; iPhone/iPad: Share → Add to Home Screen) gets step-by-step instructions. Firefox users are told to use another browser.
- The installed app opens in its own window, with shortcuts to My Tasks and Inbox.
- **Branding:** `GET /api/branding/manifest` builds the manifest from the branding settings (name, colour, uploaded or generated icon), so a rename in the admin console reaches the installed app. A static `manifest.webmanifest` is used when there is no API (demo builds) or the API is on another origin.
- **Service worker:** pages are network first with the cached app shell as an offline fallback; fingerprinted `/assets` are cache first. `/api`, `/admin` and `/_next` are never cached, so data always comes live from the server.
- No proxy changes are needed: the existing CSP (`default-src 'self'`) already allows the manifest and the worker, and nginx serves `sw.js` with `no-cache`.
- Tested in Chromium: no installability errors (DevTools protocol), worker registered, install flow, and the sidebar item hides after install.

## 2026-12-01 — Workspace-managed labels and statuses; India and Australia time zones

Requested: a way to add, rename and edit labels and statuses, and time zones for India and Australia.

**Scope:** labels and statuses are per workspace (every project shares one workflow). Per-project workflows can come later on the same tables.

**Database (`007_workflow.sql`):**

- New tables `workspace_statuses` (name, colour, category `not_started` | `active` | `done`, order) and `workspace_labels` (name, colour, order). Every workspace is seeded with the old defaults, so nothing changes until someone edits them. New workspaces are seeded by trigger.
- Labels already used on tasks but not in the defaults are kept, as grey labels.
- `tasks.status` is now text with a foreign key to the workspace's statuses (`ON UPDATE CASCADE`). A new `tasks.status_category` column is kept up to date by triggers, and completion (`completed_at`) follows the category, so a custom "Shipped" status in the Done category completes a task.
- Tested on a fresh database and on an upgrade that has data.

**API:**

- `/api/state` returns `labels` and `statuses`, and sync accepts both collections.
- Owners and admins manage statuses; anyone can add a label, and owners and admins rename, recolour and delete labels.
- The workspace always keeps at least one Done status and one that isn't Done. A status still used by tasks can't be deleted until its tasks are moved.
- Overdue, reminders, dashboards, workload and SCIM offboarding count by category, not by the `done` id.

**App:**

- New pages Settings → Statuses and Settings → Labels: rename inline, pick a colour, set the category, reorder, and delete. Deleting a status that is in use asks where to move its tasks.
- The task label picker can create a label straight from what you typed.
- Board columns, status menus, filters, "Mark complete" and progress all follow the workspace's statuses.
- Names can't contain `< > "`.

**Time zones:** Settings → Date & time lists real IANA zones with live offsets, including India (IST) and Australia (Perth, Darwin, Adelaide, Brisbane, Sydney/Canberra, Melbourne, Hobart, Lord Howe), sorted by current offset and shown with the local time. Older saved values are converted, and new users default to the browser's zone.

## 2026-12-01 — Nested sub-tasks (every sub-task is a task, up to 5 levels)

Requested: each task can have sub-tasks, and each sub-task its own sub-tasks — as real tasks.

**Decisions** (chosen in the chat):

- Existing checklist sub-tasks are converted.
- Nesting goes up to 5 levels.
- Sub-tasks show nested under their parent, and also in My Tasks, Inbox and Calendar for their assignee.

**Database (`006_task_tree.sql`):**

- `tasks.parent_id` and `depth`, with triggers for the tree rules: same project, no loops, at most 5 levels, a moved branch follows its parent and is re-keyed, deletes cascade.
- The `subtasks` table is converted into child tasks and dropped. Each keeps its title, done → Done, assignee, due date, note (HTML-escaped), order and archived state.
- Tested on an upgraded database holding real checklist sub-tasks.

**API:**

- Tasks carry `parent` and `depth`.
- `/api/tasks/:id/subtasks` lists and creates child tasks, and `/…/subtasks/:sid` updates and deletes them. Older clients' `done` flag is still accepted.
- Archive and restore cover the branch, and a delete removes it.
- Sync writes a parent before its sub-tasks in the same batch.
- Tree violations return 400 `invalid_tree` with a clear message.

**Bug fixed (pre-existing):** a database error in one sync op (for example a duplicate value) failed the whole batch at COMMIT, because each op's queries ran on the outer transaction instead of its savepoint. Only the failing op is rejected now.

**App:**

- Boards, lists, timelines and the workspace task list show top-level tasks with a sub-task progress badge.
- List rows expand into an indented tree, and each sub-task row can be completed, opened and expanded.
- The drawer has a parent path breadcrumb (deep paths collapse to first … parent) and a **Parent** field with **Move under…** and **No parent**, offering only valid targets.
- The drawer lists sub-tasks as full tasks with key, due date, assignee and their own progress. "Add sub-task" stops at level 5, with a note saying so.
- My Tasks, Calendar, Search and workload include assigned sub-tasks, with a "↖ parent" hint.
- Filters search all tasks, then fold sub-tasks under their parents.
- Duplicate, repeat and duplicate-project copy the whole branch.
- The new-task dialog still takes quick sub-tasks, which are created as child tasks.
- Offline/demo data with checklist sub-tasks is converted on load the same way as the database migration.

**Tests:**

- Core: 101 (was 86). Enterprise: 90. Platform: 132.
- Browser check: expanding the tree, adding sub-tasks down to level 5, the breadcrumb, server persistence and My Tasks.

## 2026-12-01 — Fix: database container unhealthy on a Linux server

- **Cause:** `/srv/gr8r/postgres` was created owned by root with mode 750 (by `deploy.sh` and the DEPLOY.md steps). Postgres runs as uid 70 inside the container, couldn't enter the folder, and never initialised, so `db` stayed unhealthy. Docker Desktop on macOS hides this, so the local deploy worked.
- **Fix:** `deploy.sh` (and DEPLOY.md) now give the folder to uid 70 with mode 700.

## 2026-12-01 — Fix: "pull access denied for gr8r/api" on first deploy

- **Cause:** Compose tried to pull the app images (`gr8r/api`, `gr8r/web`) from Docker Hub instead of building them; they exist only when built from this repo.
- **Fix:** `web`, `migrate`, `api` and `worker` now use `pull_policy: ${PULL_POLICY:-build}`, so they are always built locally. Set `PULL_POLICY=always` to use images pushed to your own `REGISTRY`.
- `deploy.sh install` now runs `docker compose build` before `up`.

## 2026-12-01 — Cloudflare Tunnel deployment

- **`compose.yaml`:** a new optional `cloudflared` service (profile `tunnel`, token from `CLOUDFLARE_TUNNEL_TOKEN`). `PUBLISH_IP` lets Caddy's ports bind to `127.0.0.1`.
- **`deploy/caddy/Caddyfile`:** the client IP comes from `Cf-Connecting-IP`, trusted only from private-network proxies. `X-Forwarded-For` / `X-Real-IP` are then set to that single address, so per-IP limits and audit IPs can't be spoofed.
- **`.env.example` and DEPLOY.md:** tunnel settings and steps.
- **Checked:** `docker compose config` with and without the tunnel profile. The live-updates heartbeat (25 s) is within Cloudflare's 100 s idle timeout.

## 2026-12-01 — Telegram notifications (personal and group/channel)

Requested: include Telegram as a notification channel. The choice was both personal notifications and group/channel posts.

- **One platform bot**, under Admin → Platform → Integrations → Telegram bot:
  - token from @BotFather, encrypted and write-only (`telegramBotToken`)
  - an optional self-hosted Bot API server URL
  - "Let people get their notifications on Telegram"
  - **Test bot**: runs `getMe`, stores the bot's @username, and removes a stale webhook left by another system
- **No public URL needed:** the worker polls `getUpdates` (job `telegram-updates`, every 5 s). The offset is kept per bot, so switching bots is safe. The worker loop now ticks every 5 s instead of 30 s; every job keeps its own interval.
- **Personal notifications:**
  - **Linking:** a user chooses **Connect Telegram** in Settings → Notifications → Telegram. This opens `t.me/<bot>?start=<code>`, a one-time code valid for 15 minutes; only its hash is stored. Pressing **Start** links the account, and the settings page notices within 3 s.
  - **Bot commands:** `/stop` unlinks; `/chatid` replies with a group's chat ID and topic ID.
  - **What's sent:** assignments, @mentions, comments and due-date reminders. Users can switch each off with `tg_assign`, `tg_mention`, `tg_comment` and `tg_due`.
  - **Message format:** HTML with user text escaped, and an "Open task" button when the app URL is public https.
  - **Errors** such as "bot was blocked by the user" are shown on the user's settings page.
- **Delivery:** the worker job `notification-emails` is now `notification-delivery`. It sends email and Telegram independently, using the outbox columns `email_state` and `telegram_state`.
- **Group/channel connections:** a new **Telegram** connection type alongside Slack, Teams, Discord and webhooks. It has a chat ID (or @channel) and an optional forum topic ID, and posts through the platform bot with per-connection events and workspace scope.
- **Database (`005_telegram.sql`):**
  - `telegram_links` (user ↔ chat, username, last error)
  - `telegram_link_codes` (hashed, expiring)
  - `notifications.telegram_state`
  - The pending-delivery index now covers both channels.
- **Privacy:** personal data export includes the Telegram link; account erasure removes the link and any codes.
- **API:**
  - `GET` / `DELETE /api/me/telegram`
  - `POST /api/me/telegram/link`
  - `POST /api/platform/telegram/test`
- **Bug caught in the browser check:** the settings page imported the Telegram actions module before the actions table existed (a circular import), which broke start-up. State and UI now live in `src/features/telegram.js`, and the actions in `src/actions/telegram.js`.
- **Tests:**
  - Platform suite: 132 checks (was 104). It runs against a fake Telegram Bot API and covers token checks, linking, invalid and reused codes, `/chatid` with topics, offset handling, delivery and escaping, preferences, the blocked-bot error, group posts, `/stop`, disconnect and encryption at rest.
  - Core: 86.
  - Enterprise: 90.
  - All settings and admin screens were checked in a browser.

## 2026-12-01 — Toasts move to Sonner (app and admin console)

Requested: update toast notifications with the best package.

- **Package:** [Sonner](https://sonner.emilkowal.ski) 2, the most widely used toast component. It's React-only, so the plain-JavaScript app hosts it as a small React island.
- **Main app (`src/ui/toast.js`, new `src/ui/toaster.js`):**
  - The existing `toast(message, { kind, action, onAction, ms })` API is unchanged, so all 110 call sites work as before.
  - New options: `description`, the kinds `warn`, `loading` and `plain`, and `id` to update a toast in place (e.g. "Uploading…" → "Uploaded"). `toast()` returns the id; `toast.dismiss(id)` closes one.
  - Toasts stack, expand on hover, can be swiped away and pause while hovered. Action toasts ("Undo", "Try again") stay for 6 s.
  - They follow the app's light/dark setting, use the app's colours and Lucide icons, and sit above the bottom navigation on phones.
  - React + Sonner (~80 KB gzipped) is a separate chunk loaded once the app is idle after start-up. Toasts raised before then are queued, so the first screen is no slower.
  - The app's "reduce motion" preference turns off the slide animation. The old toast CSS is removed, as is the duplicate `aria-live` region (Sonner provides its own).
  - Dependencies: `react`, `react-dom` and `sonner`, locked in `bun.lock` with Bun 1.3, as in the Dockerfile.
- **Admin console:** the status bar is replaced by Sonner toasts (success in green; errors in red, kept for 7 s), with a close button and the system light/dark theme.
- **Content-Security-Policy:** no change needed. Sonner's injected styles are allowed by the existing `style-src 'unsafe-inline'` in both policies.
- **Verified in a browser:** stacking, an Undo action, loading → success update, a toast queued before Sonner loaded, dark mode, mobile placement, and admin success and error toasts in light and dark. Lint, format and production builds pass.

## 2026-12-01 — Admin-managed email (multiple providers, routing, templates) and integration connections

Requested: everything is managed by the admin as dynamic integrations; multiple SMTP services, chosen per module; email templates editable by the admin.

**Database (`004_email_integrations.sql`):**

- `email_providers`: any number of SMTP servers or email webhooks. `config` jsonb holds host, port, security, user, From name and address, Reply-to and webhook URL. `secrets` (password, token) are AES-256-GCM encrypted and write-only. One default provider. The last test result is stored.
- `email_routes`: one row per module (`auth`, `security`, `invitations`, `notifications`, `system`), each with a provider and a fallback. NULL provider means the default.
- `email_templates`: overrides of the built-in templates (subject, HTML, text, on/off, version).
- `email_log`: every send, with template, module, provider, recipient, status (`sent` / `failed` / `logged` / `skipped`), failover flag and error.
- `notifications.email_state`: the outbox for notification emails. Existing rows are marked `skipped`.
- **Upgrade:** the 003 single email setting becomes the default provider, and Slack plus webhooks become integration connections. Encrypted values are moved as they are.

**Email (`lib/mailer.ts`, `lib/email-templates.ts`, `lib/email-admin.ts`):**

- `sendTemplate(key, to, data)` renders the template (the override, else the built-in) inside the editable base layout, then sends through the module's provider and falls back on failure. Every attempt is logged. It never throws.
- Fallback chain: route provider (or the default), then the route fallback. With no providers, `MAIL_WEBHOOK_URL`, else log only.
- **Template syntax:**
  - `{{var}}`: HTML-escaped
  - `{{{var}}}`: raw
  - `{{#if var}}…{{else}}…{{/if}}`
  - Brand variables are always available: product and company name, colour, logo, copyright, support email, app URL.
- **Built-in templates:**
  - `auth.verify_email`, `auth.password_reset`
  - `security.password_changed`, `security.two_factor_changed`
  - `invitations.member_invite`
  - `notifications.task_assigned`, `notifications.mentioned`, `notifications.commented`
  - `system.test`
  - `layout.base`
- **New emails:**
  - Security alerts on password change or reset and on 2FA on/off, with the time and IP (`lib/security-mail.ts`).
  - Notification emails for assignment, @mention and comment. These honour each user's `email_assign` / `email_mention` / `email_comment` preferences (defaults on / on / off).
- **Notification emails are sent by a new worker job, `notification-emails`** (every 20 s, outbox on `notifications.email_state`). Mail goes out only after the change is committed, and a slow SMTP server never delays a save.
- **API (super admin):**
  - `/api/platform/email/providers` (CRUD), `providers/:id/test`
  - `/api/platform/email/routes` (GET/PUT)
  - `/api/platform/email/templates`, `templates/:key` (GET / PUT / DELETE = reset), `templates/:key/preview`, `templates/:key/test`
  - `/api/platform/email/log`
  - All changes are audited.

**Integrations (`lib/integrations.ts`):**

- Integrations are now a list of **connections**: Slack, Microsoft Teams, Discord and generic webhooks, as many as needed.
- Each connection has its own events and optional workspace scope.
- Payloads per type:
  - Slack: mrkdwn
  - Teams: MessageCard in the brand colour, with an "Open task" button
  - Discord: embed, with mentions disabled
  - Webhook: JSON signed with `X-Signature`
- Chat webhook URLs and signing secrets are encrypted (`conn:<id>:url|secret`). Removing a connection deletes its secrets.

**Admin console:**

- **Platform → Email** now has four tabs: Providers (add, edit, test, make default), Routing (provider and fallback per module), Templates (editor with live preview in a sandboxed frame, variables list, send test, reset, on/off, editable layout) and Delivery log (filters).
- **Platform → Integrations** is a connections editor.
- The overview shows the providers, 24-hour delivery and failover counts, and connections.

**Bug fixed (pre-existing):** zod v4's `.partial()` still applies field defaults. As a result, a partial `PATCH /api/admin/settings` (for example, changing only "guests allowed") silently reset `require2fa` and other policies to their defaults, and SSO connection edits could reset `enforce` / `jit`. The new `patchOf()` (`lib/schemas.ts`) builds patch schemas without defaults. Regression tests were added.

**Also:** demo-seeded notifications are marked as never-emailed.

**Tests:**

- Platform suite: 104 checks (was 58). It runs against two SMTP sinks and covers per-module routing, failover, the log, template override, disable, reset and layout, previews, security alerts, notification emails and preferences, Teams/Discord payloads, workspace scoping and secret cleanup.
- Enterprise: 90 (was 88).
- Core: 86.
- The 003 → 004 upgrade path was verified with real old-style settings.

## 2026-11-29 — Avengers Portal branding and super-admin platform controls

Requested:

- The project is called **Avengers Portal** (company **Avengers**).
- Company name, copyright, logo, email/SMTP, storage and every other credential or integration must be controlled by a **super admin**.

**Database (`003_platform.sql`):**

- `users.is_super_admin`
- `platform_settings`: branding, email, storage, integrations and general groups. Values are jsonb; secrets are AES-256-GCM encrypted and write-only.
- `platform_assets`: logo, dark logo, icon and favicon, stored in the database, max 1 MB.
- `integration_deliveries`: the delivery log.

**Server modules:**

| Module                | Role                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/platform.ts`     | schemas with the Avengers Portal defaults; 15 s cache with a Redis invalidation broadcast; encrypted secrets; super-admin guard and bootstrap (first account, or `SUPERADMIN_EMAILS`) |
| `lib/mailer.ts`       | rewritten: SMTP via nodemailer, webhook, or log; branded HTML and text emails                                                                                                         |
| `lib/storage.ts`      | the driver is resolved from platform settings (`env` / `local` / `s3`) and rebuilt when they change; `driverFor()` tests a configuration without activating it                        |
| `lib/integrations.ts` | Slack and HMAC-signed webhooks; activity → events; private projects excluded                                                                                                          |
| `lib/brand-assets.ts` | generated monogram and wordmark SVGs; uploaded SVGs containing scripts are rejected                                                                                                   |

**API:**

- `GET /api/branding` and `/api/branding/asset/:name` (public)
- `/api/platform/*`: settings, assets, email/storage/integration tests, overview, users, workspaces, audit
- `/api/auth/me` now returns `isSuperAdmin`
- Registration honours the platform sign-up mode and allowed domains

**Worker:** new `integrations` job (every 30 s, cursor-based). `--once` now exits cleanly.

**Admin console:** a new **Platform** section for super admins: Overview, Branding (with uploads), Email (SMTP + test), File storage (+ connection test), Integrations, Sign-up & access, Users & super admins, Platform audit log. The console itself is branded.

**SPA (`scripts/patch-branding.mjs`):**

- new `src/core/brand.js`, loaded before the first render
- logo and app mark (`icons.js`), sign-in footer (copyright, terms, privacy, support), page title, onboarding workspace-URL host and copy, design-system page, copied links (current host)
- the demo email pre-fill is removed
- `index.html` title and description, and the favicon (indigo "A" monogram)
- announcement banner

**Config:**

- `compose.yaml` and `.env.example`: `SUPERADMIN_EMAILS`; `TOTP_ISSUER` empty means the product name.
- SMTP and integration credentials are configured in the console rather than `.env`.

**Bugs found while testing:**

- The webhook cursor lost microseconds, because postgres.js serialised a timestamptz parameter through JS `Date`; this re-delivered the last event. It's now passed as text.
- `platform()` evaluated `sql()` as a default argument even on a cache hit, which broke the worker.
- The worker's `--once` mode hung on the Redis subscription.

**Tests:** new `platform-test.ts`, 58 checks, against a real SMTP sink, an S3-compatible server and a webhook receiver that verifies the HMAC. The core (86) and enterprise (88) suites still pass.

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
