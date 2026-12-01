/* ---------- workflow actions: statuses + labels (UI in features/workflow.js) ---------- */
import { $, esc } from '../core/utils.js';
import { ST, PALETTE, isDoneId } from '../core/constants.js';
import { D, S, syncWorkflow } from '../core/store.js';
import { mutate, toast } from '../ui/toast.js';
import { render } from '../shell/render.js';
import { A, BLUR, IN, KEY, confirmDlg, updateTask } from './actions.js';

const list = kind => (kind === 'status' ? D().statuses : D().labels);
const sorted = kind => [...list(kind)].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const nameOk = (kind, name, id) => {
  const n = name.trim();
  if (!n) return 'Give it a name';
  if (n.length > 40) return 'Keep names under 40 characters';
  if (/[<>"]/.test(n)) return 'Names can’t contain < > or "';
  if (list(kind).some(x => x.id !== id && x.name.trim().toLowerCase() === n.toLowerCase())) return `A ${kind} called “${n}” already exists`;
  return null;
};
/** Stable id from the name (ids are what tasks store; renaming never changes them). */
function newId(kind, name) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || (kind === 'status' ? 's' : 'l') + Date.now().toString(36);
  let id = /^[a-z0-9]/.test(base) ? base : 'x' + base;
  for (let i = 2; list(kind).some(x => x.id === id); i++) id = `${base}-${i}`;
  return id;
}
/** The least-used palette colour, so new statuses/labels look distinct. */
const nextColour = kind => {
  const used = k => list(kind).filter(x => x.c === k).length;
  return [...PALETTE].sort((a, b) => used(a) - used(b))[0];
};
const commit = fn => {
  const ok = mutate(() => {
    fn();
    syncWorkflow();
  });
  if (ok) render();
  return ok;
};
/** At least one Done status and one that isn't. */
const workflowValid = sts => sts.some(s => s.cat === 'done') && sts.some(s => s.cat !== 'done');

export function addLabel(name) {
  const err = nameOk('label', name);
  if (err) return (toast(err, { kind: 'err' }), null);
  const l = { id: newId('label', name), name: name.trim(), c: nextColour('label'), order: Math.max(0, ...D().labels.map(x => x.order ?? 0)) + 1 };
  commit(() => D().labels.push(l));
  return l;
}

A.wfAddStatus = () => {
  const el = $('#wf-new-status');
  const name = el?.value || '';
  const err = nameOk('status', name);
  if (err) return toast(err, { kind: 'err' });
  const s = {
    id: newId('status', name),
    name: name.trim(),
    c: nextColour('status'),
    cat: $('#wf-new-cat')?.value || 'active',
    order: Math.max(0, ...D().statuses.map(x => x.order ?? 0)) + 1,
  };
  if (commit(() => D().statuses.push(s))) toast(`Added status “${s.name}”`);
  setTimeout(() => $('#wf-new-status')?.focus(), 0);
};
KEY.wfAddStatus = () => A.wfAddStatus();

A.wfAddLabel = () => {
  const l = addLabel($('#wf-new-label')?.value || '');
  if (l) toast(`Added label “${l.name}”`);
  setTimeout(() => $('#wf-new-label')?.focus(), 0);
};
KEY.wfAddLabel = () => A.wfAddLabel();

BLUR.wfRename = el => {
  const kind = el.dataset.kind;
  const x = list(kind).find(y => y.id === el.dataset.id);
  if (!x || el.value.trim() === x.name) return;
  const err = nameOk(kind, el.value, x.id);
  if (err) {
    el.value = x.name;
    return toast(err, { kind: 'err' });
  }
  if (commit(() => (x.name = el.value.trim()))) toast('Renamed', { ms: 1500 });
};

A.wfColor = el => {
  const x = list(el.dataset.kind).find(y => y.id === el.dataset.id);
  if (x && x.c !== el.dataset.v) commit(() => (x.c = el.dataset.v));
};

IN.wfCat = el => {
  const s = D().statuses.find(y => y.id === el.dataset.id);
  if (!s) return;
  const next = D().statuses.map(y => (y === s ? { ...y, cat: el.value } : y));
  if (!workflowValid(next)) {
    el.value = s.cat;
    return toast('Keep at least one Done status and one that isn’t', { kind: 'err' });
  }
  commit(() => {
    s.cat = el.value;
    // completion follows the category
    D().tasks.forEach(t => {
      if (t.status !== s.id) return;
      if (s.cat === 'done' && !t.completedAt) t.completedAt = Date.now();
      if (s.cat !== 'done') delete t.completedAt;
    });
  });
};

A.wfMove = el => {
  const kind = el.dataset.kind;
  const xs = sorted(kind);
  const i = +el.dataset.i;
  const j = i + +el.dataset.d;
  if (j < 0 || j >= xs.length) return;
  [xs[i], xs[j]] = [xs[j], xs[i]];
  commit(() => xs.forEach((x, k) => (x.order = k + 1)));
};

A.wfDelStatus = el => {
  const s = D().statuses.find(y => y.id === el.dataset.id);
  if (!s) return;
  const rest = D().statuses.filter(y => y !== s);
  if (!workflowValid(rest)) return toast('Keep at least one Done status and one that isn’t', { kind: 'err' });
  const ts = D().tasks.filter(t => t.status === s.id);
  const others = [...rest].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const def = others.find(o => o.cat === s.cat) || others[0];
  confirmDlg({
    title: `Delete “${s.name}”?`, // titles are escaped by the dialog
    body: ts.length
      ? `${ts.length} task${ts.length === 1 ? ' uses' : 's use'} this status. Move ${ts.length === 1 ? 'it' : 'them'} to
         <select class="select" id="wf-move-to" style="width:auto;margin-top:8px;display:block">${others.map(o => `<option value="${o.id}" ${o === def ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`
      : 'No tasks use this status.',
    ok: 'Delete status',
    danger: true,
    run: () => {
      const to = $('#wf-move-to')?.value || def.id;
      if (
        commit(() => {
          ts.forEach(t => {
            t.status = to;
            if (isDoneId(to) && !t.completedAt) t.completedAt = Date.now();
            if (!isDoneId(to)) delete t.completedAt;
          });
          D().statuses = rest;
        })
      )
        toast(`Deleted “${s.name}”${ts.length ? ` · ${ts.length} moved to ${ST[to]?.name || to}` : ''}`);
    },
  });
};

A.wfDelLabel = el => {
  const l = D().labels.find(y => y.id === el.dataset.id);
  if (!l) return;
  const n = D().tasks.filter(t => t.labels.includes(l.id)).length;
  confirmDlg({
    title: `Delete label “${l.name}”?`,
    body: n ? `It will be removed from ${n} task${n === 1 ? '' : 's'}.` : 'No tasks use this label.',
    ok: 'Delete label',
    danger: true,
    run: () => {
      if (
        commit(() => {
          D().tasks.forEach(t => t.labels.includes(l.id) && (t.labels = t.labels.filter(x => x !== l.id)));
          D().labels = D().labels.filter(x => x !== l);
        })
      )
        toast(`Deleted label “${l.name}”`);
    },
  });
};

/** Label picker: "Create “…”" adds the label and puts it on the task (or the new-task form). */
A.popCreateLabel = el => {
  const p = S.ui.pop;
  const l = addLabel(el.dataset.v || '');
  if (!l) return;
  S.ui.pop.q = '';
  const t = p.id === '__form' ? S.ui.form : D().tasks.find(x => x.id === p.id);
  if (t && !t.labels.includes(l.id)) updateTask(p.id, { labels: [...t.labels, l.id] });
  render();
};
