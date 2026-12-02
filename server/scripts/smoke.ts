/**
 * End-to-end smoke test against a running API seeded with scripts/seed.ts.
 *   API_URL=http://localhost:3000 tsx scripts/smoke.ts
 * Exits non-zero on the first failed expectation.
 */
const API = (process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PW = process.env.SEED_PASSWORD ?? "gr8r-demo-2026!";
let passed = 0;

class Client {
  cookie = "";
  ws: string | null = null;
  constructor(public label: string) {}
  async req(method: string, path: string, body?: unknown, extra: RequestInit = {}) {
    const headers: Record<string, string> = { ...(extra.headers as Record<string, string>) };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.ws) headers["x-workspace-id"] = this.ws;
    let payload = extra.body;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(API + path, { method, headers, body: payload as BodyInit });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b?: unknown) => this.req("POST", p, b ?? {});
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);
  sync = (ops: unknown[]) => this.post("/api/state/sync", { ops });
}

function ok(cond: unknown, msg: string, detail?: unknown): asserts cond {
  if (!cond) {
    console.error(`✗ ${msg}`, detail !== undefined ? JSON.stringify(detail, null, 2).slice(0, 1500) : "");
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${msg}`);
}
const expectStatus = (r: { status: number; data: unknown }, s: number, msg: string) => ok(r.status === s, `${msg} (${s})`, r);

async function login(email: string, label: string) {
  const c = new Client(label);
  const r = await c.post("/api/auth/login", { email, password: PW });
  expectStatus(r, 200, `${label} signs in`);
  return c;
}

const uniq = Date.now().toString(36);

async function main() {
  // ---------------------------------------------------------------- health + auth
  const anon = new Client("anon");
  expectStatus(await anon.get("/api/health"), 200, "health");
  expectStatus(await anon.get("/api/state"), 401, "state requires auth");
  expectStatus(await anon.post("/api/auth/login", { email: "hello@gr8rstudio.com", password: "wrong-password-1" }), 401, "wrong password rejected");
  expectStatus(await anon.post("/api/auth/login", { email: "nobody@example.com", password: "whatever-123" }), 401, "unknown user rejected identically");
  expectStatus(await anon.post("/api/auth/register", { name: "X", email: "bad", password: "short" }), 422, "register validates input");

  const owner = await login("hello@gr8rstudio.com", "owner (m1)");
  const member = await login("john@gr8rstudio.com", "member (m3)");
  const admin = await login("sarah@gr8rstudio.com", "admin (m2)");
  const backend = await login("marcus@gr8rstudio.com", "member (m6)");
  for (const c of [owner, member, admin, backend]) c.ws = "w1";

  const me = await owner.get("/api/auth/me");
  ok(me.data.user.id === "m1" && me.data.workspaces.length === 3, "me returns user + 3 workspaces", me.data);

  // ---------------------------------------------------------------- state shape matches the SPA
  const st = await owner.get("/api/state");
  expectStatus(st, 200, "state loads");
  const d = st.data.data;
  ok(d.me === "m1" && d.ws.name === "Gr8r Studio" && d.ws.url === "gr8rstudio", "ws + me", d.ws);
  ok(d.members.length === 8 && d.members[0].role === "Owner" && d.members.find((m: any) => m.id === "m8").status === "invited", "members in SPA shape");
  ok(d.projects.length === 7 && d.projOrder.join() === "p1,p2,p3,p4,p5,p6,p7", "admin/owner sees all 7 projects incl. private p6");
  const t3 = d.tasks.find((t: any) => t.id === "t3");
  const t3subs = d.tasks.filter((t: any) => t.parent === "t3");
  ok(t3 && t3.key === "WEB-109" && t3.parent === null && t3.depth === 0 && t3subs.length === 4 && t3subs.every((s: any) => s.depth === 1 && /^WEB-\d+$/.test(s.key)) && t3.attachments.length === 2 && t3.fav === true && t3.desc.includes("<b>"), "task t3 shape (key, sub-tasks as child tasks, attachments, fav, html desc)", t3);
  ok(typeof t3.created === "number" && typeof t3.updated === "number" && t3.order === 3, "timestamps are epoch ms, order kept");
  ok(d.comments.find((c: any) => c.id === "c1").re["👍"].length === 2, "comment reactions");
  ok(d.notifs.length === 10 && d.notifs.filter((n: any) => !n.read).length === 6, "notifications for m1");
  ok(d.files.length === 12 && d.events.length === 6 && d.savedViews.length === 1 && d.invoices[0].amt === "$96.00", "files/events/views/invoices");
  ok(d.teams.length === 4 && d.sessions.some((s: any) => s.cur), "teams + current session");
  ok(st.data.prefs.name === "Tanjim Islam", "prefs merged with profile");
  ok(d.notifPrefs.email_mention === true && !("emailMention" in d.notifPrefs), "JSON values round-trip unchanged (snake_case keys kept)", d.notifPrefs);

  // ---------------------------------------------------------------- visibility
  const mst = (await member.get("/api/state")).data.data;
  ok(!mst.projects.some((p: any) => p.id === "p6") && !mst.tasks.some((t: any) => t.project === "p6"), "member cannot see private project p6 or its tasks");
  const bst = (await backend.get("/api/state")).data.data;
  ok(bst.projects.some((p: any) => p.id === "p6"), "project member m6 sees private p6");
  expectStatus(await member.get("/api/projects/p6"), 404, "private project is 404 for non-members");
  ok(mst.notifs.length === 0, "notifications are per-user");

  // ---------------------------------------------------------------- sync: create project + task with subtasks
  const pid = "p" + uniq;
  const tid = "t" + uniq;
  let r = await member.sync([
    { op: "put", c: "projects", id: pid, v: { key: "SMK", name: "Smoke Project", icon: "zap", color: "teal", status: "active", team: "eng", lead: "m3", members: ["m3", "m4"], desc: "", milestones: [{ name: "M1", date: "2030-01-01" }] } },
    // the sub-task is sent before its parent: sync writes parents first
    { op: "put", c: "tasks", id: "s" + uniq, v: { project: pid, parent: tid, title: "Sub A", status: "todo" } },
    { op: "put", c: "tasks", id: tid, v: { project: pid, title: "First task", status: "todo", assignee: "m4", priority: "high", due: "2030-01-10", labels: ["frontend"], desc: "<p onclick=alert(1)>Hi<script>x()</script></p>", order: 1 } },
    { op: "put", c: "activity", id: "a" + uniq, v: { by: "m1", verb: "created", task: tid, project: pid, extra: "" } },
  ]);
  ok(r.status === 200 && r.data.applied === 4 && r.data.rejected.length === 0, "sync creates project, task + sub-task (child first in the batch), activity", r.data);
  let task = (await member.get(`/api/tasks/${tid}`)).data;
  ok(task.key === "SMK-103" && task.desc === "<p>Hi</p>", "server assigns key and sanitizes HTML", task);
  const subA = (await member.get(`/api/tasks/s${uniq}`)).data;
  ok(subA.parent === tid && subA.depth === 1 && subA.key === "SMK-106" && subA.project === pid, "sub-task is a full task under its parent", subA);
  ok(task.activity[0].by === "m3", "activity actor is the caller, not the claimed 'by'", task.activity);
  const emma = await login("emma@gr8rstudio.com", "member (m4)");
  emma.ws = "w1";
  let en = (await emma.get("/api/notifications")).data.notifications;
  ok(en.some((n: any) => n.type === "assign" && n.task === tid && n.by === "m3"), "assignee gets an 'assign' notification", en.slice(0, 3));

  // ---------------------------------------------------------------- sync: update status, subtasks, fav
  r = await member.sync([
    { op: "put", c: "tasks", id: tid, v: { ...task, status: "done", fav: true } },
    { op: "put", c: "tasks", id: "s" + uniq, v: { ...subA, status: "done" } },
    { op: "put", c: "tasks", id: "s2" + uniq, v: { project: pid, parent: tid, title: "Sub B", status: "todo" } },
  ]);
  ok(r.data.applied === 3, "sync updates task and sub-tasks", r.data);
  task = (await member.get(`/api/tasks/${tid}`)).data;
  const kids = (await member.get(`/api/tasks/${tid}/subtasks`)).data;
  ok(task.status === "done" && task.completedAt && task.fav && kids.length === 2 && kids.find((k: any) => k.id === "s" + uniq).status === "done", "status/completedAt/fav updated; sub-tasks listed", { task, kids });
  ok(!(await owner.get(`/api/tasks/${tid}`)).data.fav, "favorites are per-user");

  // ---------------------------------------------------------------- comments, mentions, reactions
  const cid = "c" + uniq;
  r = await member.sync([{ op: "put", c: "comments", id: cid, v: { task: tid, text: "Ping @Tanjim Islam please review", re: {} } }]);
  ok(r.data.applied === 1, "comment via sync");
  const on = (await owner.get("/api/notifications")).data;
  ok(on.notifications.some((n: any) => n.type === "mention" && n.task === tid), "mentioned user notified");
  r = await owner.post(`/api/comments/${cid}/reactions`, { emoji: "🎉" });
  ok(r.data.re["🎉"].includes("m1"), "reaction toggled on");
  r = await member.sync([{ op: "put", c: "comments", id: cid, v: { task: tid, text: "Ping @Tanjim Islam please review", re: { "🎉": [] } } }]);
  const cm = (await member.get(`/api/tasks/${tid}/comments`)).data.comments.find((c: any) => c.id === cid);
  ok(cm.re["🎉"].includes("m1"), "a user cannot remove someone else's reaction", cm);
  r = await owner.patch(`/api/comments/${cid}`, { text: "hijack" });
  expectStatus(r, 403, "cannot edit someone else's comment");
  r = await owner.del(`/api/comments/${cid}`);
  expectStatus(r, 204, "owner (admin) can delete any comment");

  // ---------------------------------------------------------------- permissions through sync
  r = await member.sync([{ op: "put", c: "tasks", id: "t49", v: { project: "p6", title: "Sneaky", status: "todo" } }]);
  ok(r.data.rejected.length === 1 && r.data.rejected[0].code === "not_found", "member cannot write into a private project", r.data);
  r = await member.sync([{ op: "put", c: "members", id: "m4", v: { name: "Emma Wilson", email: "emma@gr8rstudio.com", role: "Admin", team: "design", title: "Product Designer", c: "#23918A", status: "active", tz: "Berlin" } }]);
  ok(r.data.rejected[0]?.code === "forbidden", "member cannot promote someone", r.data);
  r = await member.sync([{ op: "set", c: "ws", v: { name: "Hacked", url: "hacked" } }]);
  ok(r.data.rejected[0]?.code === "forbidden", "member cannot rename the workspace");
  r = await member.sync([{ op: "put", c: "tasks", id: "t1", v: { project: "p1", title: "" } }]);
  ok(r.data.rejected[0]?.code === "validation_failed", "invalid task rejected with validation error", r.data);
  r = await member.sync([
    { op: "put", c: "tasks", id: "t" + uniq + "x", v: { project: pid, title: "Batch ok", status: "backlog" } },
    { op: "put", c: "tasks", id: "t" + uniq + "y", v: { project: "nope", title: "Batch bad" } },
  ]);
  ok(r.data.applied === 1 && r.data.rejected.length === 1, "one bad op does not block the batch", r.data);

  // ---------------------------------------------------------------- REST: tasks + projects
  r = await member.get(`/api/tasks?assignee=me&status=todo,progress`);
  ok(r.status === 200 && r.data.tasks.every((t: any) => t.assignee === "m3" && ["todo", "progress"].includes(t.status)), "task filters", r.data.tasks?.length);
  r = await member.get(`/api/tasks?q=wireframes`);
  ok(r.data.tasks.some((t: any) => t.id === "t3"), "full-text task search");
  r = await member.post("/api/tasks", { project: pid, title: "REST task", priority: "low" });
  expectStatus(r, 201, "REST create task");
  const rid = r.data.id;
  ok(r.data.key === "SMK-115", "sequential keys continue across tasks and sub-tasks (103 … 115)", r.data.key);
  r = await member.patch(`/api/tasks/${rid}`, { status: "review", assignee: "m3" });
  ok(r.data.status === "review" && r.data.assignee === "m3" && r.data.title === "REST task", "REST PATCH merges partial update", r.data);
  r = await member.post(`/api/tasks/${rid}/subtasks`, { title: "via REST" });
  ok(r.status === 201 && r.data.parent === rid && r.data.status === "todo", "REST add sub-task", r.data);
  const restSub = r.data.id;
  r = await member.patch(`/api/tasks/${rid}/subtasks/${restSub}`, { done: true });
  ok(r.data.status === "done", "REST complete sub-task (legacy done flag)", r.data);

  // ---------------------------------------------------------------- nested sub-tasks: rules
  const levels = [rid, restSub];
  for (let lvl = 2; lvl <= 4; lvl++) {
    r = await member.post(`/api/tasks/${levels.at(-1)}/subtasks`, { title: `Level ${lvl + 1}` });
    ok(r.status === 201 && r.data.depth === lvl, `sub-task at level ${lvl + 1}`, r.data);
    levels.push(r.data.id);
  }
  const chain = levels.at(-1)!;
  r = await member.post(`/api/tasks/${chain}/subtasks`, { title: "Level 6" });
  ok(r.status === 400 && r.data.error.code === "invalid_tree" && /5 levels/.test(r.data.error.message), "a 6th level is refused", r.data);
  r = await member.sync([
    { op: "put", c: "tasks", id: rid, v: { ...(await member.get(`/api/tasks/${rid}`)).data, parent: chain } },
    { op: "put", c: "tasks", id: "s2" + uniq, v: { project: pid, parent: tid, title: "Sub B (renamed in the same batch)", status: "todo" } },
  ]);
  ok(r.status === 200 && r.data.rejected[0]?.code === "invalid_tree" && /own sub-tasks|5 levels/.test(r.data.rejected[0].message), "a task can't move under its own branch", r.data);
  ok(r.data.applied === 1 && (await member.get(`/api/tasks/s2${uniq}`)).data.title.startsWith("Sub B (renamed"), "a rejected change doesn't undo the rest of the batch (database errors stay per-op)", r.data);
  r = await member.sync([{ op: "put", c: "tasks", id: "x" + uniq, v: { project: pid, parent: "t3", title: "Wrong project" } }]);
  ok(r.data.rejected[0]?.message === "A sub-task must be in the same project as its parent", "a sub-task must share its parent's project", r.data);
  r = await member.patch(`/api/tasks/${tid}`, { parent: levels[3] }); // tid has its own sub-tasks: 4 + 2 levels
  ok(r.status === 400 && /5 levels/.test(r.data.error.message), "moving a branch can't exceed 5 levels", r.data);
  r = await member.patch(`/api/tasks/${tid}`, { parent: levels[2] }); // 3 + 2 levels: fits
  ok(r.status === 200 && r.data.depth === 3 && (await member.get(`/api/tasks/s${uniq}`)).data.depth === 4, "moving a branch re-levels its sub-tasks", r.data);
  ok((await member.patch(`/api/tasks/${tid}`, { parent: null })).data.depth === 0, "a sub-task can become top-level again");
  r = await member.patch(`/api/tasks/${rid}`, { project: "p1" });
  ok(r.data.project === "p1" && r.data.key.startsWith("WEB-"), "moving a task re-keys it in the new project", r.data.key);
  const deep = (await member.get(`/api/tasks/${chain}`)).data;
  ok(deep.project === "p1" && deep.key.startsWith("WEB-") && deep.depth === 4, "its whole branch moves with it, re-keyed", deep);
  r = await member.post(`/api/tasks/${rid}/comments`, { text: "REST comment" });
  expectStatus(r, 201, "REST comment");
  // archive / restore / delete follow the branch
  const archivedRoot = (await member.patch(`/api/tasks/${rid}`, { archived: true, archivedAt: Date.now() })).data;
  ok(archivedRoot.archived && (await member.get(`/api/tasks/${chain}`)).data.archived, "archiving a task archives its sub-tasks");
  await member.patch(`/api/tasks/${rid}`, { archived: false, archivedAt: null });
  ok(!(await member.get(`/api/tasks/${chain}`)).data.archived, "restoring brings them back");
  r = await member.sync([{ op: "del", c: "tasks", id: rid }, { op: "del", c: "tasks", id: chain }]);
  ok(r.data.rejected.length === 0 && (await member.get(`/api/tasks/${chain}`)).status === 404 && (await member.get(`/api/tasks/${levels[2]}`)).status === 404, "deleting a task deletes its branch (and a repeated delete is harmless)", r.data);
  r = await member.get(`/api/projects?archived=false`);
  ok(r.data.projects.find((p: any) => p.id === pid)?.stats.total >= 2, "project list with stats");
  r = await member.patch(`/api/projects/${pid}`, { archived: true });
  ok(r.data.archived === true && typeof r.data.archivedAt === "number", "archive project");
  r = await member.patch(`/api/projects/${pid}`, { archived: false });
  ok(r.data.archived === false, "restore project");
  r = await member.patch(`/api/projects/${pid}`, { private: true });
  ok(r.status === 200, "lead can make own project private");
  expectStatus(await admin.get(`/api/projects/${pid}`), 200, "admins still see private projects");

  // ---------------------------------------------------------------- labels + statuses (workflow)
  let wst = (await owner.get("/api/state")).data.data;
  ok(wst.statuses.map((x: any) => `${x.id}:${x.cat}`).join() === "backlog:not_started,todo:not_started,progress:active,review:active,done:done" && wst.labels.length === 8, "workspace starts with the five statuses and eight labels", { s: wst.statuses, l: wst.labels.length });
  r = await member.sync([{ op: "put", c: "labels", id: "hotfix" + uniq, v: { name: "Hotfix " + uniq, c: "red" } }]);
  ok(r.data.applied === 1, "members can add a label (e.g. from the picker)", r.data);
  r = await member.sync([{ op: "put", c: "labels", id: "hotfix" + uniq, v: { name: "Renamed by member", c: "red" } }]);
  ok(r.data.rejected[0]?.code === "forbidden", "renaming a label needs an admin", r.data);
  r = await admin.sync([{ op: "put", c: "labels", id: "hotfix" + uniq, v: { name: "Hot fix " + uniq, c: "orange" } }, { op: "put", c: "labels", id: "dupe" + uniq, v: { name: "design", c: "gray" } }]);
  ok(r.data.applied === 1 && /already exists/.test(r.data.rejected[0]?.message), "admin renames/recolours; duplicate names refused", r.data);
  const lt = (await member.get(`/api/tasks/${tid}`)).data;
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...lt, labels: ["hotfix" + uniq, "no-such-label"] } }]);
  ok(JSON.stringify((await member.get(`/api/tasks/${tid}`)).data.labels) === JSON.stringify(["hotfix" + uniq]), "unknown labels are dropped from tasks");
  r = await member.sync([{ op: "put", c: "statuses", id: "shipped", v: { name: "Shipped", c: "teal", cat: "done" } }]);
  ok(r.data.rejected[0]?.code === "forbidden", "only admins manage statuses", r.data);
  r = await admin.sync([{ op: "put", c: "statuses", id: "shipped", v: { name: "Shipped", c: "teal", cat: "done", order: 4.5 } }, { op: "put", c: "statuses", id: "blocked", v: { name: "Blocked", c: "red", cat: "active" } }]);
  ok(r.data.applied === 2, "admin adds custom statuses", r.data);
  const before = (await member.get(`/api/tasks/${tid}`)).data;
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...before, status: "todo" } }]);
  r = await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...(await member.get(`/api/tasks/${tid}`)).data, status: "shipped" } }]);
  let shipped = (await member.get(`/api/tasks/${tid}`)).data;
  const emmaN = (await emma.get("/api/notifications")).data.notifications;
  ok(r.data.applied === 1 && shipped.status === "shipped" && shipped.completedAt && emmaN.some((n: any) => n.task === tid && n.text === "completed"), "a custom Done-category status completes the task (completedAt, 'completed' notification)", { shipped, n: emmaN.slice(0, 3) });
  ok((await member.get(`/api/projects?archived=false`)).data.projects.find((p: any) => p.id === pid).stats.done >= 1, "project stats count it as done");
  r = await admin.sync([{ op: "put", c: "statuses", id: "shipped", v: { name: "Shipped", c: "teal", cat: "active", order: 4.5 } }]);
  shipped = (await member.get(`/api/tasks/${tid}`)).data;
  ok(r.data.applied === 1 && !shipped.completedAt, "changing a status's category updates its tasks", shipped);
  r = await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...shipped, status: "nope" } }]);
  ok(/Unknown status/.test(r.data.rejected[0]?.message), "unknown status refused", r.data);
  r = await admin.sync([{ op: "del", c: "statuses", id: "shipped" }]);
  ok(/still use/.test(r.data.rejected[0]?.message), "a status in use can't be deleted", r.data);
  r = await admin.sync([{ op: "put", c: "tasks", id: tid, v: { ...shipped, status: "blocked" } }, { op: "del", c: "statuses", id: "shipped" }]);
  ok(r.data.applied === 2 && (await member.get(`/api/tasks/${tid}`)).data.status === "blocked", "moving its tasks then deleting it in one batch works", r.data);
  r = await admin.sync([{ op: "put", c: "statuses", id: "done", v: { name: "Done", c: "st-done", cat: "active" } }]);
  ok(/at least one status in the Done category/.test(r.data.rejected[0]?.message), "the workspace keeps at least one Done status", r.data);
  r = await admin.sync([{ op: "del", c: "labels", id: "hotfix" + uniq }]);
  ok(r.data.applied === 1 && (await member.get(`/api/tasks/${tid}`)).data.labels.length === 0, "deleting a label removes it from tasks", r.data);
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...(await member.get(`/api/tasks/${tid}`)).data, status: "done" } }]);
  await admin.sync([{ op: "del", c: "statuses", id: "blocked" }]);

  // ---------------------------------------------------------------- assigned by + assigned date
  const ab = "ab-client" + uniq.toLowerCase().replace(/[^a-z0-9]/g, "");
  r = await member.sync([{ op: "put", c: "assigners", id: ab, v: { name: "Client " + uniq } }]);
  ok(r.data.applied === 1 && (await member.get("/api/state")).data.data.assigners.some((x: any) => x.id === ab), "members can add an 'Assigned by' option; it's in the state", r.data);
  r = await member.sync([{ op: "put", c: "assigners", id: ab, v: { name: "Renamed" } }]);
  ok(r.data.rejected[0]?.code === "forbidden", "renaming an option needs an admin", r.data);
  r = await admin.sync([{ op: "put", c: "assigners", id: "ab-x" + uniq.toLowerCase().replace(/[^a-z0-9]/g, ""), v: { name: "client " + uniq } }]);
  ok(/already in the list/.test(r.data.rejected[0]?.message), "duplicate option names refused", r.data);
  let at = (await member.get(`/api/tasks/${tid}`)).data;
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...at, assignee: null, assignedAt: null } }]);
  at = (await member.get(`/api/tasks/${tid}`)).data;
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...at, assignee: wst.me, assignedBy: ab } }]);
  at = (await member.get(`/api/tasks/${tid}`)).data;
  ok(/^\d{4}-\d{2}-\d{2}$/.test(at.assignedAt ?? "") && at.assignedBy === ab, "assigning fills Assigned date; Assigned by option saved", at);
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...at, assignedAt: "2030-01-05", assignedBy: wst.me } }]);
  at = (await member.get(`/api/tasks/${tid}`)).data;
  ok(at.assignedAt === "2030-01-05" && at.assignedBy === wst.me, "Assigned date is editable; a member can be Assigned by", at);
  const { assignedBy: _ab, assignedAt: _aa, ...older } = at;
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...older, title: at.title } }]);
  at = (await member.get(`/api/tasks/${tid}`)).data;
  ok(at.assignedAt === "2030-01-05" && at.assignedBy === wst.me, "clients that don't send the fields leave them unchanged", at);
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...at, assignedBy: "not-a-member" } }]);
  ok((await member.get(`/api/tasks/${tid}`)).data.assignedBy === null, "unknown Assigned by is cleared");
  await member.sync([{ op: "put", c: "tasks", id: tid, v: { ...at, assignedBy: ab } }]);
  r = await member.sync([{ op: "del", c: "assigners", id: ab }]);
  ok(r.data.rejected[0]?.code === "forbidden", "only admins delete options", r.data);
  r = await admin.sync([{ op: "del", c: "assigners", id: ab }]);
  ok(r.data.applied === 1 && (await member.get(`/api/tasks/${tid}`)).data.assignedBy === null, "deleting an option clears it from tasks", r.data);

  // ---------------------------------------------------------------- files
  const fd = new FormData();
  fd.append("file", new Blob(["hello gr8r"], { type: "text/plain" }), "notes.txt");
  fd.append("task", tid);
  r = await member.req("POST", "/api/files", undefined, { body: fd });
  ok(r.status === 201 && r.data.files[0].size === "10 B" && r.data.files[0].url, "upload file", r.data);
  const fid = r.data.files[0].id;
  const dl = await fetch(`${API}/api/files/${fid}/download`, { headers: { cookie: member.cookie, "x-workspace-id": "w1" } });
  ok(dl.status === 200 && (await dl.text()) === "hello gr8r", "download returns original bytes");
  task = (await member.get(`/api/tasks/${tid}`)).data;
  ok(task.attachments.some((a: any) => a.id === fid), "upload shows as task attachment");
  expectStatus(await member.del(`/api/files/${fid}`), 204, "delete file");

  // ---------------------------------------------------------------- misc REST
  ok((await owner.get("/api/search?q=nav")).data.tasks.length > 0, "global search");
  const dash = (await owner.get("/api/dashboard")).data;
  ok(typeof dash.me.open === "number" && dash.projects.length >= 7, "dashboard");
  ok((await owner.get("/api/activity?limit=5")).data.activity.length === 5, "activity feed");
  r = await owner.post("/api/notifications/read-all");
  ok((await owner.get("/api/notifications?unread=true")).data.unread === 0, "mark all read");
  r = await owner.post("/api/events", { title: "Smoke sync", date: "2030-02-02", time: "10:00", project: "p1" });
  expectStatus(r, 201, "create event");
  expectStatus(await owner.del(`/api/events/${r.data.id}`), 204, "delete event");
  r = await owner.post("/api/views", { name: "Mine", type: "board", project: "p1", filters: [] });
  expectStatus(r, 201, "create saved view");
  ok(!(await member.get("/api/views")).data.views.some((v: any) => v.id === r.data.id), "saved views are private");
  r = await admin.post("/api/teams", { name: "Data " + uniq, icon: "database", c: "#112233" });
  expectStatus(r, 201, "create team");
  expectStatus(await member.del(`/api/teams/${r.data.id}`), 403, "members cannot delete teams");
  expectStatus(await admin.del(`/api/teams/${r.data.id}`), 204, "admins delete teams");

  // ---------------------------------------------------------------- invitations
  const email = `new-${uniq}@example.com`;
  expectStatus(await member.post("/api/members", { email }), 403, "members cannot invite");
  r = await admin.post("/api/members", { email, role: "Member" });
  ok(r.status === 201 && r.data.inviteLink.includes("token=") && typeof r.data.emailed === "boolean", "admin invites by email (response says whether it was emailed)", r.data);
  const invitedId = r.data.id;
  const firstToken = r.data.inviteLink.split("token=")[1];
  expectStatus(await member.post(`/api/members/${invitedId}/invite-link`, {}), 403, "members can't create invite links");
  r = await admin.post(`/api/members/${invitedId}/invite-link`, {});
  ok(r.status === 200 && r.data.link.includes("#accept-invite?token=") && r.data.expiresInDays === 14 && r.data.emailed === false, "admins copy a fresh invite link", r.data);
  expectStatus(await new Client("old-link").post("/api/auth/accept-invite", { token: firstToken, password: "brand-new-pass-9" }), 400, "a new link cancels the previous one");
  r = await admin.post(`/api/members/${invitedId}/invite-link`, { send: true });
  ok(r.status === 200 && typeof r.data.emailed === "boolean", "resend invite returns a link and the email result", r.data);
  expectStatus(await admin.post(`/api/members/m3/invite-link`, {}), 400, "no invite link for someone who already joined");
  r = { status: 200, data: { inviteLink: r.data.link } };
  const token = new URL(r.data.inviteLink.replace("#", "")).searchParams.get("token") ?? r.data.inviteLink.split("token=")[1];
  const invited = new Client("invitee");
  r = await invited.post("/api/auth/accept-invite", { token, password: "brand-new-pass-9", name: "New Person" });
  ok(r.status === 200 && r.data.workspaces.includes("w1"), "invitee accepts and joins", r.data);
  invited.ws = "w1";
  ok((await invited.get("/api/state")).status === 200, "invitee can load the workspace");
  expectStatus(await invited.post("/api/auth/accept-invite", { token, password: "brand-new-pass-9" }), 400, "invite tokens are single-use");

  // ---------------------------------------------------------------- registration + new workspace
  const fresh = new Client("fresh");
  r = await fresh.post("/api/auth/register", { name: "Fresh User", email: `fresh-${uniq}@example.com`, password: "a-strong-pass-1" });
  expectStatus(r, 201, "register");
  expectStatus(await fresh.get("/api/state"), 409, "no workspace yet → 409 no_workspace");
  // invite links for an existing account: the link alone can't take over the account
  const acct = new Client("existing account");
  expectStatus(await acct.post("/api/auth/register", { name: "Existing Person", email: `acct-${uniq}@example.com`, password: "a-strong-pass-1" }), 201, "another account registers");
  r = await admin.post("/api/members", { email: `acct-${uniq}@example.com`, role: "Guest" });
  const freshToken = r.data.inviteLink.split("token=")[1];
  r = await new Client("link-holder").post("/api/auth/accept-invite", { token: freshToken, password: "attacker-pass-99" });
  ok(r.status === 409 && r.data?.error?.code === "sign_in_required", "existing account: link without signing in is refused (no password change)", r);
  expectStatus(await new Client("acct-again").post("/api/auth/login", { email: `acct-${uniq}@example.com`, password: "a-strong-pass-1" }), 200, "the account's password is unchanged");
  r = await acct.post("/api/auth/accept-invite", { token: freshToken });
  ok(r.status === 200 && r.data.workspaces.includes("w1"), "signed in as that account, the invite is accepted", r);
  r = await fresh.post("/api/workspaces", { name: "Fresh Co", url: `fresh-${uniq}` });
  expectStatus(r, 201, "create workspace");
  fresh.ws = r.data.id;
  const fs = (await fresh.get("/api/state")).data;
  ok(fs.role === "Owner" && fs.data.teams.length === 4 && fs.data.projects.length === 0, "new workspace has default teams", fs.data.teams);
  expectStatus(await fresh.get("/api/tasks/t1"), 404, "workspaces are isolated");
  fresh.ws = "w1";
  expectStatus(await fresh.get("/api/state"), 403, "cannot open a workspace you're not in");

  // ---------------------------------------------------------------- sessions
  r = await member.post("/api/auth/logout");
  expectStatus(await member.get("/api/state"), 401, "logout revokes the session");

  // cleanup
  await owner.del(`/api/projects/${pid}`);
  console.log(`\nAll ${passed} checks passed.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
