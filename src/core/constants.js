/* ---------- vocab ---------- */
/* Statuses and labels are managed per workspace (Settings → Statuses / Labels; data.statuses, data.labels).
   These arrays and the ST / LB lookups are kept in sync with the workspace by setWorkflow(), so code that
   reads them always sees the current workflow. Stored records hold a palette name (`c`); the runtime
   objects carry the CSS colour in `c` and the palette name in `key`. Completion follows the CATEGORY. */
export const PALETTE = ['gray', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'rose', 'violet'];
export const STATUS_CATS = [
  { id: 'not_started', name: 'Not started' },
  { id: 'active', name: 'Active' },
  { id: 'done', name: 'Done' },
];
export const DEFAULT_STATUSES = [
  { id: 'backlog', name: 'Backlog', c: 'st-backlog', cat: 'not_started', order: 1 },
  { id: 'todo', name: 'To Do', c: 'st-todo', cat: 'not_started', order: 2 },
  { id: 'progress', name: 'In Progress', c: 'st-progress', cat: 'active', order: 3 },
  { id: 'review', name: 'Review', c: 'st-review', cat: 'active', order: 4 },
  { id: 'done', name: 'Done', c: 'st-done', cat: 'done', order: 5 },
];
export const STATUSES = [];
export const ST = {};
export const PRIOS = [
  { id: 'urgent', name: 'Urgent', w: 4 },
  { id: 'high', name: 'High', w: 3 },
  { id: 'medium', name: 'Medium', w: 2 },
  { id: 'low', name: 'Low', w: 1 },
  { id: 'none', name: 'No priority', w: 0 },
];
export const PR = Object.fromEntries(PRIOS.map(p => [p.id, p]));
export const DEFAULT_LABELS = [
  { id: 'design', name: 'Design', c: 'violet', order: 1 },
  { id: 'frontend', name: 'Frontend', c: 'blue', order: 2 },
  { id: 'backend', name: 'Backend', c: 'teal', order: 3 },
  { id: 'research', name: 'Research', c: 'amber', order: 4 },
  { id: 'content', name: 'Content', c: 'rose', order: 5 },
  { id: 'bug', name: 'Bug', c: 'red', order: 6 },
  { id: 'qa', name: 'QA', c: 'green', order: 7 },
  { id: 'growth', name: 'Growth', c: 'orange', order: 8 },
];
export const LABELS = [];
export const LB = {};
export const colorVar = key => `var(--${key || 'gray'})`;
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
/** Points STATUSES / ST / LABELS / LB at the workspace's current workflow (in place). */
export function setWorkflow(statuses, labels) {
  const st = [...(statuses?.length ? statuses : DEFAULT_STATUSES)].sort(byOrder).map(x => ({ ...x, key: x.c, c: colorVar(x.c) }));
  const lb = [...(labels || DEFAULT_LABELS)].sort(byOrder).map(x => ({ ...x, key: x.c, c: colorVar(x.c) }));
  STATUSES.splice(0, STATUSES.length, ...st);
  LABELS.splice(0, LABELS.length, ...lb);
  for (const k of Object.keys(ST)) delete ST[k];
  for (const k of Object.keys(LB)) delete LB[k];
  st.forEach(x => (ST[x.id] = x));
  lb.forEach(x => (LB[x.id] = x));
}
setWorkflow();
export const isDoneId = id => ST[id]?.cat === 'done';
export const isDone = t => isDoneId(t?.status);
/** The status "Mark complete" uses ("done" while it exists) and the default open status ("todo"). */
export const doneId = () => (STATUSES.find(x => x.id === 'done' && x.cat === 'done') || STATUSES.find(x => x.cat === 'done'))?.id;
export const openId = () =>
  (STATUSES.find(x => x.id === 'todo' && x.cat === 'not_started') || STATUSES.find(x => x.cat === 'not_started') || STATUSES.find(x => x.cat !== 'done'))?.id;
export const doneIds = () => STATUSES.filter(x => x.cat === 'done').map(x => x.id);
export const PSTAT = {
  planning: { name: 'Planning', c: 'var(--gray)' },
  active: { name: 'In Progress', c: 'var(--blue)' },
  risk: { name: 'At Risk', c: 'var(--red)' },
  hold: { name: 'On Hold', c: 'var(--amber)' },
  complete: { name: 'Completed', c: 'var(--green)' },
};
export const PCOLORS = {
  indigo: '#5A67D8',
  blue: '#3B82C4',
  violet: '#8662C9',
  teal: '#23918A',
  rose: '#C54B78',
  amber: '#C48A1E',
  green: '#3D8E5F',
  slate: '#6B7280',
};
export const PICONS = [
  'globe',
  'smartphone',
  'megaphone',
  'rocket',
  'component',
  'building-2',
  'layout-grid',
  'palette',
  'code',
  'briefcase',
  'target',
  'layers',
  'zap',
  'heart',
  'folder',
  'sparkles',
];
export const ROLES = ['Owner', 'Admin', 'Member', 'Guest'];
export const TEAMS_SEED = [
  { id: 'design', name: 'Design', icon: 'palette', c: '#8662C9', desc: 'Product design, brand, and research' },
  { id: 'eng', name: 'Engineering', icon: 'code', c: '#3B82C4', desc: 'Web, mobile, and platform engineering' },
  { id: 'mkt', name: 'Marketing', icon: 'megaphone', c: '#C54B78', desc: 'Campaigns, content, and growth' },
  { id: 'product', name: 'Product', icon: 'target', c: '#C48A1E', desc: 'Roadmap, planning, and QA' },
];
