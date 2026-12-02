/* ---------- Settings → Statuses / Labels (workspace workflow; actions in actions/workflow.js) ---------- */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { LABELS, PALETTE, STATUSES, STATUS_CATS } from '../core/constants.js';
import { D, S, me } from '../core/store.js';
import { stIcon } from '../ui/helpers.js';

/** Admins (and anyone in local/demo mode) manage the workflow. */
export const canManageWorkflow = () => S.ui.mode !== 'server' || ['Owner', 'Admin'].includes(S.role || me()?.role);
const uses = (f, id) => D().tasks.filter(t => (f === 'status' ? t.status === id : t.labels.includes(id))).length;

function swatches(kind, id, cur, enabled) {
  if (!enabled) return `<span class="pdot" style="--c:var(--${cur})"></span>`;
  const keys = PALETTE.includes(cur) ? PALETTE : [cur, ...PALETTE];
  return `<span class="row" style="gap:2px" role="radiogroup" aria-label="Colour">${keys
    .map(
      k =>
        `<button type="button" class="sw ${k === cur ? 'on' : ''}" style="--c:var(--${k});width:14px;height:14px" data-a="wfColor" data-kind="${kind}" data-id="${id}" data-v="${k}" role="radio" aria-checked="${k === cur}" aria-label="${k}"></button>`,
    )
    .join('')}</span>`;
}

const moveBtns = (kind, i, n, enabled) =>
  enabled
    ? `<button class="ibtn ibtn-xs" data-a="wfMove" data-kind="${kind}" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ic('chevron-up', 13)}</button><button class="ibtn ibtn-xs" data-a="wfMove" data-kind="${kind}" data-i="${i}" data-d="1" ${i === n - 1 ? 'disabled' : ''} aria-label="Move down">${ic('chevron-down', 13)}</button>`
    : '';

export function statusesSection(H) {
  const admin = canManageWorkflow();
  const rows = STATUSES.map((s, i) => {
    const n = uses('status', s.id);
    return `<div class="wfrow" data-sort="status" data-sort-id="${s.id}">
      <div class="wf-main">${admin ? `<span class="drag-h" data-drag-h title="Drag to reorder" aria-hidden="true">${ic('grip-vertical', 14)}</span>` : ''}${stIcon(s.id, 16)}${
        admin
          ? `<input class="input" style="width:150px;flex:none;height:30px" value="${esc(s.name)}" maxlength="40" data-blur="wfRename" data-key-enter="blur" data-kind="status" data-id="${s.id}" aria-label="Status name">`
          : `<b style="font-weight:500">${esc(s.name)}</b>`
      }<span class="faint num" style="font-size:12px;white-space:nowrap;width:56px;flex:none">${n} task${n === 1 ? '' : 's'}</span></div>
      <div class="wf-ctl">
        ${swatches('status', s.id, s.key, admin)}
        ${
          admin
            ? `<select class="select" style="width:auto;height:30px" data-in="wfCat" data-id="${s.id}" aria-label="Category">${STATUS_CATS.map(c => `<option value="${c.id}" ${c.id === s.cat ? 'selected' : ''}>${c.name}</option>`).join('')}</select>`
            : `<span class="badge">${STATUS_CATS.find(c => c.id === s.cat)?.name}</span>`
        }
        ${moveBtns('status', i, STATUSES.length, admin)}
        ${admin ? `<button class="ibtn ibtn-sm" data-a="wfDelStatus" data-id="${s.id}" aria-label="Delete ${esc(s.name)}" style="color:var(--red)">${ic('trash-2', 14)}</button>` : ''}
      </div></div>`;
  }).join('');
  return (
    H(
      'The stages every task moves through. Anything in a <b>Done</b> category status counts as complete: progress, overdue, reminders and “Mark complete” follow the category, not the name.',
    ) +
    (admin ? '' : `<div class="alert" style="margin-bottom:14px">${ic('lock', 15)}<div>Only workspace owners and admins can change statuses.</div></div>`) +
    `<div class="sblock" style="margin-top:0">${rows}</div>` +
    (admin
      ? `<div class="sblock"><h2>Add a status</h2><div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          <input class="input" id="wf-new-status" placeholder="e.g. Blocked, QA, Ready to ship" maxlength="40" style="max-width:260px" data-key-enter="wfAddStatus" aria-label="New status name">
          <select class="select" id="wf-new-cat" style="width:auto" aria-label="Category">${STATUS_CATS.map(c => `<option value="${c.id}" ${c.id === 'active' ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
          <button class="btn btn-primary" data-a="wfAddStatus">${ic('plus', 14)}Add status</button></div>
          <p class="hint" style="margin-top:8px">New statuses appear as board columns and in every status menu. The workspace always keeps at least one Done status and one that isn't.</p></div>`
      : '')
  );
}

export function labelsSection(H) {
  const admin = canManageWorkflow();
  const rows = LABELS.length
    ? LABELS.map((l, i) => {
        const n = uses('label', l.id);
        return `<div class="wfrow" data-sort="label" data-sort-id="${l.id}">
      <div class="wf-main">${admin ? `<span class="drag-h" data-drag-h title="Drag to reorder" aria-hidden="true">${ic('grip-vertical', 14)}</span>` : ''}<span class="pdot" style="--c:${l.c}" aria-hidden="true"></span>${
        admin
          ? `<input class="input" style="width:150px;flex:none;height:30px" value="${esc(l.name)}" maxlength="40" data-blur="wfRename" data-key-enter="blur" data-kind="label" data-id="${l.id}" aria-label="Label name">`
          : ''
      }<span class="faint num" style="font-size:12px;white-space:nowrap;width:56px;flex:none">${n} task${n === 1 ? '' : 's'}</span></div>
      <div class="wf-ctl">${swatches('label', l.id, l.key, admin)}${moveBtns('label', i, LABELS.length, admin)}${
        admin
          ? `<button class="ibtn ibtn-sm" data-a="wfDelLabel" data-id="${l.id}" aria-label="Delete ${esc(l.name)}" style="color:var(--red)">${ic('trash-2', 14)}</button>`
          : ''
      }</div></div>`;
      }).join('')
    : `<div class="faint" style="padding:10px 0">No labels yet.</div>`;
  return (
    H(
      'Tags you can put on any task, shared by the whole workspace. Anyone can add a label (also straight from a task’s label picker); owners and admins can rename, recolour and delete them.',
    ) +
    `<div class="sblock" style="margin-top:0">${rows}</div>
    <div class="sblock"><h2>Add a label</h2><div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <input class="input" id="wf-new-label" placeholder="e.g. Customer, Infra, Legal" maxlength="40" style="max-width:260px" data-key-enter="wfAddLabel" aria-label="New label name">
      <button class="btn btn-primary" data-a="wfAddLabel">${ic('plus', 14)}Add label</button></div></div>`
  );
}
