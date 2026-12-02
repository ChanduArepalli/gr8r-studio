-- "Assigned by" and "Assigned date" on tasks.
--   * Assigned by is either a workspace member (assigned_by_user) or a name from the workspace's
--     own list (workspace_assigners: clients, managers, departments… who aren't members).
--   * Assigned date is filled with today when a task gets an assignee or a new one, unless the
--     same change sets the date itself; it stays editable.

CREATE TABLE workspace_assigners (
  workspace_id short_id NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id           text NOT NULL CHECK (id ~ '^ab-[a-z0-9_-]{1,36}$'),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  position     double precision NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX workspace_assigners_name ON workspace_assigners (workspace_id, lower(btrim(name)));

ALTER TABLE tasks
  ADD COLUMN assigned_by_user   short_id REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN assigned_by_option text,
  ADD COLUMN assigned_at        date,
  ADD CONSTRAINT tasks_assigned_by_one CHECK (assigned_by_user IS NULL OR assigned_by_option IS NULL),
  ADD CONSTRAINT tasks_assigned_by_option_fk FOREIGN KEY (workspace_id, assigned_by_option)
    REFERENCES workspace_assigners (workspace_id, id) ON UPDATE CASCADE ON DELETE SET NULL (assigned_by_option);

-- existing assigned tasks: best known date is when the task was created
UPDATE tasks SET assigned_at = created_at::date WHERE assignee_id IS NOT NULL;

CREATE FUNCTION set_assigned_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.assignee_id IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      NEW.assigned_at := coalesce(NEW.assigned_at, current_date);
    ELSIF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
      AND NEW.assigned_at IS NOT DISTINCT FROM OLD.assigned_at
      AND (OLD.assigned_at IS NULL OR OLD.assigned_at < current_date) THEN
      NEW.assigned_at := current_date;   -- re-assigned without a date of its own
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_assigned_at BEFORE INSERT OR UPDATE OF assignee_id, assigned_at ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_assigned_at();

CREATE INDEX tasks_assigned_by_option_idx ON tasks (workspace_id, assigned_by_option) WHERE assigned_by_option IS NOT NULL;
