/* =====================================================================
   ACTIONS · ARCHIVE: restore and purge
   ===================================================================== */
import { esc } from '../core/utils.js';
import { branch, logAct, task } from '../core/store.js';
import { mutate, toast } from '../ui/toast.js';
import { A, confirmDlg, deleteTasks } from './actions.js';

A.restoreTask = el => {
  const t = task(el.dataset.id);
  if (
    mutate(() => {
      // sub-tasks archived together with it come back too
      branch(t).forEach(x => x.archived && x.archivedAt === t.archivedAt && Object.assign(x, { archived: false, archivedAt: null }));
      if (t.parent && task(t.parent)?.archived) t.parent = null; // its parent is still archived: restore at the top level
      t.archived = false;
      t.archivedAt = null;
      logAct('restored', t);
    })
  )
    toast(`Restored “${t.title}”`, { action: 'Open', onAction: () => A.openTask({ dataset: { id: t.id } }) });
};
A.purgeTask = el => {
  const t = task(el.dataset.id);
  confirmDlg({
    title: 'Delete task permanently?',
    body: `<b>${esc(t.title)}</b>, its sub-tasks, comments, and attachments will be deleted for everyone. This can't be undone.`,
    ok: 'Delete permanently',
    danger: true,
    run: () => {
      if (mutate(() => deleteTasks([t.id]))) toast(`Deleted “${t.title}”`);
    },
  });
};
