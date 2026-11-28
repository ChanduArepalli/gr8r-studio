-- gr8r studio — schema (PostgreSQL 19)
-- IDs are short text ids so the SPA can generate them client-side (e.g. 't12', 'pk3x9a1').
-- Vocabulary (statuses, priorities, project states, colours) mirrors src/core/constants.js.

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE DOMAIN short_id AS text CHECK (VALUE ~ '^[A-Za-z0-9_-]{1,64}$');

CREATE TYPE workspace_role AS ENUM ('owner', 'admin', 'member', 'guest');
CREATE TYPE member_status  AS ENUM ('active', 'invited', 'deactivated');
CREATE TYPE project_status AS ENUM ('planning', 'active', 'risk', 'hold', 'complete');
CREATE TYPE task_status    AS ENUM ('backlog', 'todo', 'progress', 'review', 'done');
CREATE TYPE task_priority  AS ENUM ('urgent', 'high', 'medium', 'low', 'none');

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- Random short id with a prefix, e.g. new_id('t') -> 't8f3k2q9z'
CREATE FUNCTION new_id(prefix text) RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT prefix || substr(translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'xyz'), 1, 10)
$$;

-- ============================================================ users & auth
CREATE TABLE users (
  id             short_id PRIMARY KEY DEFAULT new_id('m'),
  email          citext NOT NULL UNIQUE CHECK (email ~ '^\S+@\S+\.\S+$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  password_hash  text,                                  -- NULL until an invited user sets a password
  title          text NOT NULL DEFAULT 'Member',
  color          text NOT NULL DEFAULT '#6B7280',
  tz             text NOT NULL DEFAULT '—',
  avatar_url     text,
  prefs          jsonb NOT NULL DEFAULT '{}'::jsonb,    -- S.prefs (theme, density, home, ...)
  notif_prefs    jsonb NOT NULL DEFAULT '{}'::jsonb,    -- S.data.notifPrefs
  recent_searches text[] NOT NULL DEFAULT '{}',
  tfa_enabled    boolean NOT NULL DEFAULT false,
  email_verified_at timestamptz,
  last_seen_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE sessions (
  id          text PRIMARY KEY DEFAULT new_id('se'),
  user_id     short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent  text,
  ip          inet,
  expires_at  timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id) WHERE revoked_at IS NULL;

-- One-time tokens: email verification + password reset + invitations
CREATE TABLE auth_tokens (
  token_hash  text PRIMARY KEY,                         -- sha256 of the token; the raw token is never stored
  user_id     short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify', 'reset', 'invite')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens(user_id, purpose);

-- ============================================================ workspaces
CREATE TABLE workspaces (
  id          short_id PRIMARY KEY DEFAULT new_id('w'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  url         citext NOT NULL UNIQUE CHECK (url ~ '^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]?$'),
  color       text NOT NULL DEFAULT '#1D1C1A',
  brand       boolean NOT NULL DEFAULT false,
  plan        text NOT NULL DEFAULT 'Free' CHECK (plan IN ('Free', 'Team', 'Business', 'Enterprise')),
  created_by  short_id REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER workspaces_touch BEFORE UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE teams (
  id           short_id PRIMARY KEY DEFAULT new_id('tm'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  icon         text NOT NULL DEFAULT 'users',
  color        text NOT NULL DEFAULT '#8A867E',
  description  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
CREATE TRIGGER teams_touch BEFORE UPDATE ON teams FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE workspace_members (
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         workspace_role NOT NULL DEFAULT 'member',
  status       member_status NOT NULL DEFAULT 'active',
  team_id      short_id REFERENCES teams(id) ON DELETE SET NULL,
  invited_by   short_id REFERENCES users(id) ON DELETE SET NULL,
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members(user_id);
-- exactly one owner per workspace is enforced in application code; at least one must exist:
CREATE UNIQUE INDEX one_owner_per_ws ON workspace_members(workspace_id) WHERE role = 'owner';

-- ============================================================ projects
CREATE TABLE projects (
  id           short_id PRIMARY KEY DEFAULT new_id('p'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          text NOT NULL CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  icon         text NOT NULL DEFAULT 'folder',
  color        text NOT NULL DEFAULT 'indigo',       -- key into PCOLORS
  status       project_status NOT NULL DEFAULT 'planning',
  team_id      short_id REFERENCES teams(id) ON DELETE SET NULL,
  lead_id      short_id REFERENCES users(id) ON DELETE SET NULL,
  start_date   date,
  due_date     date,
  is_private   boolean NOT NULL DEFAULT false,
  description  text NOT NULL DEFAULT '',
  milestones   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(milestones) = 'array'),
  extra        jsonb NOT NULL DEFAULT '{}'::jsonb,    -- forward-compatible bag for UI-only fields
  position     double precision NOT NULL DEFAULT 0,   -- projOrder
  task_seq     integer NOT NULL DEFAULT 100,          -- next task number base (WEB-103, WEB-106...)
  archived_at  timestamptz,
  created_by   short_id REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key)
);
CREATE TRIGGER projects_touch BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX projects_ws_idx ON projects(workspace_id, position);

CREATE TABLE project_members (
  project_id short_id NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_idx ON project_members(user_id);

-- ============================================================ tasks
CREATE TABLE tasks (
  id            short_id PRIMARY KEY DEFAULT new_id('t'),
  workspace_id  short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id    short_id NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key           text NOT NULL,                         -- e.g. WEB-103 (unique per workspace)
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description   text NOT NULL DEFAULT '',              -- sanitized HTML
  status        task_status NOT NULL DEFAULT 'todo',
  priority      task_priority NOT NULL DEFAULT 'none',
  assignee_id   short_id REFERENCES users(id) ON DELETE SET NULL,
  created_by    short_id REFERENCES users(id) ON DELETE SET NULL,
  start_date    date,
  due_date      date,
  estimate      text CHECK (estimate IS NULL OR length(estimate) <= 20),
  recur         text,
  labels        text[] NOT NULL DEFAULT '{}',
  deps          text[] NOT NULL DEFAULT '{}',          -- ids of tasks this one is blocked by
  extra         jsonb NOT NULL DEFAULT '{}'::jsonb,
  position      double precision NOT NULL DEFAULT 0,   -- 'order' in the SPA
  completed_at  timestamptz,
  archived_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  search        tsvector GENERATED ALWAYS AS (
                  setweight(to_tsvector('simple', coalesce(key, '') || ' ' || coalesce(title, '')), 'A') ||
                  setweight(to_tsvector('simple', regexp_replace(coalesce(description, ''), '<[^>]+>', ' ', 'g')), 'B')
                ) STORED,
  UNIQUE (workspace_id, key),
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE TRIGGER tasks_touch BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX tasks_project_idx  ON tasks(project_id, status, position) WHERE archived_at IS NULL;
CREATE INDEX tasks_assignee_idx ON tasks(assignee_id, due_date) WHERE archived_at IS NULL AND status <> 'done';
CREATE INDEX tasks_ws_due_idx   ON tasks(workspace_id, due_date) WHERE archived_at IS NULL;
CREATE INDEX tasks_labels_idx   ON tasks USING gin(labels);
CREATE INDEX tasks_search_idx   ON tasks USING gin(search);
CREATE INDEX tasks_title_trgm   ON tasks USING gin(title gin_trgm_ops);

-- completed_at follows status
CREATE FUNCTION sync_task_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'done' AND NEW.completed_at IS NULL THEN NEW.completed_at := now();
  ELSIF NEW.status <> 'done' THEN NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_completion BEFORE INSERT OR UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION sync_task_completion();

-- Server-assigned key when the client does not send one: KEY-(seq+3), matching the seed's spacing.
CREATE FUNCTION assign_task_key() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text; n int;
BEGIN
  IF NEW.key IS NULL OR NEW.key = '' THEN
    UPDATE projects SET task_seq = task_seq + 3 WHERE id = NEW.project_id RETURNING key, task_seq INTO k, n;
    NEW.key := k || '-' || n;
  ELSIF NEW.key ~ '-\d+$' THEN
    -- client supplied a key: keep the sequence ahead of it so server keys never collide
    UPDATE projects SET task_seq = greatest(task_seq, substring(NEW.key FROM '-(\d+)$')::int)
      WHERE id = NEW.project_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_key BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION assign_task_key();

CREATE TABLE subtasks (
  id          short_id PRIMARY KEY DEFAULT new_id('s'),
  task_id     short_id NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  done        boolean NOT NULL DEFAULT false,
  assignee_id short_id REFERENCES users(id) ON DELETE SET NULL,
  due_date    date,
  extra       jsonb NOT NULL DEFAULT '{}'::jsonb,
  position    double precision NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER subtasks_touch BEFORE UPDATE ON subtasks FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX subtasks_task_idx ON subtasks(task_id, position);

CREATE TABLE favorites (
  user_id     short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('project', 'task')),
  entity_id   short_id NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entity_type, entity_id)
);

-- ============================================================ comments
CREATE TABLE comments (
  id          short_id PRIMARY KEY DEFAULT new_id('c'),
  task_id     short_id NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id   short_id REFERENCES users(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  reactions   jsonb NOT NULL DEFAULT '{}'::jsonb,     -- { "👍": ["m2","m3"] }
  extra       jsonb NOT NULL DEFAULT '{}'::jsonb,
  edited_at   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_task_idx ON comments(task_id, created_at);

-- ============================================================ files
CREATE TABLE files (
  id            short_id PRIMARY KEY DEFAULT new_id('f'),
  workspace_id  short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id    short_id REFERENCES projects(id) ON DELETE CASCADE,
  task_id       short_id REFERENCES tasks(id) ON DELETE SET NULL,
  uploaded_by   short_id REFERENCES users(id) ON DELETE SET NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  kind          text NOT NULL DEFAULT 'file',          -- fig, pdf, img, zip, sheet, doc, code, ...
  mime_type     text,
  size_bytes    bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  size_label    text NOT NULL DEFAULT '',             -- '4.2 MB' as shown in the UI
  storage_key   text UNIQUE,                          -- NULL for metadata-only records (seed data)
  sha256        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_project_idx ON files(project_id, created_at DESC);
CREATE INDEX files_task_idx    ON files(task_id);

-- ============================================================ calendar events
CREATE TABLE events (
  id           short_id PRIMARY KEY DEFAULT new_id('e'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id   short_id REFERENCES projects(id) ON DELETE CASCADE,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  date         date NOT NULL,
  time         text CHECK (time IS NULL OR time ~ '^\d{2}:\d{2}$'),
  extra        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by   short_id REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_ws_date_idx ON events(workspace_id, date);

-- ============================================================ saved views (per user)
CREATE TABLE saved_views (
  id           short_id PRIMARY KEY DEFAULT new_id('v'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id   short_id REFERENCES projects(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  type         text NOT NULL DEFAULT 'list',
  filters      jsonb NOT NULL DEFAULT '[]'::jsonb,
  extra        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX saved_views_user_idx ON saved_views(user_id, workspace_id);

-- ============================================================ activity & notifications
CREATE TABLE activity (
  id           short_id PRIMARY KEY DEFAULT new_id('a'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id     short_id REFERENCES users(id) ON DELETE SET NULL,
  verb         text NOT NULL CHECK (length(verb) BETWEEN 1 AND 80),   -- 'moved', 'completed', 'commented on' ...
  task_id      short_id REFERENCES tasks(id) ON DELETE CASCADE,
  project_id   short_id REFERENCES projects(id) ON DELETE CASCADE,
  extra        text NOT NULL DEFAULT '',                              -- 'to Review'
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_ws_idx      ON activity(workspace_id, created_at DESC);
CREATE INDEX activity_project_idx ON activity(project_id, created_at DESC);

CREATE TABLE notifications (
  id           short_id PRIMARY KEY DEFAULT new_id('n'),
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      short_id NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- recipient
  actor_id     short_id REFERENCES users(id) ON DELETE SET NULL,           -- 'by'
  type         text NOT NULL CHECK (type IN ('mention', 'assign', 'comment', 'update')),
  task_id      short_id REFERENCES tasks(id) ON DELETE CASCADE,
  project_id   short_id REFERENCES projects(id) ON DELETE CASCADE,
  text         text NOT NULL,
  snippet      text NOT NULL DEFAULT '',
  read_at      timestamptz,
  extra        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, workspace_id, created_at DESC);

-- ============================================================ billing (read-only in the UI)
CREATE TABLE invoices (
  id           text PRIMARY KEY,                       -- INV-2026-009
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  issued_on    date NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency     text NOT NULL DEFAULT 'USD',
  status       text NOT NULL DEFAULT 'Paid' CHECK (status IN ('Paid', 'Open', 'Void')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoices_ws_idx ON invoices(workspace_id, issued_on DESC);
