# Database (PostgreSQL 19)

Migrations live in `server/db/migrations/`. They are plain SQL, applied in filename order by `server/scripts/migrate.ts`.

- Each migration runs in a transaction.
- A checksum is stored in `schema_migrations`.
- A Postgres advisory lock means many replicas can boot at once safely.

Migrations are **forward-only**: never edit an applied file; add a new one.

| File                         | Contents                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------- |
| `000_extensions.sql`         | `pgcrypto` (random ids)                                                                      |
| `001_init.sql`               | core schema                                                                                  |
| `002_enterprise.sql`         | audit, 2FA, SSO, SCIM, policies, jobs                                                        |
| `003_platform.sql`           | super admins, platform settings, brand assets, integration deliveries                        |
| `004_email_integrations.sql` | email providers, routes, templates, log; notification email outbox; integration connections  |
| `005_telegram.sql`           | Telegram account links, one-time link codes, Telegram delivery state                         |
| `006_task_tree.sql`          | nested sub-tasks: `tasks.parent_id` + `depth`, tree rules, conversion of checklist sub-tasks |
| `007_workflow.sql`           | workspace statuses and labels; `tasks.status` → text FK, `tasks.status_category`             |
| `008_assignment.sql`         | "Assigned by" list (`workspace_assigners`); `tasks.assigned_by_user/option`, `assigned_at`   |

## Conventions

- **Ids** are short text (`short_id` domain, `^[A-Za-z0-9_-]{1,64}$`), e.g. `t12`, `p1`, `m3`. The SPA generates ids client-side, so they're text rather than UUIDs. Server-generated ids come from `new_id(prefix)`.
- **Vocabulary mirrors `src/core/constants.js`:**
  - task status `backlog | todo | progress | review | done`
  - priority `urgent | high | medium | low | none`
  - project status `planning | active | risk | hold | complete`
  - roles `owner | admin | member | guest`
- **Timestamps** are `timestamptz` in the database and epoch milliseconds in the SPA. **Dates** are `date` in the database and `YYYY-MM-DD` strings in the SPA.
- **`extra jsonb`** on projects, tasks, comments, events and views keeps UI-only fields round-tripping without schema changes.

## Core tables (001)

| Table               | Notes                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`             | email (citext, unique), bcrypt `password_hash` (NULL for invited/SSO-only users), profile, `prefs`, `notif_prefs`, `recent_searches`                                        |
| `sessions`          | server-side sessions behind the JWT; `revoked_at`, `expires_at`, `last_used_at`                                                                                             |
| `auth_tokens`       | sha256 of single-use tokens: verify / reset / invite                                                                                                                        |
| `workspaces`        | name, unique `url`, colour, plan, `settings jsonb` (security + retention policies, added in 002)                                                                            |
| `workspace_members` | role, status `active/invited/deactivated`, `team_id`; partial unique index = one owner per workspace                                                                        |
| `teams`             | per workspace                                                                                                                                                               |
| `projects`          | key unique per workspace, status, team, lead, dates, `is_private`, milestones jsonb, `position` (projOrder), `task_seq`, `archived_at`                                      |
| `project_members`   | membership; drives visibility of private projects                                                                                                                           |
| `tasks`             | key unique per workspace (`WEB-103`), status, priority, assignee, dates, estimate, labels[], deps[], `position`, `completed_at`, `archived_at`, generated `search tsvector` |
| `favorites`         | per user (project/task); the SPA's `fav` flag                                                                                                                               |
| `comments`          | body (plain text), `reactions jsonb` `{emoji: [userIds]}`                                                                                                                   |
| `files`             | metadata; `storage_key` points into blob storage (NULL for metadata-only seed files)                                                                                        |
| `events`            | calendar events                                                                                                                                                             |
| `saved_views`       | per user                                                                                                                                                                    |
| `activity`          | append-only feed                                                                                                                                                            |
| `notifications`     | per recipient                                                                                                                                                               |
| `invoices`          | read-only billing history                                                                                                                                                   |

### Triggers and invariants

| Trigger                | Effect                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `touch_updated_at`     | maintains `updated_at`                                                                                                        |
| `assign_task_key`      | issues `KEY-<n>` (steps of 3, like the seed) when the client sends no key, and keeps `task_seq` ahead of client-supplied keys |
| `sync_task_completion` | sets or clears `completed_at` with `status = 'done'`                                                                          |

**Indexes:** board order `(project_id, status, position)`, assignee/due, GIN on labels, full-text `search`, and trigram on title.

## Enterprise tables (002)

| Table / change        | Notes                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit_events`        | append-only; an `UPDATE` trigger raises (immutable). Indexed by workspace, actor and action. Retention deletes are allowed                                                                                  |
| `users` +             | `totp_secret_enc` and `totp_pending_enc` (AES-GCM), `totp_enabled_at`, `totp_last_step` (replay guard), `recovery_codes[]` (sha256), `deleted_at` (GDPR erasure). The old UI-only `tfa_enabled` was dropped |
| `workspace_members` + | `external_id` (SCIM), `provisioned_by`                                                                                                                                                                      |
| `teams` +             | `external_id` (SCIM groups)                                                                                                                                                                                 |
| `sso_connections`     | type `oidc/saml`, `domains citext[]`, `enabled`, `enforce`, `jit`, `default_role`, OIDC issuer/client/secret (encrypted), SAML entry point/issuer/cert                                                      |
| `identities`          | (connection, subject) → user                                                                                                                                                                                |
| `scim_tokens`         | sha256 hash + display prefix; revocable                                                                                                                                                                     |
| `job_runs`            | worker bookkeeping: last run, last error, stats                                                                                                                                                             |
| `blob_deletions`      | tombstones for storage deletes, retried by the worker                                                                                                                                                       |

