-- Platform administration: super admins, platform-wide settings (branding, email, storage,
-- integrations, sign-up policy) and uploaded brand assets. Secrets are AES-256-GCM encrypted in
-- platform_settings.secrets (see lib/crypto.ts); they are never returned by the API.

ALTER TABLE users ADD COLUMN is_super_admin boolean NOT NULL DEFAULT false;
CREATE INDEX users_super_admin_idx ON users(id) WHERE is_super_admin;

-- Existing installations: the earliest active account becomes the first super admin,
-- so an upgraded platform is never left without one.
UPDATE users SET is_super_admin = true
WHERE id = (SELECT id FROM users WHERE deleted_at IS NULL AND password_hash IS NOT NULL ORDER BY created_at, id LIMIT 1);

CREATE TABLE platform_settings (
  key         text PRIMARY KEY CHECK (key IN ('branding', 'email', 'storage', 'integrations', 'general')),
  value       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- non-secret configuration
  secrets     jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { name: "v1.<iv>.<tag>.<ciphertext>" }
  version     integer NOT NULL DEFAULT 1,
  updated_by  short_id REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Logo / icon / favicon, stored in the database (small, and independent of the storage driver)
CREATE TABLE platform_assets (
  name        text PRIMARY KEY CHECK (name IN ('logo', 'logo_dark', 'icon', 'favicon')),
  mime_type   text NOT NULL,
  data        bytea NOT NULL CHECK (octet_length(data) <= 1048576),
  sha256      text NOT NULL,
  updated_by  short_id REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Outbound integration delivery log (Slack / webhooks), for the platform console
CREATE TABLE integration_deliveries (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target       text NOT NULL,               -- 'slack' or webhook id
  event        text NOT NULL,
  status       integer,                     -- HTTP status, NULL on network error
  error        text,
  duration_ms  integer,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX integration_deliveries_idx ON integration_deliveries(created_at DESC);
