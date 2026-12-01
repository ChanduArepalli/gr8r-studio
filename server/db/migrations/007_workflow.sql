-- Workspace-managed labels and statuses.
--   * labels: id (stable, stored on tasks.labels), name, colour, order
--   * statuses: id (stored on tasks.status), name, colour, order and a CATEGORY:
--       not_started | active | done
--     Everything that means "complete" (completed_at, progress, overdue, reminders, emails,
--     integrations) uses the category, so a custom "Shipped" status counts as done.
-- Every workspace starts with today's five statuses and eight labels under their existing ids,
-- so no task changes. Colours are palette names (light/dark aware in the app).

CREATE TABLE workspace_labels (
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id           text NOT NULL CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  color        text NOT NULL DEFAULT 'gray',
  position     double precision NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX workspace_labels_name ON workspace_labels (workspace_id, lower(btrim(name)));

CREATE TABLE workspace_statuses (
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id           text NOT NULL CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  color        text NOT NULL DEFAULT 'gray',
  category     text NOT NULL CHECK (category IN ('not_started', 'active', 'done')),
  position     double precision NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX workspace_statuses_name ON workspace_statuses (workspace_id, lower(btrim(name)));

CREATE FUNCTION seed_workflow(ws short_id) RETURNS void LANGUAGE sql AS $$
  INSERT INTO workspace_statuses (workspace_id, id, name, color, category, position) VALUES
    (ws, 'backlog', 'Backlog', 'st-backlog', 'not_started', 1),
    (ws, 'todo', 'To Do', 'st-todo', 'not_started', 2),
    (ws, 'progress', 'In Progress', 'st-progress', 'active', 3),
    (ws, 'review', 'Review', 'st-review', 'active', 4),
    (ws, 'done', 'Done', 'st-done', 'done', 5)
  ON CONFLICT DO NOTHING;
  INSERT INTO workspace_labels (workspace_id, id, name, color, position) VALUES
    (ws, 'design', 'Design', 'violet', 1), (ws, 'frontend', 'Frontend', 'blue', 2),
    (ws, 'backend', 'Backend', 'teal', 3), (ws, 'research', 'Research', 'amber', 4),
    (ws, 'content', 'Content', 'rose', 5), (ws, 'bug', 'Bug', 'red', 6),
    (ws, 'qa', 'QA', 'green', 7), (ws, 'growth', 'Growth', 'orange', 8)
  ON CONFLICT DO NOTHING;
$$;
SELECT seed_workflow(id) FROM workspaces;

-- labels already used on tasks but not in the defaults are kept (name from the id)
INSERT INTO workspace_labels (workspace_id, id, name, color, position)
SELECT DISTINCT t.workspace_id, l, initcap(replace(l, '-', ' ')), 'gray', 100
FROM tasks t, unnest(t.labels) AS l
WHERE l ~ '^[a-z0-9][a-z0-9_-]{0,39}$'
ON CONFLICT DO NOTHING;

CREATE FUNCTION workspaces_seed_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_workflow(NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER workspaces_workflow AFTER INSERT ON workspaces FOR EACH ROW EXECUTE FUNCTION workspaces_seed_workflow();

-- tasks.status: enum → the workspace's status id, plus a maintained category for queries
DROP INDEX IF EXISTS tasks_assignee_idx;  -- its predicate compared against the enum
DROP TRIGGER tasks_completion ON tasks;    -- defined on the column; recreated below
ALTER TABLE tasks ALTER COLUMN status DROP DEFAULT;
ALTER TABLE tasks ALTER COLUMN status TYPE text USING status::text;
ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'todo';
ALTER TABLE tasks ADD COLUMN status_category text NOT NULL DEFAULT 'not_started'
  CHECK (status_category IN ('not_started', 'active', 'done'));
UPDATE tasks t SET status_category = s.category
FROM workspace_statuses s WHERE s.workspace_id = t.workspace_id AND s.id = t.status;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_fk FOREIGN KEY (workspace_id, status)
  REFERENCES workspace_statuses (workspace_id, id) ON UPDATE CASCADE;
DROP TYPE task_status;
CREATE INDEX tasks_assignee_idx ON tasks(assignee_id, due_date) WHERE archived_at IS NULL AND status_category <> 'done';

-- category follows the status; completed_at follows the category
CREATE FUNCTION task_status_category() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT category INTO NEW.status_category FROM workspace_statuses WHERE workspace_id = NEW.workspace_id AND id = NEW.status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown status "%"', NEW.status USING HINT = 'workflow';
  END IF;
  RETURN NEW;
END $$;
-- fires before tasks_completion (name order)
CREATE TRIGGER tasks_category BEFORE INSERT OR UPDATE OF status, workspace_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION task_status_category();

CREATE OR REPLACE FUNCTION sync_task_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status_category = 'done' AND NEW.completed_at IS NULL THEN NEW.completed_at := now();
  ELSIF NEW.status_category <> 'done' THEN NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_completion BEFORE INSERT OR UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION sync_task_completion();

-- changing a status's category updates its tasks (and their completion time)
CREATE FUNCTION status_category_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET status_category = NEW.category,
         completed_at = CASE WHEN NEW.category = 'done' THEN coalesce(completed_at, now()) ELSE NULL END
  WHERE workspace_id = NEW.workspace_id AND status = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER workspace_statuses_category AFTER UPDATE OF category ON workspace_statuses
  FOR EACH ROW WHEN (OLD.category IS DISTINCT FROM NEW.category) EXECUTE FUNCTION status_category_changed();
