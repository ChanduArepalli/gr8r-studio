# Deploying gr8r studio

Everything runs in Docker on one or more Linux VMs. The stack is one `docker compose` project.

```
            Internet ──443/80──▶ caddy (TLS, HTTP/3, security headers)
                                   │            │
                     /api /admin /_next      everything else
                                   ▼            ▼
                         api × N (Next.js)    web (SPA, nginx)
                           │   │    │
          ┌────────────────┘   │    └──────────────┐
          ▼                    ▼                   ▼
   db (PostgreSQL 19)    redis (rate limits,   media: VM folder (local)
          ▲               real-time fan-out)     or S3 / MinIO / R2
          │
   worker (retention, reminders, cleanup) · backup (nightly pg_dump → VM folder) · migrate (one-shot)
```

`db`, `redis` and `minio` sit on an internal network with no route to the outside. The only published ports are Caddy's 80 and 443.

## 1. Provision the VM

- Ubuntu 24.04 / Debian 12 / RHEL 9, with **4 vCPU / 8 GB RAM / 80 GB SSD** as a starting size for about 500 active users.
- Docker Engine 27+ with the Compose plugin: `curl -fsSL https://get.docker.com | sh`
- Firewall: allow 22 (from your admin IPs), 80 and 443. Nothing else.
- DNS: an `A`/`AAAA` record for your domain pointing at the VM.

```bash
sudo mkdir -p /srv/gr8r/{postgres,media,backups,minio}
sudo chmod 750 /srv/gr8r/*
sudo chown -R 1000:1000 /srv/gr8r/media     # the API runs as uid 1000 ("node")
sudo chown -R 70:70 /srv/gr8r/postgres && sudo chmod 700 /srv/gr8r/postgres   # postgres runs as uid 70
```

## 2. Configure

```bash
git clone <your repo> /opt/gr8r && cd /opt/gr8r
cp .env.example .env
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')|" .env
sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
sed -i "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=$(openssl rand -hex 24)|" .env
nano .env        # DOMAIN, APP_URL, storage, mail webhook
chmod 600 .env
```

> **Back up `ENCRYPTION_KEY`** somewhere safe, such as a password manager or vault. Without it, stored 2FA seeds and SSO client secrets can't be decrypted.

## 3. Start

```bash
docker compose up -d --build
docker compose ps                    # every service healthy; migrate "exited (0)"
curl -s https://$DOMAIN/api/ready    # {"ok":true,"checks":{...}}
```

Create the first account at `https://$DOMAIN/#signup` (temporarily set `SIGNUP_MODE=open`, then switch it back to `invite`), or seed the demo with `SEED_DEMO=true`.

## Cloudflare Tunnel (no open ports)

**Quickest path:** on the server, clone the `production` branch and run `./deploy.sh install`. It asks for the hostname, the tunnel token and your email, generates every secret into `.env`, and then builds, starts and checks the stack. Afterwards use `./deploy.sh update`, `status`, `backup`, `logs`, `close-signup` and `stop`.

The manual steps are:

Cloudflare terminates HTTPS and the server connects out to Cloudflare, so it needs no public IP and no inbound ports.

1. Cloudflare Zero Trust → Networks → Tunnels → **Create a tunnel** (Cloudflared) → copy the token.
2. In the tunnel, add a **public hostname** (e.g. `portal.avengers.com`) → service `HTTP` → URL `caddy:80`.
3. In `.env`: `DOMAIN=:80`, `APP_URL=https://portal.avengers.com`, `PUBLISH_IP=127.0.0.1`, `CLOUDFLARE_TUNNEL_TOKEN=<token>`.
4. `docker compose --profile tunnel up -d --build`

Caddy takes the visitor's IP from `Cf-Connecting-IP` (only from the private-network tunnel), so rate limits and audit logs see real users. Cloudflare's free plan limits uploads to 100 MB; keep `MAX_UPLOAD_MB` at or below it.

## Media storage: VM folder or S3

|                  | `STORAGE_DRIVER=local`                                                                    | `STORAGE_DRIVER=s3`                                           |
| ---------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Where files live | `MEDIA_DIR` on the VM, bind-mounted into every API replica and the worker                 | AWS S3, MinIO, Cloudflare R2, Wasabi, Backblaze B2            |
| Scaling          | Replicas on **one** VM. For several VMs, put `MEDIA_DIR` on a shared NFS/EFS/CephFS mount | Any number of VMs                                             |
| Backup           | Snapshot or `rsync` the folder                                                            | Bucket versioning + lifecycle rules                           |
| Config           | `MEDIA_DIR=/srv/gr8r/media`                                                               | `S3_BUCKET`, `S3_REGION`, keys, and `S3_ENDPOINT` for non-AWS |

