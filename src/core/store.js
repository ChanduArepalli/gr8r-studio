/* ---------- store ---------- */
import { TODAY, diffD, iso, parse, uid } from './utils.js';
import { DEFAULT_LABELS, DEFAULT_STATUSES, isDone, openId, PCOLORS, setWorkflow, ST, TEAMS_SEED } from './constants.js';
import { seed } from '../data/seed.js';
import { browserTz } from './timezones.js';

export const STORE_KEY = 'gr8r.v2';
/* gr8r:api */
/* Set by core/sync.js and actions/server.js when the app runs against the API. */
export const hooks = { afterSave: null, upload: null };
export const DEFAULT_PREFS = {
  theme: 'system',
  accent: 'indigo',
  side: 'comfortable',
  density: 'comfortable',
  weekStart: 1,
  dateFmt: 'MMM d',
  lang: 'English (US)',
  tz: browserTz(), // IANA id; older saved labels are converted by normalizeTz
  motion: 'system',
  home: 'home',
  openTasks: 'drawer',
  name: 'Tanjim Islam',
  title: 'Head of Product',
};
export function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const j = JSON.parse(raw);
      if (j && ((j.data && j.data.tasks) || j.server)) return j;
    }
  } catch {
    /* storage blocked or corrupt: start from seed data */
  }
  return null;
}
export const saved = load();
export const S = {
  data: normalizeTree(saved?.data || seed()),
  prefs: Object.assign({}, DEFAULT_PREFS, saved?.prefs || {}),
  views: saved?.views || {},
  ui: {
    fx: {},
    auth: null,
    authStep: 'login',
    onb: 0,
    onbData: { use: 'product', team: 'kanban', size: '2-10', ws: '', proj: 'Website Launch', tmpl: 'web', invites: '' },
    route: 'home',
    params: {},
    history: [],
    collapsed: !!saved?.collapsed,
    mnav: false,
    expanded: { p1: true },
    drawer: null,
    drawerFull: false,
    drawerTab: 'comments',
    modals: [],
    pop: null,
    palette: null,
    loading: false,
    offline: false,
    sel: new Set(),
    composer: null,
    editCell: null,
    openTasks: {},
    collapsedGroups: {},
    calDate: iso(TODAY),
    calMode: 'month',
    tlZoom: 'week',
    tlGroup: 'status',
    fileView: 'grid',
    projView: 'grid',
    homeTab: 'upcoming',
    inboxCat: 'all',
    inboxUnread: false,
    inboxSel: null,
    notifFilter: 'all',
    settings: 'appearance',
    searchQ: '',
    searchCat: 'all',
    myView: 'list',
    membersTab: 'members',
    collapsedCols: {},
    errors: {},
    drafts: {},
  },
};
export let _saveT;
export function save() {
  clearTimeout(_saveT);
  _saveT = setTimeout(() => {
    try {
      // with the API on, workspace data lives in Postgres; only UI preferences stay in the browser
      const server = S.ui.mode === 'server';
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ data: server ? undefined : S.data, server: server || undefined, prefs: S.prefs, views: S.views, collapsed: S.ui.collapsed }),
      );
    } catch {
      /* storage full or blocked: keep working in memory */
    }
  }, 150);
  hooks.afterSave?.();
}

/* ---------- lookups ---------- */
export const D = () => S.data;
export const me = () => D().members.find(m => m.id === D().me);
export const mem = id => D().members.find(m => m.id === id);
export const proj = id => D().projects.find(p => p.id === id);
export const task = id => D().tasks.find(t => t.id === id);
export const pColor = p => PCOLORS[p?.color] || PCOLORS.slate;
export const visibleProjects = () =>
  D()
    .projOrder.map(proj)
    .filter(Boolean)
    .filter(p => !p.archived);
export const canSee = p => !p.private || p.members.includes(D().me);
/** Top-level tasks of a project (boards, lists, timelines, progress). Sub-tasks hang under them. */
export const tasksOf = pid => D().tasks.filter(t => t.project === pid && !t.archived && !t.parent);
/** Every task of a project, sub-tasks included (calendar, counts, project-wide operations). */
export const tasksOfAll = pid => D().tasks.filter(t => t.project === pid && !t.archived);
/** Every visible task, sub-tasks included (My Tasks, Calendar, Search, workload). */
export const allTasks = () => D().tasks.filter(t => !t.archived && canSee(proj(t.project)));
export const topOnly = ts => ts.filter(t => !t.parent || !ts.some(x => x.id === t.parent));

/* ---------- sub-tasks: every sub-task is a task with `parent` (up to 5 levels, depth 0–4) ---------- */
export const MAX_DEPTH = 4;
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.created ?? 0) - (b.created ?? 0);
export const kids = t =>
  D()
    .tasks.filter(x => x.parent === t.id && !x.archived)
    .sort(byOrder);
