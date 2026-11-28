-- Enterprise features: audit trail, TOTP 2FA, SSO (OIDC/SAML), SCIM provisioning,
-- workspace security/retention policies, background job bookkeeping.

-- ============================================================ audit trail (append-only)
CREATE TABLE audit_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  short_id REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id      short_id REFERENCES users(id) ON DELETE SET NULL,
  actor_email   text,                                   -- kept even if the user is later erased
  action        text NOT NULL,                          -- auth.login, member.role_changed, sso.updated ...
  target_type   text,
  target_id     text,
  ip            inet,
  user_agent    text,
  request_id    text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_ws_idx     ON audit_events(workspace_id, created_at DESC);
CREATE INDEX audit_actor_idx  ON audit_events(actor_id, created_at DESC);
CREATE INDEX audit_action_idx ON audit_events(action, created_at DESC);

-- Rows can be inserted and (by retention jobs) deleted, never edited.
CREATE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_events are immutable'; END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_immutable();

-- ============================================================ users: 2FA, lifecycle
ALTER TABLE users
  ADD COLUMN totp_secret_enc   text,                    -- AES-256-GCM, see lib/crypto.ts
  ADD COLUMN totp_pending_enc  text,                    -- secret awaiting first confirmation
  ADD COLUMN totp_enabled_at   timestamptz,
  ADD COLUMN totp_last_step    bigint,                  -- replay protection
  ADD COLUMN recovery_codes    text[] NOT NULL DEFAULT '{}',   -- sha256 hashes, consumed on use
  ADD COLUMN deleted_at        timestamptz;             -- GDPR erasure (row kept, PII scrubbed)

UPDATE users SET totp_enabled_at = NULL WHERE tfa_enabled;   -- the old flag was UI-only
ALTER TABLE users DROP COLUMN tfa_enabled;

-- ============================================================ workspace policies
-- settings.security  = { require2fa: bool, ssoEnforced: bool, sessionTtlDays: int, allowedEmailDomains: [] }
-- settings.retention = { activityDays, auditDays, notificationsDays, archivedPurgeDays, deletedFilesDays }
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE workspace_members ADD COLUMN external_id text;   -- SCIM externalId
ALTER TABLE workspace_members ADD COLUMN provisioned_by text CHECK (provisioned_by IN ('scim', 'sso', 'invite', 'owner'));
CREATE UNIQUE INDEX wm_external_idx ON workspace_members(workspace_id, external_id) WHERE external_id IS NOT NULL;

ALTER TABLE teams ADD COLUMN external_id text;               -- SCIM group externalId
CREATE UNIQUE INDEX teams_external_idx ON teams(workspace_id, external_id) WHERE external_id IS NOT NULL;

-- ============================================================ SSO
CREATE TABLE sso_connections (
  id              short_id PRIMARY KEY DEFAULT new_id('sso'),
  workspace_id    short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type            text NOT NULL CHECK (type IN ('oidc', 'saml')),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  domains         citext[] NOT NULL DEFAULT '{}',        -- email domains routed to this IdP
  enabled         boolean NOT NULL DEFAULT true,
  enforce         boolean NOT NULL DEFAULT false,        -- block password login for these domains
  jit             boolean NOT NULL DEFAULT true,         -- create members on first sign-in
  default_role    workspace_role NOT NULL DEFAULT 'member' CHECK (default_role <> 'owner'),
  -- OIDC
  oidc_issuer     text,
  oidc_client_id  text,
  oidc_client_secret_enc text,
  oidc_scopes     text NOT NULL DEFAULT 'openid email profile',
  -- SAML
  saml_entry_point text,                                 -- IdP SSO URL
  saml_idp_issuer  text,                                 -- IdP entityID
  saml_idp_cert    text,                                 -- PEM / base64 signing certificate
  created_by      short_id REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (type <> 'oidc' OR (oidc_issuer IS NOT NULL AND oidc_client_id IS NOT NULL)),
  CHECK (type <> 'saml' OR (saml_entry_point IS NOT NULL AND saml_idp_cert IS NOT NULL))
);
CREATE TRIGGER sso_touch BEFORE UPDATE ON sso_connections FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX sso_domains_idx ON sso_connections USING gin(domains);

CREATE TABLE identities (
  connection_id short_id NOT NULL REFERENCES sso_connections(id) ON DELETE CASCADE,
  subject       text NOT NULL,                           -- OIDC sub / SAML NameID
  user_id       short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_login_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, subject)
);
CREATE INDEX identities_user_idx ON identities(user_id);

-- ============================================================ SCIM bearer tokens
CREATE TABLE scim_tokens (
  id           short_id PRIMARY KEY DEFAULT new_id('scim'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  prefix       text NOT NULL,                            -- first chars, for display
  created_by   short_id REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ============================================================ background jobs
CREATE TABLE job_runs (
  name        text PRIMARY KEY,
  last_run_at timestamptz,
  last_ok_at  timestamptz,
  last_error  text,
  last_stats  jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Tombstones so deletions of blobs in object storage can be retried safely by the worker
CREATE TABLE blob_deletions (
  storage_key text PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  attempts    int NOT NULL DEFAULT 0
);
