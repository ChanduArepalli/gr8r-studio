/**
 * Super-admin platform settings, end to end: branding + assets, multi-provider email (routing, failover,
 * templates, notification + security emails, log), storage switching, Slack / Teams / Discord / webhook connections, sign-up policy, super-admin management, encryption at rest.
 *   API_URL=http://localhost:3000 tsx scripts/platform-test.ts     (API seeded; m1 is super admin)
 * Starts: SMTP sinks :2525 (auth) and :2526, S3-compatible server :4570, webhook receiver :4460.
 */
import http from "node:http";
import { createHmac } from "node:crypto";
import { execSync, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { SMTPServer } from "smtp-server";
import postgres from "postgres";
import { render } from "../src/lib/email-templates";

// the worker must share the API's environment (same ENCRYPTION_KEY to read integration secrets)
const apiEnv = Object.fromEntries(readFileSync(".env", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const runWorker = () => promisify(execFile)("npx", ["tsx", "scripts/worker.ts", "--once"], { env: { ...process.env, ...apiEnv } });
const API = (process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PW = process.env.SEED_PASSWORD ?? "gr8r-demo-2026!";
const uniq = Date.now().toString(36);
let passed = 0;
const ok = (c: unknown, m: string, d?: unknown) => {
  if (!c) {
    console.error(`✗ ${m}`, d !== undefined ? JSON.stringify(d).slice(0, 1200) : "");
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${m}`);
};

class C {
  cookie = "";
  async req(method: string, path: string, body?: unknown, form?: FormData) {
    const headers: Record<string, string> = { "x-workspace-id": "w1" };
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(API + path, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const sc = res.headers.getSetCookie().find((c) => c.startsWith("gr8r_session="));
    if (sc) this.cookie = sc.split(";")[0];
    const t = await res.text();
    let data: any = t;
    try { data = JSON.parse(t); } catch { /* raw */ }
    return { status: res.status, data, headers: res.headers };
  }
}
async function login(email: string) {
  const c = new C();
  const r = await c.req("POST", "/api/auth/login", { email, password: PW });
  if (r.status !== 200) throw new Error(`login ${email}: ${JSON.stringify(r.data)}`);
  return c;
}

async function main() {
  const pg = postgres(process.env.DATABASE_URL ?? "postgres://gr8r:gr8r@localhost:5432/gr8r", { max: 1 });

  /* ---------- local test services */
  const mails: { from: string; to: string[]; raw: string }[] = [];
  const smtp = new SMTPServer({
    authOptional: false, disabledCommands: ["STARTTLS"], logger: false,
    onAuth(auth, _s, cb) { auth.username === "mailer" && auth.password === `smtp-pass-${uniq}` ? cb(null, { user: "mailer" }) : cb(new Error("bad auth")); },
    onData(stream, s, cb) { let raw = ""; stream.on("data", (d) => (raw += d)); stream.on("end", () => { mails.push({ from: s.envelope.mailFrom ? (s.envelope.mailFrom as { address: string }).address : "", to: s.envelope.rcptTo.map((r) => r.address), raw }); cb(); }); },
  });
  await new Promise<void>((r) => smtp.listen(2525, "127.0.0.1", r));
  const mails2: typeof mails = [];
  const smtp2 = new SMTPServer({
    authOptional: true, disabledCommands: ["STARTTLS"], logger: false,
    onData(stream, s, cb) { let raw = ""; stream.on("data", (d) => (raw += d)); stream.on("end", () => { mails2.push({ from: s.envelope.mailFrom ? (s.envelope.mailFrom as { address: string }).address : "", to: s.envelope.rcptTo.map((r) => r.address), raw }); cb(); }); },
  });
  await new Promise<void>((r) => smtp2.listen(2526, "127.0.0.1", r));
  const hooks: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  // fake Telegram Bot API under /tg/bot<token>/<method>
  const TG_TOKEN = "123456789:AAHtestTokenForAvengersPortal_abcdefgh";
  const tgUpdates: any[] = [];
  const tgSent: any[] = [];
  const tg = { webhook: "https://old.example.com/hook", blocked: new Set<number>() };
  const tgApi = (path: string, body: any) => {
    const m = path.match(/^\/tg\/bot([^/]+)\/(\w+)$/);
    if (!m || m[1] !== TG_TOKEN) return [401, { ok: false, error_code: 401, description: "Unauthorized" }];
    switch (m[2]) {
      case "getMe": return [200, { ok: true, result: { id: 123456789, is_bot: true, first_name: "Avengers", username: "avengers_bot", can_join_groups: true } }];
      case "getWebhookInfo": return [200, { ok: true, result: { url: tg.webhook } }];
      case "deleteWebhook": tg.webhook = ""; return [200, { ok: true, result: true }];
      case "getUpdates": return [200, { ok: true, result: tgUpdates.filter((u) => u.update_id >= (body.offset ?? 0)) }];
      case "sendMessage":
        if (tg.blocked.has(Number(body.chat_id))) return [403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }];
        tgSent.push(body);
        return [200, { ok: true, result: { message_id: tgSent.length } }];
      default: return [404, { ok: false, description: "Not Found" }];
    }
  };
  const recv = http.createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      if (req.url!.startsWith("/tg/")) {
        const [code, out] = tgApi(req.url!, b ? JSON.parse(b) : {});
        res.writeHead(code as number, { "content-type": "application/json" });
        return res.end(JSON.stringify(out));
      }
      hooks.push({ path: req.url!, headers: req.headers, body: b });
      res.end("ok");
    });
  });
  await new Promise<void>((r) => recv.listen(4460, r));
  const { default: S3rver } = await import("s3rver");
  const s3 = new S3rver({ port: 4570, address: "127.0.0.1", silent: true, directory: `/tmp/s3p-${uniq}`, configureBuckets: [{ name: "brand-media", configs: [] }] });
  await s3.run();
  const waitFor = async (fn: () => boolean, ms = 5000) => { const t = Date.now() + ms; while (Date.now() < t) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

  const su = await login("hello@gr8rstudio.com");
  const member = await login("john@gr8rstudio.com");
  const john0 = member;

  /* ---------- access */
  ok((await member.req("GET", "/api/platform/settings/branding")).status === 403, "non-super-admins can't read platform settings");
  ok((await new C().req("GET", "/api/platform/overview")).status === 401, "platform API requires sign-in");
  const me = (await su.req("GET", "/api/auth/me")).data;
  ok(me.user.isSuperAdmin === true, "/api/auth/me reports super admin");

  /* ---------- branding */
  let r = await new C().req("GET", "/api/branding");
  ok(r.data.productName === "Avengers Portal" && r.data.companyName === "Avengers" && r.data.copyright.includes(String(new Date().getFullYear())), "defaults: Avengers Portal, © current year", r.data);
  r = await su.req("PATCH", "/api/platform/settings/branding", { values: { companyName: "Avengers Inc", productName: "Avengers Portal", primaryColor: "#B91C1C", supportEmail: "help@avengers.test", copyright: "© {year} Avengers Inc." } });
  ok(r.status === 200 && r.data.primaryColor === "#B91C1C", "super admin updates branding");
  ok((await new C().req("GET", "/api/branding")).data.copyright === `© ${new Date().getFullYear()} Avengers Inc.`, "public branding reflects the change immediately");
  ok((await su.req("PATCH", "/api/platform/settings/branding", { values: { primaryColor: "red" } })).status === 422, "invalid colour rejected");
  const svg = await (await fetch(API + "/api/branding/asset/icon")).text();
  ok(svg.includes("#B91C1C") && svg.includes(">A<"), "generated icon uses brand colour + initial");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  let fd = new FormData();
  fd.append("file", new Blob([png], { type: "image/png" }), "logo.png");
  r = await su.req("POST", "/api/platform/assets/logo", undefined, fd);
  ok(r.status === 201, "logo uploaded", r.data);
  const lres = await fetch(API + "/api/branding/asset/logo");
  ok(lres.headers.get("content-type") === "image/png" && Buffer.from(await lres.arrayBuffer()).equals(png), "uploaded logo served byte-for-byte");
  ok((await new C().req("GET", "/api/branding")).data.customLogo === true, "branding reports custom logo");
  fd = new FormData();
  fd.append("file", new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: "image/svg+xml" }), "x.svg");
  ok((await su.req("POST", "/api/platform/assets/icon", undefined, fd)).status === 400, "SVG with script rejected");
  fd = new FormData();
  fd.append("file", new Blob([png], { type: "image/png" }), "l.png");
  ok((await member.req("POST", "/api/platform/assets/logo", undefined, fd)).status === 403, "members can't change the logo");

  /* ---------- email: multiple providers, routing + failover, templates, log */
  r = await su.req("POST", "/api/platform/email/providers", {
    name: "Primary SMTP", type: "smtp", config: { host: "127.0.0.1", port: 2525, security: "none", user: "mailer", fromEmail: "no-reply@avengers.test" },
    secrets: { password: `smtp-pass-${uniq}` },
  });
  ok(r.status === 201 && r.data.isDefault && r.data.hasPassword && !JSON.stringify(r.data).includes(`smtp-pass-${uniq}`), "first provider added as default; password write-only", r.data);
  const pA = r.data.id;
  ok((await su.req("POST", "/api/platform/email/providers", { name: "Bad", type: "smtp", config: { port: 25 } })).status === 400, "SMTP provider without host/From rejected");
  ok((await member.req("GET", "/api/platform/email/providers")).status === 403, "members can't see email providers");
  r = await su.req("POST", `/api/platform/email/providers/${pA}/test`, { to: "ops@avengers.test" });
  ok(r.status === 200 && r.data.delivered && r.data.provider === "Primary SMTP", "provider test delivered over authenticated SMTP", r.data);
  ok(await waitFor(() => mails.some((m) => m.to.includes("ops@avengers.test"))), "SMTP sink received it");
  const qp = (raw: string) => raw.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  const test = mails.find((m) => m.to.includes("ops@avengers.test"))!;
  test.raw = qp(test.raw);
  ok(/Subject: Test email from Avengers Portal/.test(test.raw) && test.raw.includes("Avengers Inc") && test.raw.includes("Primary SMTP"), "test template: product name, provider, copyright", test.raw.slice(0, 400));
  ok(test.raw.includes("/api/branding/asset/logo") && test.raw.includes("#B91C1C") && test.from === "no-reply@avengers.test", "branded layout (logo, colour); provider's From");

  r = await su.req("POST", "/api/platform/email/providers", { name: "Alerts relay", type: "smtp", config: { host: "127.0.0.1", port: 2526, security: "none", fromEmail: "alerts@avengers.test", fromName: "Avengers Security" } });
  ok(r.status === 201 && !r.data.isDefault, "second provider added");
  const pB = r.data.id;
  r = await su.req("PUT", "/api/platform/email/routes", [
    { module: "security", providerId: pB, fallbackId: null },
    { module: "invitations", providerId: pA, fallbackId: pB },
    { module: "notifications", providerId: null, fallbackId: pB },
  ]);
  ok(r.status === 200 && r.data.find((x: any) => x.module === "security").providerId === pB, "per-module routing saved", r.data);
  ok((await su.req("PUT", "/api/platform/email/routes", [{ module: "auth", providerId: "nope", fallbackId: null }])).status === 400, "routing to an unknown provider rejected");

  const admin = await login("sarah@gr8rstudio.com");
  await admin.req("POST", "/api/members", { email: `invitee-${uniq}@avengers.test` });
  ok(await waitFor(() => mails.some((m) => m.to.includes(`invitee-${uniq}@avengers.test`))), "invitation sent through the Invitations route (primary)");
  const inv = qp(mails.find((m) => m.to.includes(`invitee-${uniq}@avengers.test`))!.raw);
  ok(inv.includes("accept-invite") && inv.includes("Sarah Chen invited you to"), "invitation template: inviter, workspace, accept link");

  // security alert → second SMTP server
  const fresh = new C();
  await fresh.req("POST", "/api/auth/register", { name: "Sec User", email: `sec-${uniq}@avengers.test`, password: "a-strong-pass-1" });
  r = await fresh.req("POST", "/api/auth/password", { current: "a-strong-pass-1", next: "another-pass-22" });
  ok(r.status === 200, "password changed", r.data);
  ok(await waitFor(() => mails2.some((m) => m.to.includes(`sec-${uniq}@avengers.test`))), "security alert delivered via the Security route's provider (second SMTP server)");
  ok(qp(mails2.find((m) => m.to.includes(`sec-${uniq}@avengers.test`))!.raw).includes("Your password was changed"), "security alert content");
  ok(mails.some((m) => m.to.includes(`sec-${uniq}@avengers.test`)), "verification email used the default provider (Account route)");

  // failover: break the primary → invitations fall back to the second provider
  await su.req("PATCH", `/api/platform/email/providers/${pA}`, { secrets: { password: "wrong" } });
  r = await su.req("POST", `/api/platform/email/providers/${pA}/test`, {});
  ok(r.status === 502 && r.data.delivered === false && r.data.error, "bad credentials reported by the provider test", r.data);
  ok((await su.req("GET", "/api/platform/email/providers")).data.find((p: any) => p.id === pA).lastTestOk === false, "last test result stored on the provider");
  await admin.req("POST", "/api/members", { email: `fallback-${uniq}@avengers.test` });
  ok(await waitFor(() => mails2.some((m) => m.to.includes(`fallback-${uniq}@avengers.test`))), "primary failed → invitation delivered by the fallback provider");
  r = await su.req("GET", `/api/platform/email/log?q=fallback-${uniq}`);
  ok(r.data.items[0]?.status === "sent" && r.data.items[0].failover === true && r.data.items[0].provider === "Alerts relay", "delivery log records the failover", r.data);
  await su.req("PATCH", `/api/platform/email/providers/${pA}`, { secrets: { password: `smtp-pass-${uniq}` } });

  // templates
  r = await su.req("GET", "/api/platform/email/templates");
  ok(r.data.templates.length >= 10 && r.data.templates.every((t: any) => !t.customized), "template catalogue lists built-in templates", r.data.templates.length);
  r = await su.req("GET", "/api/platform/email/templates/auth.password_reset");
  ok(r.data.variables.some((v: any) => v.name === "link") && r.data.subject === r.data.defaults.subject, "template detail with variables and defaults");
  r = await su.req("POST", "/api/platform/email/templates/auth.password_reset/preview", { subject: "Reset access to {{productName}}", html: "<p>Hi {{name}} <b>{{link}}</b></p>" });
  ok(r.data.subject === "Reset access to Avengers Portal" && r.data.html.includes("Hi Natasha") && r.data.html.includes("{{") === false && r.data.html.includes("<img"), "preview renders unsaved edits with sample data inside the layout", r.data.subject);
  ok(render("<b>{{x}}</b>{{{x}}}", { x: "<i>&" }, "html") === "<b>&lt;i&gt;&amp;</b><i>&" && render("{{x}}", { x: "<i>" }, "text") === "<i>", "template values are HTML-escaped (raw only with triple braces)");
  r = await su.req("PUT", "/api/platform/email/templates/auth.password_reset", { subject: "{{productName}}: reset link for {{name}}", html: "<p>Custom reset for {{name}}: <a href=\"{{link}}\">reset</a> {{#if missing}}never{{else}}fallback-branch{{/if}}</p>", text: "Reset: {{link}}", enabled: true });
  ok(r.status === 200 && r.data.unknownVariables.includes("missing"), "template override saved; unknown variables flagged", r.data);
  await new C().req("POST", "/api/auth/forgot", { email: "john@gr8rstudio.com" });
  ok(await waitFor(() => mails.some((m) => m.to.includes("john@gr8rstudio.com") && /reset link for John Carter/.test(qp(m.raw)))), "password-reset email uses the customised subject");
  const rs = qp(mails.find((m) => m.to.includes("john@gr8rstudio.com") && /reset link for/.test(qp(m.raw)))!.raw);
  ok(rs.includes("Custom reset for John Carter") && rs.includes("fallback-branch") && !rs.includes("never") && rs.includes("#reset?token="), "custom body rendered with conditionals and the real link");
  await su.req("PUT", "/api/platform/email/templates/auth.password_reset", { subject: "x", html: "x", text: "x", enabled: false });
  const before = mails.length;
  await new C().req("POST", "/api/auth/forgot", { email: "john@gr8rstudio.com" });
  await new Promise((res) => setTimeout(res, 600));
  ok(mails.length === before, "disabled template is not sent");
  ok((await su.req("GET", "/api/platform/email/log?status=skipped")).data.items.some((x: any) => x.template === "auth.password_reset"), "skipped send recorded in the log");
  ok((await su.req("DELETE", "/api/platform/email/templates/auth.password_reset")).status === 200, "template reset to default");
  ok((await su.req("GET", "/api/platform/email/templates/auth.password_reset")).data.customized === false, "reset restores the built-in version");
  ok((await su.req("PUT", "/api/platform/email/templates/layout.base", { subject: "{{subject}}", html: "<div>no content</div>", text: "x", enabled: true })).status === 400, "layout must keep {{{content}}}");
  r = await su.req("PUT", "/api/platform/email/templates/layout.base", { subject: "{{subject}}", html: "<div class=\"corp-frame\">{{{content}}}<footer>{{copyright}}</footer></div>", text: "{{{content}}}\n-- {{companyName}}", enabled: true });
  ok(r.status === 200, "custom layout saved");
  r = await su.req("POST", "/api/platform/email/templates/system.test/test", { to: "layout@avengers.test" });
  ok(r.status === 200 && (await waitFor(() => mails.some((m) => m.to.includes("layout@avengers.test") && qp(m.raw).includes("corp-frame")))), "every email uses the edited layout");
  await su.req("DELETE", "/api/platform/email/templates/layout.base");

  // notification emails (worker outbox, respects preferences)
  const sarahPrefs = (await admin.req("GET", "/api/state")).data.notifPrefs;
  const [{ id: tid }] = await pg`SELECT id FROM tasks WHERE project_id = 'p1' AND assignee_id IS DISTINCT FROM 'm2' ORDER BY id LIMIT 1`;
  const t3 = (await member.req("GET", `/api/tasks/${tid}`)).data;
  r = await member.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "tasks", id: tid, v: { ...t3, assignee: "m2" } }] });
  ok(r.status === 200 && r.data.results?.every?.((x: any) => x.ok) !== false, "task reassigned to Sarah", r.data);
  await member.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "comments", id: `c${uniq}`, v: { task: tid, by: "m3", text: `@Sarah Chen please review ${uniq}`, at: Date.now(), re: {} } }] });
  await runWorker();
  const toSarah = () => mails.filter((m) => m.to.includes("sarah@gr8rstudio.com")).map((m) => qp(m.raw));
  ok(await waitFor(() => toSarah().some((x) => /John Carter assigned you/.test(x))), "assignment email sent (email_assign default on)", sarahPrefs);
  ok(toSarah().some((x) => /John Carter mentioned you/.test(x) && x.includes(uniq)), "mention email sent with the comment");
  const nState = await pg`SELECT count(*)::int AS n FROM notifications WHERE user_id = 'm2' AND type IN ('assign', 'mention', 'comment') AND email_state IS NULL`;
  ok(nState[0].n === 0, "outbox drained (every notification has an email state)");
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "set", c: "notifPrefs", v: { ...(sarahPrefs ?? {}), email_mention: false } }] });
  const nm = toSarah().length;
  await member.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "comments", id: `c2${uniq}`, v: { task: tid, by: "m3", text: `@Sarah Chen again ${uniq}`, at: Date.now(), re: {} } }] });
  await runWorker();
  await new Promise((res) => setTimeout(res, 400));
  ok(toSarah().length === nm, "no mention email once the user turns email_mention off");
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "set", c: "notifPrefs", v: sarahPrefs ?? {} }] });
  r = await su.req("GET", "/api/platform/overview");
  ok(r.data.email.providers === 2 && r.data.email.primary === "Primary SMTP" && r.data.email.last24h.failover >= 1, "overview summarises providers and 24-hour delivery", r.data.email);
  ok((await su.req("DELETE", `/api/platform/email/providers/${pB}`)).status === 204, "provider deleted");
  ok((await su.req("GET", "/api/platform/email/routes")).data.find((x: any) => x.module === "security").providerId === null, "routes to a deleted provider fall back to the default");

  /* ---------- storage */
  const s3cfg = { s3Bucket: "brand-media", s3Region: "us-east-1", s3Endpoint: "http://127.0.0.1:4570", s3ForcePathStyle: true, s3AccessKeyId: "S3RVER", s3Prefix: "tenant" };
  r = await su.req("POST", "/api/platform/storage/test", { driver: "s3", ...s3cfg, s3SecretAccessKey: "S3RVER" });
  ok(r.status === 200 && r.data.ok && r.data.driver === "s3", "storage test: unsaved S3 config connects, writes, reads, deletes", r.data);
  r = await su.req("POST", "/api/platform/storage/test", { driver: "s3", ...s3cfg, s3Bucket: "missing-bucket", s3SecretAccessKey: "S3RVER" });
  ok(r.status === 502 && !r.data.ok, "storage test reports a bad bucket");
  r = await su.req("PATCH", "/api/platform/settings/storage", { values: { driver: "s3", ...s3cfg }, secrets: { s3SecretAccessKey: "S3RVER" } });
  ok(r.status === 200 && r.data.hasS3SecretAccessKey, "switch storage to S3 from the console");
  ok((await su.req("GET", "/api/ready")).data.checks["storage:s3"] === "ok", "readiness now checks S3");
  fd = new FormData();
  fd.append("file", new Blob(["stored in s3"], { type: "text/plain" }), "s3.txt");
  fd.append("project", "p1");
  r = await member.req("POST", "/api/files", undefined, fd);
  ok(r.status === 201, "upload after switching", r.data);
  const dl = await fetch(`${API}/api/files/${r.data.files[0].id}/download`, { headers: { cookie: member.cookie, "x-workspace-id": "w1" } });
  ok((await dl.text()) === "stored in s3", "file stored in and served from S3");
  const inBucket = execSync(`find /tmp/s3p-${uniq} -type f | grep -c tenant || true`).toString().trim();
  ok(Number(inBucket) >= 1, "object landed in the bucket under the prefix");
  await su.req("PATCH", "/api/platform/settings/storage", { values: { driver: "env" }, secrets: { s3SecretAccessKey: null } });
  ok((await su.req("GET", "/api/platform/overview")).data.storage.driver === "local", "switched back to the environment default");

  /* ---------- integrations: Slack, Teams, Discord, webhook connections */
  r = await su.req("PATCH", "/api/platform/settings/integrations", {
    values: { connections: [
      { id: "slack", type: "slack", name: "Slack #delivery", events: ["task.completed"] },
      { id: "teams", type: "teams", name: "Teams Ops", events: ["*"], workspaces: ["w1"] },
      { id: "discord", type: "discord", name: "Discord", events: ["task.completed"] },
      { id: "ops", type: "webhook", name: "Ops bus", url: "http://127.0.0.1:4460/hook", events: ["*"] },
      { id: "other-ws", type: "webhook", name: "Other workspace", url: "http://127.0.0.1:4460/other", events: ["*"], workspaces: ["w-elsewhere"] },
    ] },
    secrets: { "conn:slack:url": "http://127.0.0.1:4460/slack", "conn:teams:url": "http://127.0.0.1:4460/teams", "conn:discord:url": "http://127.0.0.1:4460/discord", "conn:ops:secret": "whsec_test" },
  });
  ok(r.status === 200 && r.data["hasUrl:slack"] && r.data["hasUrl:teams"] && r.data["hasSecret:ops"] && !JSON.stringify(r.data).includes("4460/slack"), "connections saved; chat URLs and secrets write-only", r.data);
  ok((await su.req("PATCH", "/api/platform/settings/integrations", { secrets: { "slackWebhookUrl": "x" } })).status === 400, "unknown secret names rejected");
  ok((await su.req("PATCH", "/api/platform/settings/integrations", { values: { connections: [{ id: "a", type: "slack", name: "A" }, { id: "a", type: "teams", name: "B" }] } })).status === 422, "duplicate connection ids rejected");
  r = await su.req("POST", "/api/platform/integrations/test", { target: "slack" });
  ok(r.status === 200 && (await waitFor(() => hooks.some((h) => h.path === "/slack"))), "Slack test message delivered");
  ok(JSON.parse(hooks.find((h) => h.path === "/slack")!.body).text.includes("test message"), "Slack payload is a text message");
  await su.req("POST", "/api/platform/integrations/test", { target: "teams" });
  await su.req("POST", "/api/platform/integrations/test", { target: "discord" });
  const teams = JSON.parse(hooks.find((h) => h.path === "/teams")?.body ?? "{}");
  ok(teams["@type"] === "MessageCard" && teams.themeColor === "B91C1C", "Teams receives a MessageCard in the brand colour", teams);
  const disc = JSON.parse(hooks.find((h) => h.path === "/discord")?.body ?? "{}");
  ok(disc.embeds?.[0]?.color === 0xb91c1c && disc.username === "Avengers Portal" && disc.allowed_mentions?.parse?.length === 0, "Discord receives an embed (no pings)", disc);
  r = await su.req("POST", "/api/platform/integrations/test", { target: "ops" });
  const th = hooks.find((h) => h.path === "/hook")!;
  ok(r.status === 200 && th && th.headers["x-signature"] === "sha256=" + createHmac("sha256", "whsec_test").update(th.body).digest("hex"), "webhook test delivered with valid HMAC signature");
  ok((await su.req("POST", "/api/platform/integrations/test", { target: "nope" })).status === 404, "testing an unsaved connection explains itself");
  hooks.length = 0;
  const t = (await member.req("GET", "/api/tasks/t6")).data;
  await member.req("POST", "/api/state/sync", { ops: [
    { op: "put", c: "tasks", id: "t6", v: { ...t, status: "done" } },
    { op: "put", c: "activity", id: `a${uniq}`, v: { verb: "completed", task: "t6", project: "p1", extra: "" } },
  ] });
  await runWorker();
  ok(await waitFor(() => hooks.some((h) => h.path === "/hook" && JSON.parse(h.body).event === "task.completed")), "worker delivers task.completed to the webhook");
  const wh = hooks.find((h) => h.path === "/hook" && JSON.parse(h.body).event === "task.completed")!;
  ok(wh.headers["x-signature"] === "sha256=" + createHmac("sha256", "whsec_test").update(wh.body).digest("hex"), "worker deliveries are signed");
  const ev = JSON.parse(wh.body);
  ok(ev.task.key && ev.actor.email === "john@gr8rstudio.com" && ev.workspace.name && ev.id === `a${uniq}`, "event payload: task, actor, workspace, idempotency id", ev);
  ok(["/slack", "/teams", "/discord"].every((p) => hooks.some((h) => h.path === p)), "Slack, Teams and Discord notified for task.completed");
  ok(!hooks.some((h) => h.path === "/other"), "connection scoped to another workspace receives nothing");
  const n0 = hooks.length;
  await runWorker();
  ok(hooks.length === n0, "cursor prevents duplicate deliveries");
  ok((await su.req("GET", "/api/platform/overview")).data.deliveries.length > 0, "delivery log visible in overview");
  r = await su.req("PATCH", "/api/platform/settings/integrations", { values: { connections: [{ id: "ops", type: "webhook", name: "Ops bus", url: "http://127.0.0.1:4460/hook", events: ["*"] }] } });
  ok(!(await pg`SELECT secrets FROM platform_settings WHERE key = 'integrations'`)[0].secrets["conn:slack:url"], "removing a connection deletes its stored secrets");

  /* ---------- Telegram: platform bot, personal notifications, group connection */
  ok((await su.req("POST", "/api/platform/telegram/test", {})).status === 400, "bot test asks for a token first");
  ok((await su.req("POST", "/api/platform/telegram/test", { token: "not-a-token" })).status === 422, "malformed bot token rejected");
  r = await su.req("POST", "/api/platform/telegram/test", { token: "123456789:AAHwrongwrongwrongwrongwrongwrongwr", apiUrl: "http://127.0.0.1:4460/tg" });
  ok(r.status === 502 && /Unauthorized/.test(r.data.error), "wrong bot token reported", r.data);
  ok((await john0.req("GET", "/api/me/telegram")).data.available === false, "users see Telegram as unavailable until the bot is set up");
  r = await su.req("PATCH", "/api/platform/settings/integrations", { values: { telegram: { enabled: true, apiUrl: "http://127.0.0.1:4460/tg" } }, secrets: { telegramBotToken: TG_TOKEN } });
  ok(r.status === 200 && r.data.hasTelegramBotToken && !JSON.stringify(r.data).includes(TG_TOKEN), "bot token saved write-only", r.data);
  r = await su.req("POST", "/api/platform/telegram/test", {});
  ok(r.status === 200 && r.data.username === "avengers_bot" && r.data.webhookRemoved === true, "bot test: getMe ok, stale webhook removed for polling", r.data);
  ok((await su.req("GET", "/api/platform/settings/integrations")).data.telegram.username === "avengers_bot", "bot username stored");

  let st = (await john0.req("GET", "/api/me/telegram")).data;
  ok(st.available && !st.linked && st.botUsername === "avengers_bot", "user sees Telegram available, not linked", st);
  r = await john0.req("POST", "/api/me/telegram/link");
  ok(r.status === 200 && r.data.url.startsWith("https://t.me/avengers_bot?start=") && r.data.expiresInMinutes === 15, "one-time deep link issued", r.data);
  const code = r.data.url.split("start=")[1];
  ok(/^[A-Za-z0-9_-]{20,64}$/.test(code) && (await pg`SELECT count(*)::int AS n FROM telegram_link_codes WHERE code_hash = ${code}`)[0].n === 0, "link code stored only as a hash");
  tgUpdates.push(
    { update_id: 100, message: { message_id: 1, chat: { id: 555001, type: "private" }, from: { id: 555001, username: "johnc", first_name: "John" }, text: `/start ${code}` } },
    { update_id: 101, message: { message_id: 2, chat: { id: 555002, type: "private" }, from: { id: 555002 }, text: "/start not-a-real-code" } },
    { update_id: 102, message: { message_id: 3, message_thread_id: 9, chat: { id: -100777, type: "supergroup", title: "Ops" }, text: "/chatid@avengers_bot" } },
    { update_id: 103, message: { message_id: 4, chat: { id: 555003, type: "private" }, from: { id: 555003 }, text: `/start ${code}` } },
  );
  await runWorker();
  st = (await john0.req("GET", "/api/me/telegram")).data;
  ok(st.linked && st.username === "johnc", "/start <code> links the Telegram account", st);
  const sentTo = (id: number) => tgSent.filter((m) => Number(m.chat_id) === id);
  ok(sentTo(555001).some((m) => m.text.includes("Connected to <b>Avengers Portal</b> as John Carter")), "bot confirms the connection");
  ok(sentTo(555002).some((m) => /expired/.test(m.text)) && sentTo(555003).some((m) => /expired/.test(m.text)), "unknown and already-used codes are refused");
  const cid = sentTo(-100777)[0];
  ok(cid && cid.text.includes("<code>-100777</code>") && cid.text.includes("Topic ID: <code>9</code>") && cid.message_thread_id === 9, "/chatid reports chat and topic IDs in place", cid);
  const nSent = tgSent.length;
  await runWorker();
  ok(tgSent.length === nSent, "update offset prevents re-processing");

  // personal notifications
  const [{ id: tgTask }] = await pg`SELECT id FROM tasks WHERE project_id = 'p1' AND assignee_id IS DISTINCT FROM 'm3' ORDER BY id DESC LIMIT 1`;
  const tt = (await admin.req("GET", `/api/tasks/${tgTask}`)).data;
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "tasks", id: tgTask, v: { ...tt, assignee: "m3" } }] });
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "comments", id: `tgc${uniq}`, v: { task: tgTask, by: "m2", text: `@John Carter <b>check</b> this ${uniq}`, at: Date.now(), re: {} } }] });
  await runWorker();
  const toJohn = () => sentTo(555001).map((m) => m.text as string);
  ok(toJohn().some((t) => t.includes("<b>Sarah Chen</b> assigned you") && t.includes(tt.key)), "assignment delivered to Telegram", toJohn());
  ok(toJohn().some((t) => t.includes("mentioned you") && t.includes("&lt;b&gt;check&lt;/b&gt;") && t.includes(uniq)), "mention delivered, user text HTML-escaped");
  ok(sentTo(555001).every((m) => m.parse_mode === "HTML" && !m.reply_markup), "HTML messages; no button for non-https app URLs");
  const johnPrefs = (await john0.req("GET", "/api/state")).data.notifPrefs ?? {};
  await john0.req("POST", "/api/state/sync", { ops: [{ op: "set", c: "notifPrefs", v: { ...johnPrefs, tg_mention: false } }] });
  const nj = toJohn().length;
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "comments", id: `tgc2${uniq}`, v: { task: tgTask, by: "m2", text: `@John Carter again ${uniq}`, at: Date.now(), re: {} } }] });
  await runWorker();
  ok(toJohn().length === nj, "tg_mention off → no Telegram message");
  ok((await pg`SELECT count(*)::int AS n FROM notifications WHERE user_id = 'm3' AND type IN ('assign','mention','comment') AND (telegram_state IS NULL OR email_state IS NULL)`)[0].n === 0, "outbox drained for both channels");
  await john0.req("POST", "/api/state/sync", { ops: [{ op: "set", c: "notifPrefs", v: johnPrefs }] });
  tg.blocked.add(555001);
  await admin.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "comments", id: `tgc3${uniq}`, v: { task: tgTask, by: "m2", text: `@John Carter ping ${uniq}`, at: Date.now(), re: {} } }] });
  await runWorker();
  st = (await john0.req("GET", "/api/me/telegram")).data;
  ok(st.lastError === "Forbidden: bot was blocked by the user", "blocked bot surfaced to the user", st);
  tg.blocked.clear();

  // group / channel connection through the same bot
  ok((await su.req("PATCH", "/api/platform/settings/integrations", { values: { connections: [{ id: "tg-ops", type: "telegram", name: "Ops chat", chatId: "not a chat", events: ["*"] }] } })).status === 422, "invalid chat ID rejected");
  r = await su.req("PATCH", "/api/platform/settings/integrations", { values: { connections: [{ id: "tg-ops", type: "telegram", name: "Ops chat", chatId: "-100777", threadId: "9", events: ["task.completed"], workspaces: ["w1"] }] } });
  ok(r.status === 200 && r.data.telegram.enabled && r.data.hasTelegramBotToken, "Telegram connection saved; bot settings kept", r.data);
  r = await su.req("POST", "/api/platform/integrations/test", { target: "tg-ops" });
  const grp = sentTo(-100777).at(-1);
  ok(r.status === 200 && grp.message_thread_id === 9 && grp.text.includes("test message"), "test posted to the group topic", { r: r.data, grp });
  const t9 = (await member.req("GET", `/api/tasks/${tgTask}`)).data;
  await member.req("POST", "/api/state/sync", { ops: [{ op: "put", c: "tasks", id: tgTask, v: { ...t9, status: "done" } }, { op: "put", c: "activity", id: `atg${uniq}`, v: { verb: "completed", task: tgTask, project: "p1", extra: "" } }] });
  await runWorker();
  ok(sentTo(-100777).some((m) => m.text.includes("completed") && m.text.includes(t9.key)), "worker posts task.completed to the Telegram group");

  // unlinking
  tgUpdates.push({ update_id: 104, message: { message_id: 5, chat: { id: 555001, type: "private" }, from: { id: 555001 }, text: "/stop" } });
  await runWorker();
  ok((await john0.req("GET", "/api/me/telegram")).data.linked === false && sentTo(555001).at(-1).text.startsWith("Disconnected"), "/stop unlinks");
  ok((await john0.req("DELETE", "/api/me/telegram")).data.linked === false, "disconnect from settings");
  const tgSecrets = (await pg`SELECT secrets::text AS s FROM platform_settings WHERE key = 'integrations'`)[0].s;
  ok(!tgSecrets.includes(TG_TOKEN) && tgSecrets.includes("telegramBotToken"), "bot token encrypted at rest");

  /* ---------- sign-up policy */
  await su.req("PATCH", "/api/platform/settings/general", { values: { signupMode: "invite" } });
  ok((await new C().req("POST", "/api/auth/register", { name: "X", email: `x-${uniq}@example.com`, password: "a-strong-pass-1" })).status === 403, "invite-only sign-up enforced from settings");
  await su.req("PATCH", "/api/platform/settings/general", { values: { signupMode: "open", allowedSignupDomains: ["avengers.test"] } });
  ok((await new C().req("POST", "/api/auth/register", { name: "X", email: `x-${uniq}@example.com`, password: "a-strong-pass-1" })).status === 403, "sign-up limited to approved domains");
  ok((await new C().req("POST", "/api/auth/register", { name: "Y", email: `y-${uniq}@avengers.test`, password: "a-strong-pass-1" })).status === 201, "approved domain can sign up");
  await su.req("PATCH", "/api/platform/settings/general", { values: { signupMode: "env", allowedSignupDomains: [] } });

  /* ---------- super admins */
  ok((await su.req("PATCH", "/api/platform/users/m1", { isSuperAdmin: false })).status === 400, "the last super admin can't be removed");
  ok((await su.req("PATCH", "/api/platform/users/m2", { isSuperAdmin: true })).status === 200, "grant super admin");
  ok((await admin.req("GET", "/api/platform/overview")).status === 200, "new super admin has access");
  ok((await su.req("PATCH", "/api/platform/users/m2", { isSuperAdmin: false })).status === 200, "revoke super admin");
  ok((await admin.req("GET", "/api/platform/overview")).status === 403, "access removed immediately");
  await pg`UPDATE users SET is_super_admin = false`;
  const first = new C();
  r = await first.req("POST", "/api/auth/register", { name: "Fresh Owner", email: `owner-${uniq}@avengers.test`, password: "a-strong-pass-1" });
  ok((await first.req("GET", "/api/auth/me")).data.user.isSuperAdmin === true, "first account on an installation without super admins becomes super admin");
  const second = new C();
  await second.req("POST", "/api/auth/register", { name: "Later", email: `later-${uniq}@avengers.test`, password: "a-strong-pass-1" });
  ok((await second.req("GET", "/api/auth/me")).data.user.isSuperAdmin === false, "later accounts don't");
  await pg`UPDATE users SET is_super_admin = true WHERE id = 'm1'`;

  /* ---------- encryption + audit */
  const rows = await pg`SELECT key, secrets::text AS s FROM platform_settings`;
  const all = rows.map((x) => x.s).join(" ");
  const provSecrets = (await pg`SELECT secrets::text AS s FROM email_providers`).map((x) => x.s).join(" ");
  ok(!provSecrets.includes(`smtp-pass-${uniq}`) && /"v1\./.test(provSecrets), "email provider passwords encrypted at rest");
  ok(!all.includes("whsec_test") && !all.includes("4460/slack") && /"v1\./.test(all), "secrets encrypted at rest (AES-256-GCM)");
  const au = (await su.req("GET", "/api/platform/audit")).data.events.map((e: any) => e.action);
  for (const a of ["platform.branding_updated", "platform.email_provider_created", "platform.email_provider_updated", "platform.email_routes_updated", "platform.email_template_updated", "platform.email_template_reset", "platform.storage_updated", "platform.integrations_updated", "platform.general_updated", "platform.asset_uploaded", "platform.superadmin_granted", "platform.superadmin_revoked"])
    ok(au.includes(a), `platform audit: ${a}`);

  smtp.close(); smtp2.close(); recv.close(); await s3.close(); await pg.end();
  console.log(`\nAll ${passed} platform checks passed.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
