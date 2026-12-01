-- Nested sub-tasks: every sub-task is a full task with a parent (up to 5 levels: depth 0–4).
-- The rules live in the database so every writer (sync, REST, SCIM, scripts) gets the same behaviour:
--   * a sub-task is in the same workspace and project as its parent
--   * no loops (a task can't sit under its own sub-task)
--   * at most 5 levels, including when a whole branch is moved under another task
--   * moving a task to another project takes its whole branch along (with fresh keys)
--   * deleting a task deletes its branch
-- Violations raise SQLSTATE 'P0001' with HINT 'task_tree' (mapped to HTTP 400 with the message).

ALTER TABLE tasks
  ADD COLUMN parent_id short_id REFERENCES tasks(id) ON DELETE CASCADE,
  ADD COLUMN depth smallint NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 4);
CREATE INDEX tasks_parent_idx ON tasks(parent_id, position) WHERE parent_id IS NOT NULL;

CREATE FUNCTION next_task_key(p_project short_id) RETURNS text LANGUAGE sql VOLATILE AS $$
  UPDATE projects SET task_seq = task_seq + 3 WHERE id = p_project RETURNING key || '-' || task_seq;
$$;

CREATE FUNCTION task_tree_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.depth := 0;
    RETURN NEW;
  END IF;
  IF NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'A task can''t be its own sub-task' USING HINT = 'task_tree';
  END IF;
  SELECT workspace_id, project_id, depth INTO p FROM tasks WHERE id = NEW.parent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The parent task doesn''t exist' USING HINT = 'task_tree';
  END IF;
  IF p.workspace_id <> NEW.workspace_id OR p.project_id <> NEW.project_id THEN
    RAISE EXCEPTION 'A sub-task must be in the same project as its parent' USING HINT = 'task_tree';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.parent_id IS DISTINCT FROM OLD.parent_id AND EXISTS (
       WITH RECURSIVE up AS (
         SELECT id, parent_id FROM tasks WHERE id = NEW.parent_id
         UNION ALL
         SELECT t.id, t.parent_id FROM tasks t JOIN up ON t.id = up.parent_id
       ) SELECT 1 FROM up WHERE id = NEW.id) THEN
    RAISE EXCEPTION 'A task can''t be moved under one of its own sub-tasks' USING HINT = 'task_tree';
  END IF;
  NEW.depth := p.depth + 1;
  IF NEW.depth > 4 THEN
    RAISE EXCEPTION 'Sub-tasks can be nested up to 5 levels' USING HINT = 'task_tree';
  END IF;
  RETURN NEW;
END $$;
-- runs after tasks_key (triggers fire in name order), so the key is set first
CREATE TRIGGER tasks_tree BEFORE INSERT OR UPDATE OF parent_id, project_id, depth ON tasks
  FOR EACH ROW EXECUTE FUNCTION task_tree_guard();

-- Keep the branch consistent when a task moves: children follow to the new project (new keys) or depth.
CREATE FUNCTION task_tree_cascade() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    UPDATE tasks SET project_id = NEW.project_id, key = next_task_key(NEW.project_id) WHERE parent_id = NEW.id;
  ELSIF NEW.depth IS DISTINCT FROM OLD.depth THEN
    UPDATE tasks SET depth = NEW.depth + 1 WHERE parent_id = NEW.id;  -- the guard re-checks the 5-level limit
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tasks_tree_cascade AFTER UPDATE OF project_id, depth ON tasks
  FOR EACH ROW WHEN (OLD.project_id IS DISTINCT FROM NEW.project_id OR OLD.depth IS DISTINCT FROM NEW.depth)
  EXECUTE FUNCTION task_tree_cascade();

-- Convert checklist sub-tasks into child tasks (title, done → Done, assignee, due date, note, order kept).
INSERT INTO tasks (id, workspace_id, project_id, parent_id, title, description, status, assignee_id, created_by,
                   due_date, extra, position, archived_at, created_at, updated_at)
SELECT CASE WHEN EXISTS (SELECT 1 FROM tasks x WHERE x.id = s.id) THEN new_id('t') ELSE s.id END,
       t.workspace_id, t.project_id, t.id, s.title,
       CASE WHEN coalesce(s.extra->>'note', '') = '' THEN ''
            ELSE '<p>' || replace(replace(replace(replace(s.extra->>'note', '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\n', '<br>') || '</p>'
       END,
       (CASE WHEN s.done THEN 'done' ELSE 'todo' END)::task_status,
       s.assignee_id, t.created_by, s.due_date, s.extra - 'note', s.position, t.archived_at, s.created_at, s.updated_at
FROM subtasks s JOIN tasks t ON t.id = s.task_id
ORDER BY t.project_id, t.position, t.id, s.position, s.created_at;

DROP TABLE subtasks;