## Platform tables (003)

| Table / change           | Notes                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users` +                | `is_super_admin`: platform-wide administration. Bootstrap: first account, or `SUPERADMIN_EMAILS`. The last super admin can't be removed                                |
| `platform_settings`      | one row per group (`branding`, `email`, `storage`, `integrations`, `general`): `value` jsonb (validated by zod), `secrets` jsonb of AES-256-GCM ciphertexts, `version` |
| `platform_assets`        | `logo`, `logo_dark`, `icon`, `favicon` as bytea (max 1 MB), mime type, sha256 (used as ETag/cache key)                                                                 |
| `integration_deliveries` | connection delivery log: target (connection id), event, HTTP status, error, duration                                                                                   |

## Assigned by and assigned date (008)

- `workspace_assigners (workspace_id, id, name, position)`: ids are `ab-…`, names unique per workspace.
- `tasks.assigned_by_user` (FK users, `ON DELETE SET NULL`) **or** `tasks.assigned_by_option` (FK to `workspace_assigners`, `ON DELETE SET NULL (assigned_by_option)`); a check allows at most one. The API exposes them as one field, `assignedBy`.
- `tasks.assigned_at date`: the `tasks_assigned_at` trigger sets today on insert with an assignee, and on a change of assignee unless the same update sets the date.

## Workflow: statuses and labels (007)

| Table                | Columns                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------- |
| `workspace_statuses` | `(workspace_id, id)` PK, `name` (unique per workspace), `color`, `category`, `position` |
| `workspace_labels`   | `(workspace_id, id)` PK, `name` (unique per workspace), `color`, `position`             |

- `category` is `not_started`, `active` or `done`. Anything that means "complete" (completion time, overdue, reminders, progress, workload) uses `tasks.status_category`, never the status id.
- `tasks.status` references `workspace_statuses (workspace_id, id)` with `ON UPDATE CASCADE`; an unknown status raises HINT `workflow` (API: 400).
- Triggers: `tasks_category` sets `status_category` on insert/update; `workspace_statuses_category` re-categorises tasks (and their `completed_at`) when a status changes category; `workspaces_workflow` seeds defaults for new workspaces via `seed_workflow()`.
- Colours are palette keys (`gray`, `blue`, `teal`, `green`, `amber`, `orange`, `red`, `rose`, `violet`, or the original `st-*` keys).
- The old `task_status` enum is dropped.

## Nested sub-tasks (006)

Every sub-task is a full task with `parent_id`; they nest up to 5 levels (`depth` 0–4). The rules are enforced by triggers, so sync, REST and scripts all behave the same:

| Rule                                                               | How                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Same workspace and project as the parent                           | `task_tree_guard` (BEFORE INSERT/UPDATE)                                      |
| No loops (a task under its own branch)                             | recursive ancestor check in `task_tree_guard`                                 |
| At most 5 levels, also when a whole branch is moved                | `depth` = parent's + 1, checked ≤ 4; `task_tree_cascade` re-levels the branch |
| Moving a task to another project takes its branch, with fresh keys | `task_tree_cascade` + `next_task_key()`                                       |
| Deleting a task deletes its branch                                 | `parent_id … ON DELETE CASCADE`                                               |
| Archiving / restoring a task covers its branch                     | `putTask` (restores only sub-tasks archived together with it)                 |

Violations raise `P0001` with HINT `task_tree`; the API answers 400 `invalid_tree` with the message (sync: per-op rejection). The old `subtasks` table was converted (title, done → Done, assignee, due date, note → description, order, archived state) and dropped.

## Telegram tables (005)

| Table / change        | Notes                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `telegram_links`      | `user_id` → private `chat_id` (unique), username, first name, linked at, last send error |
| `telegram_link_codes` | sha256 of one-time `/start` codes, owner, expiry (15 minutes)                            |
| `notifications` +     | `telegram_state`: Telegram outbox next to `email_state`                                  |
| `platform_settings`   | `integrations.value.telegram` (enabled, username, apiUrl); secret `telegramBotToken`     |

## Email tables (004)

| Table / change      | Notes                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email_providers`   | SMTP or webhook; `config` jsonb, `secrets` jsonb (encrypted `password` / `token`), `enabled`, one `is_default`, last test                                                 |
| `email_routes`      | `module` (auth, security, invitations, notifications, system) → `provider_id` (NULL = default) and `fallback_id`                                                          |
| `email_templates`   | admin overrides of built-in templates by key: subject, html, text, enabled, version                                                                                       |
| `email_log`         | every send: template, module, provider, recipient, subject, status, failover, error, message id                                                                           |
| `notifications` +   | `email_state` (NULL = pending, `sent`, `skipped`, `failed`): outbox for the `notification-emails` job                                                                     |
| `platform_settings` | `integrations.value.connections[]` (Slack/Teams/Discord/webhook); secrets `conn:<id>:url` / `conn:<id>:secret`; the `email` group is retired (moved to `email_providers`) |
