-- Personal Telegram notifications: users link their Telegram account to the platform bot.

CREATE TABLE telegram_links (
  user_id    short_id PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id    bigint NOT NULL UNIQUE,         -- private chat with the bot (= Telegram user id)
  username   text,                           -- @handle at link time, for display
  first_name text,
  linked_at  timestamptz NOT NULL DEFAULT now(),
  last_error text                            -- e.g. "bot was blocked by the user"
);

-- One-time codes for t.me/<bot>?start=<code>; only the hash is stored.
CREATE TABLE telegram_link_codes (
  code_hash  text PRIMARY KEY,
  user_id    short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX telegram_link_codes_user_idx ON telegram_link_codes(user_id);

ALTER TABLE notifications ADD COLUMN telegram_state text CHECK (telegram_state IN ('sent', 'skipped', 'failed'));
UPDATE notifications SET telegram_state = 'skipped';  -- nothing retroactive
DROP INDEX notifications_email_pending_idx;
CREATE INDEX notifications_delivery_pending_idx ON notifications(created_at) WHERE email_state IS NULL OR telegram_state IS NULL;
