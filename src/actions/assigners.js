/* ---------- "Assigned by" options (UI in features/assigners.js) ---------- */
import { $ } from '../core/utils.js';
import { D, S } from '../core/store.js';
import { mutate, toast } from '../ui/toast.js';
import { render } from '../shell/render.js';
import { assigners } from '../features/assigners.js';
import { A, BLUR, KEY, confirmDlg, updateTask } from './actions.js';

const nameOk = (name, id) => {
  const n = name.trim();
  if (!n) return 'Give it a name';
  if (n.length > 60) return 'Keep names under 60 characters';
  if (/[<>"]/.test(n)) return 'Names can’t contain < > or "';
  if ((D().assigners || []).some(x => x.id !== id && x.name.trim().toLowerCase() === n.toLowerCase())) return `“${n}” is already in the list`;
  return null;
};
function newId(name) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || Date.now().toString(36);
  let id = 'ab-' + base;
  for (let i = 2; D().assigners.some(x => x.id === id); i++) id = `ab-${base}-${i}`;
  return id;
}
const commit = fn => {
  const ok = mutate(fn);
  if (ok) render();
  return ok;
};

export function addAssigner(name) {
  const err = nameOk(name);
  if (err) return (toast(err, { kind: 'err' }), null);
  D().assigners ||= [];
  const a = { id: newId(name), name: name.trim(), order: Math.max(0, ...D().assigners.map(x => x.order ?? 0)) + 1 };
  commit(() => D().assigners.push(a));
  return a;
}

A.abAdd = () => {
  const a = addAssigner($('#ab-new')?.value || '');
  if (a) toast(`Added “${a.name}”`);
  setTimeout(() => $('#ab-new')?.focus(), 0);
};
KEY.abAdd = () => A.abAdd();

BLUR.abRename = el => {
  const a = D().assigners.find(y => y.id === el.dataset.id);
  if (!a || el.value.trim() === a.name) return;
  const err = nameOk(el.value, a.id);
  if (err) {
    el.value = a.name;
    return toast(err, { kind: 'err' });
  }
  if (commit(() => (a.name = el.value.trim()))) toast('Renamed', { ms: 1500 });
};

A.abMove = el => {
  const xs = assigners();
  const i = +el.dataset.i;
  const j = i + +el.dataset.d;
  if (j < 0 || j >= xs.length) return;
  [xs[i], xs[j]] = [xs[j], xs[i]];
  commit(() => xs.forEach((x, k) => (x.order = k + 1)));
};

A.abDel = el => {
  const a = D().assigners.find(y => y.id === el.dataset.id);
  if (!a) return;
  const n = D().tasks.filter(t => t.assignedBy === a.id).length;
  confirmDlg({
    title: `Delete “${a.name}”?`,
    body: n ? `It will be cleared from ${n} task${n === 1 ? '' : 's'}.` : 'No tasks use this name.',
    ok: 'Delete',
    danger: true,
    run: () => {
      if (
        commit(() => {
          D().tasks.forEach(t => t.assignedBy === a.id && (t.assignedBy = null));
          D().assigners = D().assigners.filter(x => x !== a);
        })
      )
        toast(`Deleted “${a.name}”`);
    },
  });
};

/** Picker: "Add “…”" creates the name and sets it on the task (or the new-task form). */
A.popCreateAssigner = el => {
  const p = S.ui.pop;
  const a = addAssigner(el.dataset.v || '');
  if (!a) return;
  S.ui.pop = null;
  updateTask(p.id, { assignedBy: a.id });
  render();
};
