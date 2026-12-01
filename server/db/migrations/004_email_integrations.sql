-- Admin-managed email: multiple providers, per-module routing with failover, editable templates,
-- and a delivery log. Provider secrets (SMTP password, webhook token) are AES-256-GCM encrypted.

CREATE TABLE email_providers (
  id            short_id PRIMARY KEY DEFAULT new_id('mp'),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  type          text NOT NULL CHECK (type IN ('smtp', 'webhook')),
  config        jsonb NOT NULL DEFAULT '{}'::jsonb,   -- host, port, security, user, fromName, fromEmail, replyTo, webhookUrl
  secrets       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { password | token: "v1.…" }
  enabled       boolean NOT NULL DEFAULT true,
  is_default    boolean NOT NULL DEFAULT false,
  last_test_at  timestamptz,
  last_test_ok  boolean,
  last_error    text,
  created_by    short_id REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER email_providers_touch BEFORE UPDATE ON email_providers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE UNIQUE INDEX email_providers_one_default ON email_providers((true)) WHERE is_default;

-- Which provider sends each module's mail (NULL = the default provider)
CREATE TABLE email_routes (
  module       text PRIMARY KEY CHECK (module IN ('auth', 'security', 'invitations', 'notifications', 'system')),
  provider_id  short_id REFERENCES email_providers(id) ON DELETE SET NULL,
  fallback_id  short_id REFERENCES email_providers(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Admin overrides of the built-in templates (no row = built-in default)
CREATE TABLE email_templates (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z]+\.[a-z_]+$'),
  subject     text NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),
  html        text NOT NULL CHECK (length(html) <= 100000),
  text        text NOT NULL CHECK (length(text) <= 50000),
  enabled     boolean NOT NULL DEFAULT true,
  version     integer NOT NULL DEFAULT 1,
  updated_by  short_id REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  template     text,
  module       text NOT NULL,
  provider_id  short_id,
  provider     text,                          -- provider name at send time
  recipient    text NOT NULL,
  subject      text NOT NULL,
  status       text NOT NULL CHECK (status IN ('sent', 'failed', 'logged', 'skipped')),
  failover     boolean NOT NULL DEFAULT false,
  error        text,
  message_id   text,
  workspace_id short_id,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_log_idx ON email_log(created_at DESC);

-- Carry over the single SMTP/webhook configured in 003 (if any) as the default provider.
INSERT INTO email_providers (name, type, config, secrets, is_default)
SELECT CASE WHEN value->>'provider' = 'webhook' THEN 'Email webhook' ELSE 'Primary SMTP' END,
       value->>'provider',
       jsonb_build_object(
         'host', coalesce(value->>'smtpHost', ''), 'port', coalesce((value->>'smtpPort')::int, 587),
         'security', coalesce(value->>'smtpSecurity', 'starttls'), 'user', coalesce(value->>'smtpUser', ''),
         'fromName', coalesce(value->>'fromName', ''), 'fromEmail', coalesce(value->>'fromEmail', ''),
         'replyTo', coalesce(value->>'replyTo', ''), 'webhookUrl', coalesce(value->>'webhookUrl', '')),
       jsonb_strip_nulls(jsonb_build_object('password', secrets->'smtpPassword', 'token', secrets->'webhookToken')),
       true
FROM platform_settings WHERE key = 'email' AND value->>'provider' IN ('smtp', 'webhook');

INSERT INTO email_routes (module) VALUES ('auth'), ('security'), ('invitations'), ('notifications'), ('system');

-- Integrations become a list of typed connections:
--   value.connections = [{ id, type: slack|teams|discord|webhook, name, enabled, events[], workspaces[], url? }]
--   secrets "conn:<id>:url" (chat webhook URLs carry tokens) and "conn:<id>:secret" (webhook signing secret).
-- Convert the 003 shape (slackEnabled/slackEvents/webhooks + slackWebhookUrl, webhook:<id>), moving ciphertexts as-is.
DO $$
DECLARE r record; conns jsonb := '[]'::jsonb; sec jsonb := '{}'::jsonb; w jsonb;
BEGIN
  SELECT value, secrets INTO r FROM platform_settings WHERE key = 'integrations';
  IF NOT FOUND OR r.value ? 'connections' THEN RETURN; END IF;
  IF coalesce((r.value->>'slackEnabled')::boolean, false) OR r.secrets ? 'slackWebhookUrl' THEN
    conns := conns || jsonb_build_array(jsonb_build_object('id', 'slack', 'type', 'slack', 'name', 'Slack',
      'enabled', coalesce((r.value->>'slackEnabled')::boolean, false),
      'events', coalesce(r.value->'slackEvents', '["task.completed"]'::jsonb), 'workspaces', '[]'::jsonb));
    IF r.secrets ? 'slackWebhookUrl' THEN sec := sec || jsonb_build_object('conn:slack:url', r.secrets->'slackWebhookUrl'); END IF;
  END IF;
  FOR w IN SELECT * FROM jsonb_array_elements(coalesce(r.value->'webhooks', '[]'::jsonb)) LOOP
    conns := conns || jsonb_build_array(jsonb_build_object('id', w->>'id', 'type', 'webhook', 'name', w->>'name',
      'enabled', coalesce((w->>'enabled')::boolean, true), 'events', coalesce(w->'events', '["*"]'::jsonb),
      'workspaces', '[]'::jsonb, 'url', w->>'url'));
    IF r.secrets ? ('webhook:' || (w->>'id')) THEN
      sec := sec || jsonb_build_object('conn:' || (w->>'id') || ':secret', r.secrets->('webhook:' || (w->>'id')));
    END IF;
  END LOOP;
  UPDATE platform_settings SET value = jsonb_build_object('connections', conns), secrets = sec, version = version + 1
  WHERE key = 'integrations';
END $$;

-- Notification emails go through an outbox: the worker emails new assign/mention/comment
-- notifications (respecting users.notif_prefs) and records the outcome here.
ALTER TABLE notifications ADD COLUMN email_state text CHECK (email_state IN ('sent', 'skipped', 'failed'));
UPDATE notifications SET email_state = 'skipped';  -- nothing retroactive
CREATE INDEX notifications_email_pending_idx ON notifications(created_at) WHERE email_state IS NULL;
