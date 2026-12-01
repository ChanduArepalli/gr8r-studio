/**
 * Demo data — a faithful port of the SPA's src/data/seed.js (same ids, people, projects, tasks,
 * comments, files, events), with dates relative to today.
 *
 *   tsx scripts/seed.ts            seed if the database is empty
 *   tsx scripts/seed.ts --force    wipe app data and re-seed
 *
 * Every demo account uses SEED_PASSWORD (default: gr8r-demo-2026!). Sign in as hello@gr8rstudio.com.
 */
import postgres from "postgres";
import bcrypt from "bcryptjs";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, onnotice: () => {} });
const PASSWORD = process.env.SEED_PASSWORD ?? "gr8r-demo-2026!";

const DAY = 86_400_000;
const today = new Date();
today.setHours(0, 0, 0, 0);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dOff = (n: number) => iso(new Date(today.getTime() + n * DAY));
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);
let aSeq = 0;
const aid = () => `a${(++aSeq).toString(36)}seed`;

const members = [
  { id: "m1", name: "Tanjim Islam", email: "hello@gr8rstudio.com", role: "owner", team: "product", title: "Head of Product", c: "#5A67D8", status: "active", last: 0, tz: "San Francisco" },
  { id: "m2", name: "Sarah Chen", email: "sarah@gr8rstudio.com", role: "admin", team: "design", title: "Design Lead", c: "#C54B78", status: "active", last: 4, tz: "New York" },
  { id: "m3", name: "John Carter", email: "john@gr8rstudio.com", role: "member", team: "eng", title: "Frontend Engineer", c: "#3B82C4", status: "active", last: 22, tz: "London" },
  { id: "m4", name: "Emma Wilson", email: "emma@gr8rstudio.com", role: "member", team: "design", title: "Product Designer", c: "#23918A", status: "active", last: 9, tz: "Berlin" },
  { id: "m5", name: "Priya Patel", email: "priya@gr8rstudio.com", role: "member", team: "mkt", title: "Content Strategist", c: "#C48A1E", status: "active", last: 95, tz: "Toronto" },
  { id: "m6", name: "Marcus Lee", email: "marcus@gr8rstudio.com", role: "member", team: "eng", title: "Backend Engineer", c: "#8662C9", status: "active", last: 240, tz: "Singapore" },
  { id: "m7", name: "Lena Fischer", email: "lena@gr8rstudio.com", role: "admin", team: "product", title: "QA Lead", c: "#3D8E5F", status: "active", last: 1500, tz: "Munich" },
  { id: "m8", name: "Diego Alvarez", email: "diego@freelance.io", role: "guest", team: "mkt", title: "Freelance Copywriter", c: "#C0612B", status: "invited", last: null, tz: "Madrid" },
] as const;

const teams = [
  { id: "design", name: "Design", icon: "palette", c: "#8662C9", desc: "Product design, brand, and research" },
  { id: "eng", name: "Engineering", icon: "code", c: "#3B82C4", desc: "Web, mobile, and platform engineering" },
  { id: "mkt", name: "Marketing", icon: "megaphone", c: "#C54B78", desc: "Campaigns, content, and growth" },
  { id: "product", name: "Product", icon: "target", c: "#C48A1E", desc: "Roadmap, planning, and QA" },
];