**Self-hosted S3 with MinIO** on the same VM: set `STORAGE_DRIVER=s3`, `S3_ENDPOINT=http://minio:9000`, `S3_FORCE_PATH_STYLE=true` and strong `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, then run:

```bash
docker compose --profile minio up -d
```

`minio-init` creates the private bucket. MinIO data lives in `MINIO_DIR`.

**Switching drivers later:** copy the objects across, keeping the same keys. The database stores only the opaque key (`ab/AbCd…`), so a plain sync works:

```bash
aws s3 sync /srv/gr8r/media s3://$S3_BUCKET/$S3_PREFIX
```

Then change `STORAGE_DRIVER` and restart `api` and `worker`.

Files are always streamed through the API after a permission check. Buckets stay private.

## Scaling

- **More API capacity:** raise `API_REPLICAS` and run `docker compose up -d`. API replicas are stateless: sessions are in Postgres, rate limits and real-time events in Redis. Caddy balances across replicas by Docker DNS.
- **Database connections:** keep `API_REPLICAS × DATABASE_POOL_MAX + 10` under `PG_MAX_CONNECTIONS`.
- **Several VMs:** use S3 storage and a managed Postgres 19 and Redis (point `DATABASE_URL`/`REDIS_URL` there and drop the `db`/`redis` services). Run the same compose file on each VM behind a cloud load balancer, or front them with one Caddy. Keep one `worker`; extra workers are safe because jobs use advisory locks, but they're unnecessary.
- **Global users:** put a CDN such as Cloudflare in front of Caddy for TLS termination near users and static caching. The SPA's `/assets/*` are immutable and cache for a year.

## Upgrades (zero downtime for the API)

```bash
git pull
docker compose build
docker compose up -d migrate                        # forward-only migrations, advisory-locked
docker compose up -d --no-deps --wait api worker web
```

Docker replaces API replicas one by one. Caddy retries on another replica during the swap (`lb_retries`). Pin `APP_VERSION` to a release tag in production.

## Backups and restore

- **Database:** the `backup` service writes `gr8r-<timestamp>.dump` (pg_dump custom format plus a `.sha256` checksum) to `BACKUP_DIR` every night at `BACKUP_HOUR` UTC, keeping `BACKUP_KEEP_DAYS` days.
  - Run one now: `docker compose run --rm backup now`
- **Off-site:** sync `BACKUP_DIR` (and `MEDIA_DIR` for local storage) to another region:
  ```cron
  0 3 * * * rclone sync /srv/gr8r/backups remote:gr8r-backups
  ```
- **Restore** (destructive):
  ```bash
  ./deploy/backup/restore.sh /srv/gr8r/backups/gr8r-20261127T020000Z.dump
  ```
- **Point-in-time recovery:** for RPO under 24 h, use a managed Postgres with PITR, or add WAL archiving (pgBackRest or WAL-G) to the `db` service.
- **Test restores** every quarter on a scratch VM.

## Platform administration (super admin)

Branding, email, storage credentials, integrations and the sign-up policy are managed in the app, not in `.env`. They're under **`https://$DOMAIN/admin` → Platform**, which only super admins see.

- **Who is super admin:**
  - The **first account** created on a fresh installation becomes super admin.
  - Addresses in `SUPERADMIN_EMAILS` are promoted when they sign in.
  - Existing super admins can grant or revoke it under **Users & super admins**.
- **Branding:**
  - company name (default **Avengers**), product name (default **Avengers Portal**), copyright (`{year}` supported), colour, support/terms/privacy links
  - logo, dark logo, icon and favicon uploads
  - used across the app, sign-in pages, emails and authenticator apps
- **Email:**
  - **Providers:** add any number of SMTP servers (SES, SendGrid, Postmark, Mailgun, Microsoft 365, Google Workspace, your own) or email webhooks. One is the default. Use **Send test** on each.
  - **Routing:** choose the provider and a fallback for each module: Account & sign-in, Security alerts, Invitations, Notifications, System. If the provider fails, the fallback is used, and this is marked in the log.
  - **Templates:** edit the subject, HTML and text of every email, and the shared layout. Includes a live preview, a test send, reset to default and on/off.
  - **Delivery log:** every email with its provider, status and errors.
  - With no provider, emails are only written to the server log.
- **File storage:** `env` (the `STORAGE_DRIVER` below), a local folder, or S3-compatible. **Test connection** writes, reads and deletes a probe object.
- **Telegram:**
  - Create a bot with @BotFather (`/newbot`), paste its token under Integrations → **Telegram bot**, tick "Let people get their notifications on Telegram", save, then press **Test bot**.
  - Each user then connects Telegram under Settings → Notifications → Telegram.
  - To post to a group or channel, add the bot there, send `/chatid` in it, and add a **Telegram** connection with that ID.
  - The worker polls Telegram, so no public URL or webhook is required.
- **Integrations:** any number of connections: Slack, Microsoft Teams, Discord, Telegram (through the platform bot) and outbound JSON webhooks signed with `X-Signature: sha256=HMAC(secret, body)`. Each has its own events and, optionally, specific workspaces.
- **Sign-up & access:** open or invite-only, allowed email domains, announcement banner.

Secrets entered there are encrypted with `ENCRYPTION_KEY` and can't be read back, only replaced. **Back up `ENCRYPTION_KEY`.**

## Single sign-on

As a workspace owner or admin, open **`https://$DOMAIN/admin` → Single sign-on**. Connections are routed by email domain. "Require SSO" blocks password sign-in for those domains; the workspace owner keeps break-glass password access.

| Identity provider                         | Type                          | What to enter there                                                                                    | What to enter in gr8r                                       |
| ----------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Okta                                      | OIDC Web app                  | Sign-in redirect URI = the shown `redirectUri`                                                         | Issuer `https://<org>.okta.com`, client ID/secret           |
| Microsoft Entra ID                        | OIDC (App registration → Web) | Redirect URI = `redirectUri`; ID token claims `email`                                                  | Issuer `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| Google Workspace                          | OIDC (OAuth client, Web)      | Authorized redirect URI = `redirectUri`                                                                | Issuer `https://accounts.google.com`                        |
| Okta, Entra ID, ADFS, OneLogin, JumpCloud | SAML 2.0                      | ACS URL and Entity ID from the connection; NameID = email; attributes `email`, `firstName`, `lastName` | IdP SSO URL, IdP entity ID, signing certificate             |

New users are created on first sign-in (JIT) with the connection's default role, unless JIT is off.

## SCIM provisioning (Okta, Entra ID)

1. Go to **Admin → User provisioning** and create a token. Copy it; it's shown once.
2. In the identity provider:
   - **Base URL:** `https://$DOMAIN/api/scim/v2`
   - **Auth:** Bearer token
   - **Okta:** push users and push groups.
   - **Entra ID:** Provisioning → Automatic.
3. Supported operations:
   - **Users:** create, update, deactivate (`active=false` removes access immediately and unassigns open tasks), delete.
   - **Groups:** synced to teams.

## Security features

- **2FA:** TOTP, compatible with any authenticator app, with 10 single-use recovery codes. Admins can require it for the whole workspace under **Admin → Security & retention**.
- **Sessions:** revocable server-side sessions. Password changes and enabling 2FA sign out other devices.
- **Audit log:** every sign-in, failed sign-in, role change, invite, SSO/SCIM change, export and deletion. Immutable (updates are rejected by the database). Export as CSV or NDJSON for Splunk, Sentinel or Elastic.
- **Secrets at rest:** TOTP seeds and OIDC client secrets are encrypted with AES-256-GCM. Passwords are hashed with bcrypt (cost 12). SCIM tokens are stored as SHA-256 hashes.
- **Edge:** HTTPS only, HSTS, CSP, `X-Frame-Options DENY`, no `Server` header.
- **Containers:** read-only root filesystems, no-new-privileges, non-root users (API, worker and web), and a private backend network.
- **Rate limits:** sign-in, sign-up, password reset and 2FA, shared across replicas through Redis.

## Privacy and compliance (GDPR)

- **Right of access / portability:** **Admin → Privacy & account → Download my data** (`GET /api/me/export`).
- **Right to erasure:** **Delete my account**, which requires a password or 2FA code. Personal data is scrubbed; shared content is kept as "Deleted user". Audit entries are kept under legitimate interest.
- **Workspace export:** **Admin → Workspace export**, streamed JSON of the whole workspace.
- **Retention:** **Admin → Security & retention**, applied hourly by the worker:
  - activity history
  - audit log
  - notifications
  - archived projects and tasks (purged together with their files)
  - expired sessions
- **Data residency:** pick the VM and S3 region to match your requirements, for example EU-only.

## Monitoring

- **Liveness:** `GET /api/health`
- **Readiness:** `GET /api/ready` checks the database, migrations, Redis and storage.
- **Metrics:** `GET /api/metrics` returns Prometheus format, with bearer `METRICS_TOKEN`. It covers request latency by route and status, sign-ins by method and result, sync operations, uploads, rate-limit hits, open real-time connections, and Node runtime stats.
- **Logs:** JSON on stdout, with a request id on every line, also returned as the `x-request-id` header.
  - Ship them with the Docker logging driver of your choice (Loki, CloudWatch, Datadog), or read them with `docker compose logs -f api`.
  - Worker job status is in the `job_runs` table.

## Troubleshooting

| Symptom                             | Check                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Caddy can't get a certificate       | DNS points at the VM; ports 80 and 443 are open; `docker compose logs caddy`                                                           |
| `migrate` exited non-zero           | `docker compose logs migrate`. Migrations are transactional, so fix the cause and re-run `docker compose up -d migrate`                |
| Uploads fail with local storage     | `MEDIA_DIR` is owned by uid 1000 (`sudo chown -R 1000:1000 /srv/gr8r/media`)                                                           |
| Invite or reset emails never arrive | Set `MAIL_WEBHOOK_URL`; until then the links are in `docker compose logs api \| grep '\[mail\]'`                                       |
| SSO error on return                 | The redirect URI or ACS URL in the identity provider must match exactly (including `https`); check the audit log for `auth.sso_failed` |
