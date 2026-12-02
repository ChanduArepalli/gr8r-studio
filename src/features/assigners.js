/* ---------- "Assigned by": helpers + Settings → Assigned by ---------- */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { D, mem } from '../core/store.js';
import { av } from '../ui/helpers.js';
import { canManageWorkflow } from './workflow.js';

/** Options are ids "ab-…"; anything else is a member id. */
export const isOption = id => typeof id === 'string' && id.startsWith('ab-');
export const assigners = () => [...(D().assigners || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
export const assignerOf = id => (isOption(id) ? D().assigners?.find(a => a.id === id) : null);

/** Display name for a task's assignedBy (option name, member name, or null). */
export function assignedByName(id) {
  if (!id) return null;
  if (isOption(id)) return assignerOf(id)?.name ?? null;
  return mem(id)?.name ?? null;
}
/** Small icon for an assignedBy value: the member's avatar, or a briefcase for a listed name. */
export const assignedByIcon = (id, size = 'sm') =>
  isOption(id) ? `<span class="ab-ic" aria-hidden="true">${ic('briefcase', 12)}</span>` : av(id || null, size, false);

/** Pill button used in lists, the table and the task panel. */
export function cellAssignedBy(t) {
  const n = assignedByName(t.assignedBy);
  return `<button class="pillbtn ${n ? '' : 'empty'}" data-a="pop" data-pop="assignedBy" data-id="${t.id}" aria-label="Assigned by">${n ? `${assignedByIcon(t.assignedBy)}<span class="trunc">${esc(n)}</span>` : `${ic('user-round-plus', 13)}<span>Set</span>`}</button>`;
}

const uses = id => D().tasks.filter(t => t.assignedBy === id).length;

export function assignersSection(H) {
  const admin = canManageWorkflow();
  const list = assigners();
  const rows = list.length
    ? list
        .map((a, i) => {
          const n = uses(a.id);
          return `<div class="wfrow" data-sort="assigner" data-sort-id="${a.id}">
      <div class="wf-main">${admin ? `<span class="drag-h" data-drag-h title="Drag to reorder" aria-hidden="true">${ic('grip-vertical', 14)}</span>` : ''}<span class="ab-ic" aria-hidden="true">${ic('briefcase', 12)}</span>${
        admin
          ? `<input class="input" style="width:220px;flex:none;height:30px" value="${esc(a.name)}" maxlength="60" data-blur="abRename" data-key-enter="blur" data-id="${a.id}" aria-label="Name">`
          : `<span style="width:220px">${esc(a.name)}</span>`
      }<span class="faint num" style="font-size:12px;white-space:nowrap;width:56px;flex:none">${n} task${n === 1 ? '' : 's'}</span></div>
      <div class="wf-ctl">${
        admin
          ? `<button class="ibtn ibtn-xs" data-a="abMove" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ic('chevron-up', 13)}</button><button class="ibtn ibtn-xs" data-a="abMove" data-i="${i}" data-d="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move down">${ic('chevron-down', 13)}</button><button class="ibtn ibtn-sm" data-a="abDel" data-id="${a.id}" aria-label="Delete ${esc(a.name)}" style="color:var(--red)">${ic('trash-2', 14)}</button>`
          : ''
      }</div></div>`;
        })
        .join('')
    : `<div class="faint" style="padding:10px 0">No names yet. Members of the workspace can always be picked.</div>`;
  return (
    H(
      'Who a task came from. Pick any workspace member, or a name from this list — clients, managers or departments who aren’t members. Anyone can add a name (also straight from a task’s picker); owners and admins can rename, reorder and delete them.',
    ) +
    `<div class="sblock" style="margin-top:0">${rows}</div>
    <div class="sblock"><h2>Add a name</h2><div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <input class="input" id="ab-new" placeholder="e.g. Acme Corp, Sales team, CEO" maxlength="60" style="max-width:280px" data-key-enter="abAdd" aria-label="New name">
      <button class="btn btn-primary" data-a="abAdd">${ic('plus', 14)}Add</button></div>
      <p class="hint" style="margin-top:8px">Assigned date is filled in automatically with the day a task gets its assignee, and you can change it on any task.</p></div>`
  );
}