type P = { id: string; key: string; name: string; icon: string; color: string; status: string; team: string; lead: string; due: string; start: string; fav: boolean; members: string[]; desc: string; milestones: { name: string; date: string }[]; last: number; private?: boolean };
const projects: P[] = [
  { id: "p1", key: "WEB", name: "Website Redesign", icon: "globe", color: "indigo", status: "active", team: "design", lead: "m2", due: dOff(24), start: dOff(-30), fav: true, members: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"], desc: "Rebuild gr8rstudio.com with a clearer information architecture, a responsive component library, and a faster CMS-driven blog.", milestones: [{ name: "Wireframes signed off", date: dOff(2) }, { name: "Dev handoff", date: dOff(14) }, { name: "Public launch", date: dOff(24) }], last: 12 },
  { id: "p2", key: "MOB", name: "Mobile App", icon: "smartphone", color: "blue", status: "active", team: "eng", lead: "m3", due: dOff(52), start: dOff(-45), fav: true, members: ["m1", "m3", "m4", "m6", "m7"], desc: "Native iOS and Android client for field teams with offline sync, push notifications, and biometric sign-in.", milestones: [{ name: "Beta build", date: dOff(9) }, { name: "App Store submission", date: dOff(45) }], last: 48 },
  { id: "p3", key: "MKT", name: "Marketing Campaign", icon: "megaphone", color: "rose", status: "planning", team: "mkt", lead: "m5", due: dOff(40), start: dOff(-10), fav: false, members: ["m1", "m4", "m5", "m7", "m8"], desc: "Q4 awareness campaign across paid social, email, and a launch webinar targeting operations leads.", milestones: [{ name: "Creative lock", date: dOff(12) }, { name: "Campaign live", date: dOff(21) }], last: 130 },
  { id: "p4", key: "LCH", name: "Product Launch", icon: "rocket", color: "amber", status: "risk", team: "product", lead: "m1", due: dOff(12), start: dOff(-21), fav: false, members: ["m1", "m2", "m3", "m5", "m7"], desc: "Coordinate the Workflows 2.0 launch: pricing, docs, press, and sales enablement across teams.", milestones: [{ name: "Go / no-go", date: dOff(11) }, { name: "Launch day", date: dOff(12) }], last: 35 },
  { id: "p5", key: "DS", name: "Design System", icon: "component", color: "violet", status: "active", team: "design", lead: "m2", due: dOff(70), start: dOff(-60), fav: false, members: ["m2", "m3", "m4"], desc: "Shared tokens, components, and documentation used by web and mobile teams.", milestones: [{ name: "v2 tokens", date: dOff(3) }], last: 300 },
  { id: "p6", key: "CP", name: "Customer Portal", icon: "building-2", color: "teal", status: "hold", team: "eng", lead: "m6", due: dOff(90), start: dOff(-5), fav: false, members: ["m6", "m7"], private: true, desc: "Self-serve billing and support portal for enterprise customers. Restricted during contract review.", milestones: [], last: 2880 },
  { id: "p7", key: "MW", name: "Marketing Website", icon: "layout-grid", color: "green", status: "complete", team: "mkt", lead: "m5", due: dOff(-18), start: dOff(-80), fav: false, members: ["m1", "m3", "m5"], desc: "Launch site for the spring release. Shipped and handed to the web team for maintenance.", milestones: [], last: 26000 },
];

type T = {
  id: string; key: string; project: string; title: string; status: string; assignee: string; priority: string;
  due: string | null; start: string | null; labels: string[]; subtasks: { id: string; title: string; done: boolean }[];
  deps: string[]; desc: string; estimate: string | null; created: Date; updated: Date; order: number; fav: boolean;
  recur: string | null; completedAt?: Date;
};
type X = Partial<{ est: string; len: number; age: number; upd: number; fav: boolean; desc: string; recur: string; deps: string[]; subtasks: T["subtasks"] }>;
const tasks: T[] = [];
let n = 0;
const t = (p: string, title: string, status: string, a: string, prio: string, due: number | null, labels: string[] = [], x: X = {}) => {
  const proj = projects.find((q) => q.id === p)!;
  const count = tasks.filter((q) => q.project === p).length + 1;
  tasks.push({
    id: "t" + ++n, key: `${proj.key}-${100 + count * 3}`, project: p, title, status, assignee: a, priority: prio,
    due: due == null ? null : dOff(due), start: due == null ? null : dOff(due - (x.len ?? 4)), labels,
    subtasks: x.subtasks ?? [], deps: x.deps ?? [], desc: x.desc ?? "", estimate: x.est ?? null,
    created: minsAgo(60 * 24 * (x.age ?? 12)), updated: minsAgo(60 * (x.upd ?? 30)), order: n, fav: x.fav ?? false, recur: x.recur ?? null,
  });
};
// Website Redesign
t("p1", "Audit existing navigation", "done", "m2", "high", -12, ["research"], { est: "2d", len: 5, age: 28 });
t("p1", "Summarize stakeholder interviews", "done", "m1", "medium", -9, ["research"], { est: "1d", age: 26 });
t("p1", "Create homepage wireframes", "review", "m2", "high", 1, ["design"], {
  est: "3d", len: 7, fav: true,
  desc: "<p>Low-fidelity wireframes for the new homepage covering <b>desktop, tablet, and mobile</b> breakpoints.</p><ul><li>Hero with product value proposition</li><li>Customer logos and proof points</li><li>Feature overview linking to product pages</li></ul><p>Reference the navigation audit for IA decisions.</p>",
  subtasks: [{ id: "s1", title: "Desktop layout", done: true }, { id: "s2", title: "Tablet layout", done: true }, { id: "s3", title: "Mobile layout", done: true }, { id: "s4", title: "Annotate interactions", done: false }],
});
t("p1", "Finalize navigation", "progress", "m3", "high", 0, ["design", "frontend"], { est: "2d", len: 4, subtasks: [{ id: "s5", title: "Primary nav structure", done: true }, { id: "s6", title: "Mega-menu content", done: false }, { id: "s7", title: "Mobile drawer behavior", done: false }] });
t("p1", "Design responsive navigation", "progress", "m4", "medium", 3, ["design"], { est: "3d", len: 6, subtasks: [{ id: "s8", title: "Breakpoint rules", done: true }, { id: "s9", title: "Sticky header states", done: false }] });
t("p1", "Prepare design system tokens", "todo", "m1", "medium", 6, ["design"], { est: "2d", len: 4 });
t("p1", "Review responsive layouts", "todo", "m4", "medium", 8, ["qa", "design"], { est: "1d", len: 3 });
t("p1", "Prepare developer handoff", "todo", "m2", "high", 14, ["frontend"], { est: "2d", len: 4, deps: ["t3", "t5"] });
t("p1", "Design mobile onboarding", "progress", "m4", "urgent", -1, ["design"], { est: "3d", len: 6, subtasks: [{ id: "s10", title: "Welcome screens", done: true }, { id: "s11", title: "Permission prompts", done: false }, { id: "s12", title: "Empty states", done: false }] });
t("p1", "Write homepage copy", "backlog", "m5", "low", 18, ["content"], { est: "2d" });
t("p1", "Set up analytics events", "backlog", "m6", "medium", 20, ["backend", "growth"], { est: "1d" });
t("p1", "Accessibility audit of templates", "backlog", "m7", "high", 22, ["qa"], { est: "2d" });
t("p1", "Build hero component", "todo", "m3", "medium", 10, ["frontend"], { est: "2d", len: 3, deps: ["t3"] });
t("p1", "Image optimization pipeline", "review", "m6", "low", 2, ["backend"], { est: "1d", len: 5 });
t("p1", "Weekly design sync notes", "todo", "m1", "low", 2, ["content"], { recur: "Weekly", est: "30m", len: 0 });
t("p1", "Migrate blog to new CMS", "backlog", "m3", "medium", 28, ["backend"], { est: "5d", len: 8 });
t("p1", "Footer and legal pages", "done", "m5", "low", -5, ["frontend"], { est: "1d" });
t("p1", "Fix broken anchor links on pricing", "done", "m3", "medium", -3, ["bug"], { est: "2h", len: 1 });
// Mobile App
t("p2", "Onboarding flow prototype", "progress", "m4", "high", 4, ["design"], { est: "3d", len: 6 });
t("p2", "Push notification service", "progress", "m6", "high", 6, ["backend"], { est: "5d", len: 9 });
t("p2", "Offline mode sync", "todo", "m3", "urgent", 5, ["frontend", "backend"], { est: "8d", len: 10, deps: ["t20"] });
t("p2", "App Store screenshots", "backlog", "m5", "low", 40, ["content"], { est: "1d" });
t("p2", "Crash reporting setup", "done", "m6", "medium", -8, ["backend"], { est: "1d" });
t("p2", "Biometric sign-in", "review", "m3", "high", 2, ["frontend"], { est: "3d", len: 6 });
t("p2", "Settings screen redesign", "todo", "m4", "medium", 9, ["design"], { est: "2d" });
t("p2", "Triage beta tester feedback", "todo", "m1", "medium", 0, ["research"], { est: "4h", len: 1, recur: "Weekly" });
t("p2", "Crash on Android 12 when rotating", "todo", "m3", "urgent", 1, ["bug"], { est: "1d", len: 1 });
// Marketing Campaign
t("p3", "Campaign brief", "done", "m5", "medium", -6, ["content"], { est: "1d" });
t("p3", "Landing page copy", "progress", "m5", "medium", 4, ["content"], { est: "2d" });
t("p3", "Paid social creatives", "todo", "m4", "high", 7, ["design", "growth"], { est: "3d", len: 5 });
t("p3", "Email nurture sequence", "todo", "m8", "medium", 9, ["content"], { est: "2d" });
t("p3", "Influencer outreach list", "backlog", "m7", "low", null, ["growth"]);
t("p3", "Launch webinar deck", "todo", "m1", "medium", 15, ["content"], { est: "2d" });
t("p3", "Budget approval", "review", "m1", "urgent", -2, [], { est: "1h", len: 1 });
// Product Launch
t("p4", "Launch readiness checklist", "progress", "m1", "urgent", 3, ["qa"], { est: "1d", len: 10, subtasks: [{ id: "s20", title: "Docs published", done: true }, { id: "s21", title: "Pricing live", done: false }, { id: "s22", title: "Support trained", done: false }, { id: "s23", title: "Status page updated", done: true }] });
t("p4", "Pricing page update", "todo", "m2", "high", 6, ["design", "frontend"], { est: "2d" });
t("p4", "Press release draft", "review", "m5", "medium", 1, ["content"], { est: "1d" });
t("p4", "Sales enablement docs", "todo", "m7", "medium", 8, ["content"], { est: "2d" });
t("p4", "Release notes", "backlog", "m3", "low", 11, ["content"], { est: "4h" });
t("p4", "Go / no-go meeting", "todo", "m1", "high", 11, [], { est: "1h", len: 0 });
// Design System
t("p5", "Color tokens v2", "done", "m2", "high", -4, ["design"], { est: "3d" });
t("p5", "Button component audit", "progress", "m2", "medium", 5, ["design", "frontend"], { est: "2d" });
t("p5", "Form field states", "todo", "m4", "medium", 12, ["design"], { est: "3d" });
t("p5", "Icon library cleanup", "backlog", "m4", "low", null, ["design"]);
t("p5", "Documentation site", "todo", "m3", "medium", 20, ["frontend"], { est: "5d", len: 8 });
t("p5", "Dark mode palette", "review", "m2", "high", 2, ["design"], { est: "2d" });
// Marketing Website (complete)
t("p7", "Launch site QA", "done", "m3", "high", -20, ["qa"]);
t("p7", "Spring release hero video", "done", "m5", "medium", -24, ["content"]);
// Customer portal (restricted)
t("p6", "Billing API contract", "todo", "m6", "high", 30, ["backend"]);
tasks.filter((x) => x.status === "done").forEach((x, i) => (x.completedAt = minsAgo(60 * (6 + i * 17))));
tasks.find((x) => x.id === "t3")!.updated = minsAgo(38);

const comments = [
  { id: "c1", task: "t3", by: "m4", at: minsAgo(260), text: "Tablet layout feels crowded around the logo strip. Could we drop to four logos under 1024px?", re: { "👍": ["m2", "m3"] } },
  { id: "c2", task: "t3", by: "m2", at: minsAgo(210), text: "Good call. Updated in v3 — @Tanjim Islam can you review before Thursday?", re: {} },
  { id: "c3", task: "t3", by: "m3", at: minsAgo(95), text: "Hero spacing maps cleanly to our 8pt scale. No blockers from engineering.", re: { "🎉": ["m2"] } },
  { id: "c4", task: "t4", by: "m3", at: minsAgo(400), text: "Mega-menu content still pending from marketing. I'll stub it for now.", re: {} },
  { id: "c5", task: "t4", by: "m5", at: minsAgo(120), text: "@John Carter content is in the shared doc now — six columns max.", re: { "👍": ["m3"] } },
  { id: "c6", task: "t9", by: "m1", at: minsAgo(55), text: "This slipped past yesterday — @Emma Wilson anything blocking the permission prompts?", re: {} },
  { id: "c7", task: "t24", by: "m7", at: minsAgo(700), text: "Face ID fallback to passcode works on iOS 17; testing Android next.", re: {} },
  { id: "c8", task: "t34", by: "m2", at: minsAgo(1500), text: "Finance needs the channel split before approving.", re: {} },
  { id: "c9", task: "t35", by: "m7", at: minsAgo(200), text: "Support training moved to Monday. @Tanjim Islam please confirm the status page copy.", re: {} },
];

const A = (by: string, verb: string, task: string | null, project: string, m: number, extra = "") => ({ id: aid(), by, verb, task, project, at: minsAgo(m), extra });
const activity = [
  A("m2", "moved", "t3", "p1", 38, "to Review"), A("m3", "completed", "t18", "p1", 90), A("m4", "commented on", "t19", "p2", 140),
  A("m1", "changed priority of", "t9", "p1", 180, "to Urgent"), A("m6", "added a file to", "t14", "p1", 260), A("m5", "created", "t30", "p3", 330),
  A("m2", "assigned", "t8", "p1", 420, "to Sarah Chen"), A("m7", "completed", "t23", "p2", 1300), A("m3", "moved", "t24", "p2", 1500, "to Review"),
  A("m1", "created project", null, "p4", 30000), A("m2", "created project", null, "p1", 43000), A("m4", "completed", "t41", "p5", 5600),
  A("m5", "completed", "t17", "p1", 7200),
];

const notifs = [
  { id: "n1", type: "mention", by: "m2", task: "t3", text: "mentioned you in", snippet: "Updated in v3 — @Tanjim Islam can you review before Thursday?", at: minsAgo(210), read: false },
  { id: "n2", type: "assign", by: "m3", task: "t28", text: "assigned you", snippet: "Due today · Medium priority", at: minsAgo(300), read: false },
  { id: "n3", type: "comment", by: "m4", task: "t9", text: "commented on", snippet: "Permission prompts need legal review — drafting now.", at: minsAgo(40), read: false },
  { id: "n4", type: "mention", by: "m7", task: "t35", text: "mentioned you in", snippet: "Support training moved to Monday. @Tanjim Islam please confirm the status page copy.", at: minsAgo(200), read: false },
  { id: "n5", type: "update", by: "m2", task: "t3", text: "moved to Review", snippet: "To Do → Review", at: minsAgo(38), read: true },
  { id: "n6", type: "update", by: null, project: "p4", text: "Product Launch is at risk", snippet: "3 tasks due this week are not started", at: minsAgo(600), read: false },
  { id: "n7", type: "comment", by: "m2", task: "t34", text: "commented on", snippet: "Finance needs the channel split before approving.", at: minsAgo(1500), read: true },
  { id: "n8", type: "assign", by: "m2", task: "t6", text: "assigned you", snippet: "Due in 6 days", at: minsAgo(2900), read: true },
  { id: "n9", type: "update", by: "m3", task: "t18", text: "completed", snippet: "Fix broken anchor links on pricing", at: minsAgo(90), read: true },
  { id: "n10", type: "update", by: null, task: "t28", text: "is due today", snippet: "Triage beta tester feedback", at: minsAgo(20), read: false },
] as { id: string; type: string; by: string | null; task?: string; project?: string; text: string; snippet: string; at: Date; read: boolean }[];

const files = [
  { id: "f1", project: "p1", name: "homepage-wireframes-v3.fig", type: "fig", size: "4.2 MB", by: "m2", at: minsAgo(300), task: "t3" },
  { id: "f2", project: "p1", name: "nav-audit-findings.pdf", type: "pdf", size: "860 KB", by: "m2", at: minsAgo(8000), task: "t3" },
  { id: "f3", project: "p1", name: "brand-photography-set.zip", type: "zip", size: "128 MB", by: "m4", at: minsAgo(3000) },
  { id: "f4", project: "p1", name: "hero-exploration.png", type: "img", size: "2.1 MB", by: "m4", at: minsAgo(1400) },
  { id: "f5", project: "p1", name: "content-inventory.xlsx", type: "sheet", size: "310 KB", by: "m5", at: minsAgo(9000) },
  { id: "f6", project: "p1", name: "sitemap-v2.pdf", type: "pdf", size: "540 KB", by: "m1", at: minsAgo(12000) },
  { id: "f7", project: "p1", name: "interview-notes.docx", type: "doc", size: "96 KB", by: "m1", at: minsAgo(20000) },
  { id: "f8", project: "p1", name: "analytics-events.json", type: "code", size: "12 KB", by: "m6", at: minsAgo(700) },
  { id: "f9", project: "p2", name: "onboarding-flow.fig", type: "fig", size: "6.8 MB", by: "m4", at: minsAgo(500) },
  { id: "f10", project: "p2", name: "beta-feedback.xlsx", type: "sheet", size: "220 KB", by: "m1", at: minsAgo(900) },
  { id: "f11", project: "p3", name: "campaign-brief.pdf", type: "pdf", size: "1.1 MB", by: "m5", at: minsAgo(4000) },
  { id: "f12", project: "p4", name: "launch-plan.docx", type: "doc", size: "180 KB", by: "m1", at: minsAgo(6000) },
] as { id: string; project: string; name: string; type: string; size: string; by: string; at: Date; task?: string }[];

const events = [
  { id: "e1", title: "Design review", date: dOff(1), time: "10:00", project: "p1" },
  { id: "e2", title: "Sprint planning", date: dOff(5), time: "09:30", project: "p2" },
  { id: "e3", title: "Launch sync", date: dOff(0), time: "15:00", project: "p4" },
  { id: "e4", title: "Stakeholder demo", date: dOff(9), time: "14:00", project: "p1" },
  { id: "e5", title: "Campaign kickoff", date: dOff(-3), time: "11:00", project: "p3" },
  { id: "e6", title: "Retro", date: dOff(12), time: "16:00", project: "p2" },
];

const notifPrefs = { email_mention: true, email_assign: true, email_digest: true, email_comment: false, push_mention: true, push_assign: true, push_comment: true, push_due: true, mention_all: true, assign_self: true };

async function main() {
  const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`;
  if (count > 0 && !process.argv.includes("--force")) {
    console.log("✓ database already has data — skipping seed (use --force to wipe and re-seed)");
    return;
  }
  const hash = await bcrypt.hash(PASSWORD, 12);

  await sql.begin(async (q) => {
    if (process.argv.includes("--force")) {
      await q`TRUNCATE workspaces, users, sessions, auth_tokens, favorites CASCADE`;
    }
    for (const m of members)
      await q`INSERT INTO users (id, email, name, password_hash, title, color, tz, last_seen_at, email_verified_at, notif_prefs, recent_searches)
              VALUES (${m.id}, ${m.email}, ${m.name}, ${m.status === "active" ? hash : null}, ${m.title}, ${m.c}, ${m.tz},
                      ${m.last == null ? null : minsAgo(m.last)}, ${m.status === "active" ? new Date() : null},
                      ${q.json(notifPrefs)}, ${m.id === "m1" ? ["homepage", "Sarah", "wireframes"] : []})`;

    await q`UPDATE users SET is_super_admin = true WHERE id = 'm1'`;
    await q`INSERT INTO workspaces (id, name, url, color, brand, plan, created_by) VALUES
            ('w1', 'Gr8r Studio', 'gr8rstudio', '#1D1C1A', true, 'Team', 'm1'),
            ('w2', 'Personal', 'personal-tanjim', '#3D8E5F', false, 'Free', 'm1'),
            ('w3', 'Acme Labs', 'acme-labs', '#3B82C4', false, 'Business', 'm1')`;
    for (const tm of teams)
      await q`INSERT INTO teams (id, workspace_id, name, icon, color, description) VALUES (${tm.id}, 'w1', ${tm.name}, ${tm.icon}, ${tm.c}, ${tm.desc})`;
    for (const m of members)
      await q`INSERT INTO workspace_members (workspace_id, user_id, role, status, team_id, invited_by)
              VALUES ('w1', ${m.id}, ${m.role}, ${m.status}, ${m.team}, ${m.id === "m1" ? null : "m1"})`;
    await q`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('w2', 'm1', 'owner'), ('w3', 'm1', 'owner'), ('w3', 'm3', 'member')`;

    for (const [i, p] of projects.entries()) {
      await q`INSERT INTO projects (id, workspace_id, key, name, icon, color, status, team_id, lead_id, start_date, due_date, is_private,
                description, milestones, position, task_seq, created_by, created_at, updated_at)
              VALUES (${p.id}, 'w1', ${p.key}, ${p.name}, ${p.icon}, ${p.color}, ${p.status}, ${p.team}, ${p.lead}, ${p.start}, ${p.due},
                ${!!p.private}, ${p.desc}, ${q.json(p.milestones)}, ${i + 1}, 100, ${p.lead}, ${minsAgo(p.last + 60 * 24 * 30)}, ${minsAgo(p.last)})`;
      await q`INSERT INTO project_members (project_id, user_id) SELECT ${p.id}, unnest(${p.members}::text[])`;
      if (p.fav) await q`INSERT INTO favorites (user_id, entity_type, entity_id) VALUES ('m1', 'project', ${p.id})`;
    }

    for (const x of tasks) {
      await q`INSERT INTO tasks (id, workspace_id, project_id, key, title, description, status, priority, assignee_id, created_by,
                start_date, due_date, estimate, recur, labels, deps, position, completed_at, created_at)
              VALUES (${x.id}, 'w1', ${x.project}, ${x.key}, ${x.title}, ${x.desc}, ${x.status}, ${x.priority}, ${x.assignee}, 'm1',
                ${x.start}, ${x.due}, ${x.estimate}, ${x.recur}, ${x.labels}, ${x.deps}, ${x.order}, ${x.completedAt ?? null}, ${x.created})`;
      if (x.fav) await q`INSERT INTO favorites (user_id, entity_type, entity_id) VALUES ('m1', 'task', ${x.id})`;
    }
    // sub-tasks are tasks under their parent (keys are assigned by the database)
    for (const x of tasks)
      for (const [i, s] of x.subtasks.entries())
        await q`INSERT INTO tasks (id, workspace_id, project_id, parent_id, title, status, created_by, position, created_at)
                VALUES (${s.id}, 'w1', ${x.project}, ${x.id}, ${s.title}, ${s.done ? "done" : "todo"}, 'm1', ${i}, ${x.created})`;
    // updated_at is maintained by a trigger; set the seed's "last touched" times afterwards
    await q`ALTER TABLE tasks DISABLE TRIGGER tasks_touch`;
    for (const x of tasks) await q`UPDATE tasks SET updated_at = ${x.updated} WHERE id = ${x.id}`;
    await q`ALTER TABLE tasks ENABLE TRIGGER tasks_touch`;

    for (const c of comments)
      await q`INSERT INTO comments (id, task_id, author_id, body, reactions, created_at) VALUES (${c.id}, ${c.task}, ${c.by}, ${c.text}, ${q.json(c.re)}, ${c.at})`;
    for (const a of activity)
      await q`INSERT INTO activity (id, workspace_id, actor_id, verb, task_id, project_id, extra, created_at)
              VALUES (${a.id}, 'w1', ${a.by}, ${a.verb}, ${a.task}, ${a.project}, ${a.extra}, ${a.at})`;
    for (const x of notifs)
      await q`INSERT INTO notifications (id, workspace_id, user_id, actor_id, type, task_id, project_id, text, snippet, read_at, created_at, email_state)
              VALUES (${x.id}, 'w1', 'm1', ${x.by}, ${x.type}, ${x.task ?? null}, ${x.project ?? null}, ${x.text}, ${x.snippet},
                      ${x.read ? x.at : null}, ${x.at}, 'skipped')`; // demo data: never emailed
    for (const f of files)
      await q`INSERT INTO files (id, workspace_id, project_id, task_id, uploaded_by, name, kind, size_label, created_at)
              VALUES (${f.id}, 'w1', ${f.project}, ${f.task ?? null}, ${f.by}, ${f.name}, ${f.type}, ${f.size}, ${f.at})`;
    for (const e of events)
      await q`INSERT INTO events (id, workspace_id, project_id, title, date, time, created_by) VALUES (${e.id}, 'w1', ${e.project}, ${e.title}, ${e.date}, ${e.time}, 'm1')`;
    await q`INSERT INTO saved_views (id, workspace_id, user_id, project_id, name, type, filters)
            VALUES ('v1', 'w1', 'm1', 'p1', 'High priority', 'list', ${q.json([{ f: "priority", op: "is", v: ["urgent", "high"] }])})`;
    const inv: [string, number, number][] = [["INV-2026-009", -23, 9600], ["INV-2026-008", -53, 9600], ["INV-2026-007", -84, 8000], ["INV-2026-006", -114, 8000]];
    for (const [id, off, cents] of inv)
      await q`INSERT INTO invoices (id, workspace_id, issued_on, amount_cents) VALUES (${id}, 'w1', ${dOff(off)}, ${cents})`;
  });
  console.log(`✓ seeded ${members.length} people, ${projects.length} projects, ${tasks.length} tasks`);
  console.log(`  sign in as hello@gr8rstudio.com / ${PASSWORD}`);
}

main()
  .catch((e) => {
    console.error("✗ seed failed:", e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
