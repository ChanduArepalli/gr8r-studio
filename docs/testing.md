# Testing

| Suite        | Command (in `server/`)             | Checks | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------ | ---------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core         | `npm run test:smoke`               | 134    | invite links (copy, resend, old link cancelled, admin only), accept-invite for existing accounts needs sign-in, Assigned by options and Assigned date (auto-fill, editable, unchanged when not sent, cleared on delete), workspace statuses and labels (custom Done status completes tasks, in-use status can't be deleted, last Done status protected, member vs admin rights, invalid names), nested sub-tasks (child-before-parent batches, 5-level limit, loops, cross-project parents, branch move/re-key, archive/restore/delete cascade, per-op rejection keeps the rest of a batch), auth, `/api/state` shape = SPA seed shape, sync create/update/delete, permissions and private projects, REST resources, uploads/downloads, search, invites, workspace isolation, logout, JSON round-trip |
| Enterprise   | `npm run test:enterprise`          | 90     | readiness/metrics, Redis rate limits, TOTP enrollment/login/replay/recovery codes, require-2FA policy, OIDC round-trip against a mock IdP (PKCE, nonce, JWKS), domain checks, SSO enforcement, SAML metadata/AuthnRequest/forged-response rejection, SCIM users and groups (Okta and Entra styles), SSE fan-out, audit + CSV/NDJSON export + immutability, workspace and personal exports, erasure, worker retention                                                                                                                                                                                                                                                                                                                                                                                  |
| Platform     | `npx tsx scripts/platform-test.ts` | 132    | super-admin guard and bootstrap, branding + uploads (SVG script rejection), multi-provider email against two SMTP sinks (per-module routing, failover + log, provider tests, template override/disable/reset/layout/preview/escaping, security alerts, notification emails honouring preferences), Telegram against a fake Bot API (linking, codes, /chatid, offsets, delivery, escaping, preferences, blocked bot, group topics, /stop), storage test + switching to S3 and back, Slack/Teams/Discord/HMAC-signed webhook connections via the worker (payload shapes, workspace scoping, no duplicates, secret cleanup), sign-up policy, super-admin grant/revoke, secrets encrypted at rest, platform audit                                                                                         |
| TOTP vectors | (unit)                             | 6      | RFC 6238 Appendix B vectors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Preparing a run:**

- The API must be running with `APP_URL` equal to its own URL and `REDIS_URL` set.
- Re-seed between runs: `npx tsx scripts/seed.ts --force`, then `redis-cli FLUSHALL`.
- The enterprise suite starts a mock OIDC provider on port 4455.

**CI** (`.github/workflows/ci.yml`) runs:

- the SPA lint, format and build
- the API typecheck and build
- both suites against `postgres:19-alpine` and `redis:8-alpine` services
- Docker builds of both images
- `docker compose config`

**Verified in development:**

- both suites against the API running locally
- the production image layout (standalone bundle plus bundled scripts)
- the S3 driver (against an S3-compatible server)
- the SPA's lint, format and production build