export function ancestors(t) {
  const out = [];
  let p = t?.parent ? task(t.parent) : null;
  for (let i = 0; p && i <= MAX_DEPTH; i++) {
    out.unshift(p);
    p = p.parent ? task(p.parent) : null;
  }
  return out;
}
export const depthOf = t => ancestors(t).length;
/** All tasks below `t` (archived ones included), depth-first. */
export function branch(t) {
  const out = [];
  const walk = id => D().tasks.forEach(x => x.parent === id && (out.push(x), walk(x.id)));
  walk(t.id);
  return out;
}
/** Levels below `t` (0 = no sub-tasks). */
export const height = t => branch(t).reduce((h, x) => Math.max(h, depthOf(x) - depthOf(t)), 0);
export function subStats(t) {
  const k = kids(t);
  const done = k.filter(x => isDone(x)).length;
  return { n: k.length, done, pct: k.length ? Math.round((done / k.length) * 100) : 0 };
}
/** Can `t` (with its branch) be placed under `p`? Same project, not inside its own branch, ≤ 5 levels. */
export function canNest(t, p) {
  if (!p || p.id === t.id || p.project !== t.project) return false;
  if (branch(t).some(x => x.id === p.id)) return false;
  return depthOf(p) + 1 + height(t) <= MAX_DEPTH;
}
/** Converts checklist sub-tasks (older local data, the offline demo) into child tasks; fills parent/depth. */
/** Keeps the runtime status/label lookups on the workspace's workflow (cheap; called on load and every render). */
export function syncWorkflow(data = S?.data) {
  if (!data) return;
  if (!Array.isArray(data.statuses) || !data.statuses.length) data.statuses = DEFAULT_STATUSES.map(x => ({ ...x }));
  if (!Array.isArray(data.labels)) data.labels = DEFAULT_LABELS.map(x => ({ ...x }));
  if (!Array.isArray(data.assigners)) data.assigners = [];
  setWorkflow(data.statuses, data.labels);
}
export function normalizeTree(data) {
  if (!data?.tasks) return data;
  syncWorkflow(data);
  for (const t of data.tasks) if (!ST[t.status]) t.status = openId(); // e.g. a status deleted while offline
  const ids = new Set(data.tasks.map(t => t.id));
  const add = [];
  for (const t of data.tasks) {
    if (t.parent === undefined) t.parent = null;
    if (t.assignedBy === undefined) t.assignedBy = null;
    if (t.assignedAt === undefined) t.assignedAt = t.assignee ? iso(new Date(t.created || Date.now())) : null;
    if (Array.isArray(t.subtasks)) {
      const p = data.projects?.find(x => x.id === t.project);
      t.subtasks.forEach((s, i) => {
        const id = ids.has(s.id) ? uid('t') : s.id;
        ids.add(id);
        if (p) p.seq = (p.seq || 200) + 1;
        add.push({
          id,
          key: p ? `${p.key}-${p.seq}` : s.id,
          project: t.project,
          parent: t.id,
          title: s.title,
          status: s.done ? 'done' : 'todo',
          assignee: s.assignee || null,
          priority: 'none',
          due: s.due || null,
          start: null,
          labels: [],
          attachments: [],
          deps: [],
          desc: s.note ? `<p>${String(s.note).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</p>` : '',
          estimate: null,
          created: t.created,
          updated: t.updated,
          order: i,
          fav: false,
          recur: null,
          archived: !!t.archived,
          archivedAt: t.archivedAt || null,
          ...(s.done ? { completedAt: t.updated } : {}),
        });
      });
      delete t.subtasks;
    }
  }
  data.tasks.push(...add);
  const byId = new Map(data.tasks.map(t => [t.id, t]));
  for (const t of data.tasks) {
    let d = 0;
    for (let p = byId.get(t.parent); p && d <= 4; p = byId.get(p.parent)) d++; // literal: runs while the store is created
    t.depth = d;
  }
  return data;
}
export const isOver = t => t.due && !isDone(t) && diffD(parse(t.due), TODAY) < 0;
export const commentsOf = tid => D().comments.filter(c => c.task === tid);
export function progressOf(pid) {
  const ts = tasksOf(pid);
  if (!ts.length) return 0;
  return Math.round((ts.filter(t => isDone(t)).length / ts.length) * 100);
}
export function taskProg(t) {
  if (isDone(t)) return 100;
  const s = subStats(t);
  if (s.n) return s.pct;
  return { backlog: 0, todo: 5, progress: 45, review: 80 }[t.status] || 0;
}

/* ---------- activity + notification helpers ---------- */
export function logAct(verb, t, extra = '') {
  D().activity.unshift({ id: uid('a'), by: D().me, verb, task: t?.id || null, project: t?.project || null, at: Date.now(), extra });
  if (t) t.updated = Date.now();
}

/* ---------- teams (workspace data, seeded on first use) ---------- */
export const NO_TEAM = { id: '', name: 'No team', icon: 'users', c: '#8A867E', desc: '' };
export function teamsList() {
  const d = D();
  if (!d.teams) d.teams = TEAMS_SEED.map(t => ({ ...t }));
  return d.teams;
}
export function team(id) {
  return teamsList().find(t => t.id === id) || null;
}
export const TM = new Proxy({}, { get: (_, k) => team(k) || NO_TEAM });
