/**
 * Super-admin platform settings, end to end: branding + assets, SMTP email, storage switching,
 * Slack / webhook integrations (signed), sign-up policy, super-admin management, encryption at rest.
 *   API_URL=http://localhost:3000 tsx scripts/platform-test.ts     (API seeded; m1 is super admin)
 * Starts: SMTP sink :2525, S3-compatible server :4570, webhook receiver :4460.
 */
import http from "node:http";
import { createHmac } from "node:crypto";
import { execSync, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { SMTPServer } from "smtp-server";
import postgres from "postgres";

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
  const hooks: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const recv = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { hooks.push({ path: req.url!, headers: req.headers, body: b }); res.end("ok"); }); });
  await new Promise<void>((r) => recv.listen(4460, r));
  const { default: S3rver } = await import("s3rver");
  const s3 = new S3rver({ port: 4570, address: "127.0.0.1", silent: true, directory: `/tmp/s3p-${uniq}`, configureBuckets: [{ name: "brand-media", configs: [] }] });
  await s3.run();
  const waitFor = async (fn: () => boolean, ms = 5000) => { const t = Date.now() + ms; while (Date.now() < t) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

  const su = await login("hello@gr8rstudio.com");
  const member = await login("john@gr8rstudio.com");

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

  /* ---------- email (SMTP) */
  r = await su.req("PATCH", "/api/platform/settings/email", {
    values: { provider: "smtp", smtpHost: "127.0.0.1", smtpPort: 2525, smtpSecurity: "none", smtpUser: "mailer", fromEmail: "no-reply@avengers.test", fromName: "" },
    secrets: { smtpPassword: `smtp-pass-${uniq}` },
  });
  ok(r.status === 200 && r.data.hasSmtpPassword === true && !JSON.stringify(r.data).includes(`smtp-pass-${uniq}`), "SMTP saved; password write-only", r.data);
  r = await su.req("POST", "/api/platform/email/test", { to: "ops@avengers.test" });
  ok(r.status === 200 && r.data.delivered, "test email delivered over authenticated SMTP", r.data);
  ok(await waitFor(() => mails.some((m) => m.to.includes("ops@avengers.test"))), "SMTP sink received it");
  const qp = (raw: string) => raw.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  const test = mails.find((m) => m.to.includes("ops@avengers.test"))!;
  test.raw = qp(test.raw);
  ok(/Subject: Test email =?—?.*Avengers Portal|Subject:.*Avengers/.test(test.raw.replace(/=\r\n/g, "")) && test.raw.includes("Avengers Inc"), "email carries product name + copyright");
  ok(test.raw.includes("/api/branding/asset/logo") && test.from === "no-reply@avengers.test", "branded HTML with logo; configured From");
  const admin = await login("sarah@gr8rstudio.com");
  await admin.req("POST", "/api/members", { email: `invitee-${uniq}@avengers.test` });
  ok(await waitFor(() => mails.some((m) => m.to.includes(`invitee-${uniq}@avengers.test`))), "invitations go out through SMTP");
  ok(mails.find((m) => m.to.includes(`invitee-${uniq}@avengers.test`))!.raw.includes("accept-invite"), "invite email contains the accept link");
  r = await su.req("PATCH", "/api/platform/settings/email", { secrets: { smtpPassword: "wrong" } });
  r = await su.req("POST", "/api/platform/email/test", {});
  ok(r.status === 502 && r.data.delivered === false && r.data.error, "bad SMTP credentials reported by the test", r.data);
  await su.req("PATCH", "/api/platform/settings/email", { secrets: { smtpPassword: `smtp-pass-${uniq}` } });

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

  /* ---------- integrations */
  r = await su.req("PATCH", "/api/platform/settings/integrations", {
    values: { slackEnabled: true, slackEvents: ["task.completed"], webhooks: [{ id: "ops", name: "Ops bus", url: "http://127.0.0.1:4460/hook", enabled: true, events: ["*"] }] },
    secrets: { slackWebhookUrl: "http://127.0.0.1:4460/slack", "webhook:ops": "whsec_test" },
  });
  ok(r.status === 200 && r.data.hasSlackWebhookUrl && r.data["hasSecret:ops"], "Slack + webhook configured (URLs/secrets write-only)", r.data);
  r = await su.req("POST", "/api/platform/integrations/test", { target: "slack" });
  ok(r.status === 200 && (await waitFor(() => hooks.some((h) => h.path === "/slack"))), "Slack test message delivered");
  ok(JSON.parse(hooks.find((h) => h.path === "/slack")!.body).text.includes("test message"), "Slack payload is a text message");
  r = await su.req("POST", "/api/platform/integrations/test", { target: "ops" });
  const th = hooks.find((h) => h.path === "/hook")!;
  ok(r.status === 200 && th && th.headers["x-signature"] === "sha256=" + createHmac("sha256", "whsec_test").update(th.body).digest("hex"), "webhook test delivered with valid HMAC signature");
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
  const ev = JSON.parse(hooks.find((h) => h.path === "/hook" && JSON.parse(h.body).event === "task.completed")!.body);
  ok(ev.task.key && ev.actor.email === "john@gr8rstudio.com" && ev.workspace.name && ev.id === `a${uniq}`, "event payload: task, actor, workspace, idempotency id", ev);
  ok(hooks.some((h) => h.path === "/slack" && JSON.parse(h.body).text.includes("completed")), "Slack notified for task.completed");
  const n0 = hooks.length;
  await runWorker();
  ok(hooks.length === n0, "cursor prevents duplicate deliveries");
  ok((await su.req("GET", "/api/platform/overview")).data.deliveries.length > 0, "delivery log visible in overview");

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
  ok(!all.includes(`smtp-pass-${uniq}`) && !all.includes("whsec_test") && !all.includes("4460/slack") && /"v1\./.test(all), "secrets encrypted at rest (AES-256-GCM)");
  const au = (await su.req("GET", "/api/platform/audit")).data.events.map((e: any) => e.action);
  for (const a of ["platform.branding_updated", "platform.email_updated", "platform.storage_updated", "platform.integrations_updated", "platform.general_updated", "platform.asset_uploaded", "platform.superadmin_granted", "platform.superadmin_revoked"])
    ok(au.includes(a), `platform audit: ${a}`);

  smtp.close(); recv.close(); await s3.close(); await pg.end();
  console.log(`\nAll ${passed} platform checks passed.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
