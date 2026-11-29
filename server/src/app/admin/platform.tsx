"use client";
/* Platform (super admin) section of the console: branding, email, storage, integrations, admins, audit. */
import { useEffect, useState } from "react";

type Say = (t: string, err?: boolean) => void;
type Any = Record<string, any>;

async function call<T = Any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(path, { ...init, headers, credentials: "include", body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  if (res.status === 204) return null as T;
  const data = await res.json().catch(() => null);
  if (!res.ok && !(data && "ok" in data)) throw new Error(data?.error?.details?.[0]?.message ?? data?.error?.message ?? `Request failed (${res.status})`);
  return data as T;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

function useSettings(key: string, say: Say) {
  const [v, setV] = useState<Any | null>(null);
  const load = () => call(`/api/platform/settings/${key}`).then(setV).catch((e) => say(msg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const save = async (values: Any, secrets: Any = {}) => {
    try {
      setV(await call(`/api/platform/settings/${key}`, { method: "PATCH", json: { values, secrets } }));
      say("Saved");
      return true;
    } catch (e) {
      say(msg(e), true);
      return false;
    }
  };
  return { v, setV, save, load };
}

const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
  <div><label>{label}</label>{children}{hint && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{hint}</div>}</div>
);
const Secret = ({ label, has, value, onChange }: { label: string; has: boolean; value: string; onChange: (s: string) => void }) => (
  <Field label={label} hint={has ? "Stored (encrypted). Leave blank to keep, or type a new value to replace." : "Not set"}>
    <input type="password" autoComplete="new-password" value={value} placeholder={has ? "••••••••" : ""} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

/* ------------------------------------------------------------------ overview */
export function PlatformOverview({ say }: { say: Say }) {
  const [d, setD] = useState<Any | null>(null);
  useEffect(() => { call("/api/platform/overview").then(setD).catch((e) => say(msg(e), true)); }, []); // eslint-disable-line
  if (!d) return null;
  const c = d.counts;
  const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);
  return (
    <>
      <h1>Platform overview</h1>
      <p className="sub">Everything here applies to the whole installation, across all workspaces. Version {d.version}.</p>
      <div className="grid2">
        {[["Users", c.users], ["Workspaces", c.workspaces], ["Projects", c.projects], ["Tasks", c.tasks], ["Stored files", mb(c.storageBytes)], ["Super admins", c.superAdmins]].map(([k, v]) => (
          <div className="card" key={k as string} style={{ marginBottom: 0 }}><div style={{ color: "var(--muted)", fontSize: 12 }}>{k}</div><div style={{ fontSize: 24, fontWeight: 650 }}>{v}</div></div>
        ))}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Configuration</h2>
        <table><tbody>
          <tr><td>Email delivery</td><td><span className="pill">{d.email.provider}</span></td></tr>
          <tr><td>File storage</td><td><span className="pill">{d.storage.driver}</span> <span style={{ color: "var(--muted)" }}>from {d.storage.source}</span></td></tr>
          <tr><td>Sign-up</td><td><span className="pill">{d.signupMode}</span></td></tr>
        </tbody></table>
      </div>
      <div className="card">
        <h2>Background jobs</h2>
        <table><thead><tr><th>Job</th><th>Last run</th><th>Status</th></tr></thead><tbody>
          {d.jobs.map((j: Any) => <tr key={j.name}><td>{j.name}</td><td>{j.lastRunAt ? new Date(j.lastRunAt).toLocaleString() : "—"}</td>
            <td>{j.lastError ? <span className="pill err" title={j.lastError}>error</span> : <span className="pill ok">ok</span>}</td></tr>)}
        </tbody></table>
      </div>
      {d.deliveries.length > 0 && (
        <div className="card"><h2>Recent integration deliveries</h2>
          <table><tbody>{d.deliveries.map((x: Any, i: number) => <tr key={i}><td>{new Date(x.createdAt).toLocaleString()}</td><td>{x.target}</td><td><code>{x.event}</code></td>
            <td>{x.error ? <span className="pill err">{x.error}</span> : <span className="pill ok">{x.status}</span>}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ branding */
export function Branding({ say, onChange }: { say: Say; onChange: () => void }) {
  const { v, setV, save } = useSettings("branding", say);
  const [stamp, setStamp] = useState(Date.now());
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  const upload = async (name: string, file: File | undefined) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      await call(`/api/platform/assets/${name}`, { method: "POST", body: fd });
      setStamp(Date.now());
      onChange();
      say("Image updated");
    } catch (e) { say(msg(e), true); }
  };
  const reset = async (name: string) => { await call(`/api/platform/assets/${name}`, { method: "DELETE" }); setStamp(Date.now()); onChange(); };
  const assets: [string, string, string][] = [
    ["logo", "Logo", "Wordmark shown in the app header, sign-in pages and emails. SVG or PNG, about 200×40."],
    ["logo_dark", "Logo (dark mode)", "Optional light-coloured version for dark backgrounds."],
    ["icon", "App icon", "Square mark for the workspace switcher and small spaces. 128×128 or larger."],
    ["favicon", "Favicon", "Browser tab icon. ICO, PNG or SVG; falls back to the app icon."],
  ];
  return (
    <>
      <h1>Branding</h1>
      <p className="sub">Company identity across the app, sign-in pages, emails and the authenticator-app label.</p>
      <div className="card">
        <div className="grid2">
          <Field label="Company name"><input value={v.companyName} onChange={(e) => set("companyName", e.target.value)} /></Field>
          <Field label="Product name"><input value={v.productName} onChange={(e) => set("productName", e.target.value)} /></Field>
          <Field label="Tagline"><input value={v.tagline} onChange={(e) => set("tagline", e.target.value)} /></Field>
          <Field label="Brand colour"><div className="row"><input type="color" value={v.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} style={{ width: 48, padding: 2 }} /><input value={v.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} style={{ maxWidth: 120 }} /></div></Field>
          <Field label="Copyright line" hint="{year} becomes the current year."><input value={v.copyright} onChange={(e) => set("copyright", e.target.value)} /></Field>
          <Field label="Support email"><input type="email" value={v.supportEmail} onChange={(e) => set("supportEmail", e.target.value)} /></Field>
          <Field label="Website"><input value={v.websiteUrl} onChange={(e) => set("websiteUrl", e.target.value)} placeholder="https://" /></Field>
          <Field label="Terms of service URL"><input value={v.termsUrl} onChange={(e) => set("termsUrl", e.target.value)} placeholder="https://" /></Field>
          <Field label="Privacy policy URL"><input value={v.privacyUrl} onChange={(e) => set("privacyUrl", e.target.value)} placeholder="https://" /></Field>
        </div>
        <p><button className="btn pri" onClick={async () => { const { version: _v, ...vals } = v; if (await save(vals)) { setStamp(Date.now()); onChange(); } }}>Save branding</button></p>
      </div>
      <div className="card">
        <h2>Logos and icons</h2>
        <p className="sub">Until you upload images, they're generated from the product name and brand colour.</p>
        <table><tbody>
          {assets.map(([name, label, hint]) => (
            <tr key={name}>
              <td style={{ width: 220 }}><strong>{label}</strong><div style={{ color: "var(--muted)", fontSize: 12 }}>{hint}</div></td>
              <td style={{ background: name === "logo_dark" ? "#1d1c1a" : "transparent", borderRadius: 8, textAlign: "center" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/branding/asset/${name}?t=${stamp}`} alt={label} style={{ maxHeight: 40, maxWidth: 220 }} />
              </td>
              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <label className="btn" style={{ display: "inline-block", cursor: "pointer", color: "var(--ink)", fontSize: 14, margin: 0 }}>Upload
                  <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp,image/x-icon" hidden onChange={(e) => upload(name, e.target.files?.[0])} /></label>{" "}
                <button className="btn" onClick={() => reset(name)}>Use default</button>
              </td>
            </tr>
          ))}
        </tbody></table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ email */
export function EmailSettings({ say, me }: { say: Say; me: string }) {
  const { v, setV, save } = useSettings("email", say);
  const [pw, setPw] = useState("");
  const [tok, setTok] = useState("");
  const [to, setTo] = useState(me);
  const [busy, setBusy] = useState(false);
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  const doSave = async () => {
    const { version: _v, hasSmtpPassword: _a, hasWebhookToken: _b, ...vals } = v;
    if (await save(vals, { ...(pw ? { smtpPassword: pw } : {}), ...(tok ? { webhookToken: tok } : {}) })) { setPw(""); setTok(""); }
  };
  const test = async () => {
    setBusy(true);
    try {
      const r = await call<Any>("/api/platform/email/test", { method: "POST", json: { to } });
      say(r.delivered ? `Test email sent to ${to} via ${r.provider}` : r.provider === "log" ? "Delivery is set to log only — the email was written to the server log" : `Failed: ${r.error}`, !r.delivered && r.provider !== "log");
    } catch (e) { say(msg(e), true); }
    setBusy(false);
  };
  return (
    <>
      <h1>Email</h1>
      <p className="sub">How invitations, password resets and verification emails are delivered. Every message uses your branding.</p>
      <div className="card">
        <div className="grid2">
          <Field label="Delivery method">
            <select value={v.provider} onChange={(e) => set("provider", e.target.value)}>
              <option value="smtp">SMTP server</option><option value="webhook">Webhook (JSON POST)</option><option value="log">Don't send — write to server log</option>
            </select>
          </Field>
          <div />
          <Field label="From name" hint="Defaults to the product name."><input value={v.fromName} onChange={(e) => set("fromName", e.target.value)} /></Field>
          <Field label="From email address"><input type="email" value={v.fromEmail} onChange={(e) => set("fromEmail", e.target.value)} placeholder="no-reply@yourcompany.com" /></Field>
          <Field label="Reply-to (optional)"><input type="email" value={v.replyTo} onChange={(e) => set("replyTo", e.target.value)} /></Field>
        </div>
      </div>
      {v.provider === "smtp" && (
        <div className="card">
          <h2>SMTP server</h2>
          <p className="sub">Works with Amazon SES, SendGrid, Postmark, Mailgun, Microsoft 365, Google Workspace or your own server.</p>
          <div className="grid2">
            <Field label="Host"><input value={v.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} placeholder="smtp.example.com" /></Field>
            <Field label="Port"><input type="number" value={v.smtpPort} onChange={(e) => set("smtpPort", Number(e.target.value))} /></Field>
            <Field label="Security">
              <select value={v.smtpSecurity} onChange={(e) => set("smtpSecurity", e.target.value)}>
                <option value="starttls">STARTTLS (port 587)</option><option value="tls">TLS (port 465)</option><option value="none">None (internal relays only)</option>
              </select>
            </Field>
            <Field label="Username"><input value={v.smtpUser} onChange={(e) => set("smtpUser", e.target.value)} autoComplete="off" /></Field>
            <Secret label="Password / API key" has={v.hasSmtpPassword} value={pw} onChange={setPw} />
          </div>
        </div>
      )}
      {v.provider === "webhook" && (
        <div className="card">
          <h2>Webhook</h2>
          <div className="grid2">
            <Field label="URL" hint="Receives { to, from, subject, text, html, link } as JSON."><input value={v.webhookUrl} onChange={(e) => set("webhookUrl", e.target.value)} /></Field>
            <Secret label="Bearer token (optional)" has={v.hasWebhookToken} value={tok} onChange={setTok} />
          </div>
        </div>
      )}
      <div className="card">
        <div className="row"><button className="btn pri" onClick={doSave}>Save email settings</button>
          <span style={{ flex: 1 }} /><input type="email" value={to} onChange={(e) => setTo(e.target.value)} style={{ maxWidth: 260 }} />
          <button className="btn" disabled={busy} onClick={test}>{busy ? "Sending…" : "Send test email"}</button></div>
        <p style={{ color: "var(--muted)", fontSize: 12, marginBottom: 0 }}>Save first; the test uses the saved settings.</p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ storage */
export function StorageSettings({ say }: { say: Say }) {
  const { v, setV, save } = useSettings("storage", say);
  const [secret, setSecret] = useState("");
  const [result, setResult] = useState<Any | null>(null);
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  const { version: _v, hasS3SecretAccessKey, ...vals } = v;
  const test = async () => {
    setResult(null);
    try {
      setResult(await call("/api/platform/storage/test", { method: "POST", json: v.driver === "env" ? { driver: "active" } : { ...vals, ...(secret ? { s3SecretAccessKey: secret } : {}) } }));
    } catch (e) { say(msg(e), true); }
  };
  return (
    <>
      <h1>File storage</h1>
      <p className="sub">Where uploaded files are kept. Changing it affects new uploads; existing files stay where they are, so copy them across first (see DEPLOY.md, “Switching drivers”).</p>
      <div className="card">
        <Field label="Storage">
          <select value={v.driver} onChange={(e) => set("driver", e.target.value)} style={{ maxWidth: 420 }}>
            <option value="env">Use server configuration (STORAGE_DRIVER in .env)</option>
            <option value="local">Local folder on the server (MEDIA_DIR)</option>
            <option value="s3">S3-compatible object storage</option>
          </select>
        </Field>
        {v.driver === "s3" && (
          <div className="grid2" style={{ marginTop: 12 }}>
            <Field label="Bucket"><input value={v.s3Bucket} onChange={(e) => set("s3Bucket", e.target.value)} /></Field>
            <Field label="Region"><input value={v.s3Region} onChange={(e) => set("s3Region", e.target.value)} /></Field>
            <Field label="Endpoint" hint="Blank for AWS. MinIO: http://minio:9000 · R2: https://<account>.r2.cloudflarestorage.com"><input value={v.s3Endpoint} onChange={(e) => set("s3Endpoint", e.target.value)} /></Field>
            <Field label="Key prefix (optional)"><input value={v.s3Prefix} onChange={(e) => set("s3Prefix", e.target.value)} /></Field>
            <Field label="Access key ID" hint="Blank to use the server's IAM role."><input value={v.s3AccessKeyId} onChange={(e) => set("s3AccessKeyId", e.target.value)} autoComplete="off" /></Field>
            <Secret label="Secret access key" has={hasS3SecretAccessKey} value={secret} onChange={setSecret} />
            <Field label="Server-side encryption"><select value={v.s3Sse} onChange={(e) => set("s3Sse", e.target.value)}><option value="">None</option><option value="AES256">AES-256</option><option value="aws:kms">AWS KMS</option></select></Field>
            <div className="toggle" style={{ alignSelf: "end" }}><input type="checkbox" checked={v.s3ForcePathStyle} onChange={(e) => set("s3ForcePathStyle", e.target.checked)} /> Path-style URLs (MinIO)</div>
          </div>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn" onClick={test}>Test connection</button>
          <button className="btn pri" onClick={async () => { if (await save(vals, secret ? { s3SecretAccessKey: secret } : {})) setSecret(""); }}>Save storage settings</button>
        </div>
        {result && (
          <div className={result.ok ? "note" : "note"} style={{ background: result.ok ? "color-mix(in srgb, var(--ok) 12%, transparent)" : undefined }}>
            {result.ok ? `✓ ${result.driver} storage works (write, read, delete in ${result.ms} ms)` : `✗ ${result.steps?.error ?? "Failed"}`}
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ integrations */
const EVENTS = ["task.created", "task.completed", "task.moved", "comment.created", "project.created", "file.added"];
export function Integrations({ say }: { say: Say }) {
  const { v, setV, save } = useSettings("integrations", say);
  const [slackUrl, setSlackUrl] = useState("");
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  const setHook = (i: number, k: string, val: unknown) => set("webhooks", v.webhooks.map((w: Any, j: number) => (j === i ? { ...w, [k]: val } : w)));
  const doSave = async () => {
    const vals: Any = { slackEnabled: v.slackEnabled, slackEvents: v.slackEvents, webhooks: v.webhooks };
    const sec: Any = { ...(slackUrl ? { slackWebhookUrl: slackUrl } : {}) };
    for (const [id, s] of Object.entries(secrets)) if (s) sec[`webhook:${id}`] = s;
    if (await save(vals, sec)) { setSlackUrl(""); setSecrets({}); }
  };
  const test = async (target: string) => {
    try {
      const r = await call<Any>("/api/platform/integrations/test", { method: "POST", json: { target } });
      say(r.ok ? "Test delivered" : `Failed: ${r.results?.[0]?.error ?? "no response"}`, !r.ok);
    } catch (e) { say(msg(e), true); }
  };
  const evToggle = (list: string[], e: string) => (list.includes(e) ? list.filter((x) => x !== e) : [...list.filter((x) => x !== "*"), e]);
  return (
    <>
      <h1>Integrations</h1>
      <p className="sub">Send activity to other systems. Private projects are never broadcast. URLs and signing secrets are stored encrypted.</p>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>Slack</h2>
          <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={v.slackEnabled} onChange={(e) => set("slackEnabled", e.target.checked)} /> Enabled</label></div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <Secret label="Incoming webhook URL" has={v.hasSlackWebhookUrl} value={slackUrl} onChange={setSlackUrl} />
          <Field label="Post when">
            <div>{EVENTS.map((e) => <label key={e} className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={v.slackEvents.includes(e)} onChange={() => set("slackEvents", evToggle(v.slackEvents, e))} /> <code>{e}</code></label>)}</div>
          </Field>
        </div>
        <button className="btn" onClick={() => test("slack")}>Send test message</button>
      </div>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}><h2 style={{ margin: 0 }}>Webhooks</h2>
          <button className="btn" onClick={() => set("webhooks", [...v.webhooks, { id: `hook-${Math.random().toString(36).slice(2, 7)}`, name: "New webhook", url: "", enabled: true, events: ["*"] }])}>Add webhook</button></div>
        <p className="sub">JSON POST per event, signed with <code>X-Signature: sha256=HMAC(secret, body)</code>. <code>X-Delivery</code> is an idempotency id.</p>
        {v.webhooks.map((w: Any, i: number) => (
          <div key={w.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 12 }}>
            <div className="grid2">
              <Field label="Name"><input value={w.name} onChange={(e) => setHook(i, "name", e.target.value)} /></Field>
              <Field label="URL"><input value={w.url} onChange={(e) => setHook(i, "url", e.target.value)} placeholder="https://" /></Field>
              <Secret label="Signing secret" has={!!v[`hasSecret:${w.id}`]} value={secrets[w.id] ?? ""} onChange={(s) => setSecrets({ ...secrets, [w.id]: s })} />
              <Field label="Events">
                <div><label className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={w.events.includes("*")} onChange={(e) => setHook(i, "events", e.target.checked ? ["*"] : [])} /> All events</label>
                  {!w.events.includes("*") && EVENTS.map((e) => <label key={e} className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={w.events.includes(e)} onChange={() => setHook(i, "events", evToggle(w.events, e))} /> <code>{e}</code></label>)}</div>
              </Field>
            </div>
            <div className="row">
              <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={w.enabled} onChange={(e) => setHook(i, "enabled", e.target.checked)} /> Enabled</label>
              <span style={{ flex: 1 }} />
              <button className="btn" onClick={() => test(w.id)}>Send test</button>
              <button className="btn dan" onClick={() => set("webhooks", v.webhooks.filter((_: Any, j: number) => j !== i))}>Remove</button>
            </div>
          </div>
        ))}
      </div>
      <p><button className="btn pri" onClick={doSave}>Save integrations</button></p>
    </>
  );
}

/* ------------------------------------------------------------------ sign-up policy */
export function GeneralSettings({ say }: { say: Say }) {
  const { v, setV, save } = useSettings("general", say);
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  return (
    <>
      <h1>Sign-up & access</h1>
      <p className="sub">Who can create an account on this installation.</p>
      <div className="card">
        <div className="grid2">
          <Field label="Sign-up">
            <select value={v.signupMode} onChange={(e) => set("signupMode", e.target.value)}>
              <option value="env">Use server configuration (SIGNUP_MODE)</option><option value="open">Anyone can sign up</option><option value="invite">Invitation, SSO or SCIM only</option>
            </select>
          </Field>
          <Field label="Allowed email domains" hint="Comma-separated. Empty = any domain.">
            <input value={v.allowedSignupDomains.join(", ")} onChange={(e) => set("allowedSignupDomains", e.target.value.split(/[\s,]+/).filter(Boolean))} />
          </Field>
          <Field label="Announcement banner" hint="Shown at the top of the app for everyone (e.g. planned maintenance). Leave empty to hide.">
            <input value={v.maintenanceBanner} onChange={(e) => set("maintenanceBanner", e.target.value)} />
          </Field>
        </div>
        <p><button className="btn pri" onClick={() => { const { version: _v, ...vals } = v; save(vals); }}>Save</button></p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ users & super admins */
export function PlatformUsers({ say, meId }: { say: Say; meId: string }) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<Any[]>([]);
  const [ws, setWs] = useState<Any[]>([]);
  const load = () => call<Any>(`/api/platform/users?q=${encodeURIComponent(q)}`).then((d) => setUsers(d.users)).catch((e) => say(msg(e), true));
  useEffect(() => { load(); call<Any>("/api/platform/workspaces").then((d) => setWs(d.workspaces)); }, []); // eslint-disable-line
  const toggle = async (u: Any) => {
    if (!confirm(`${u.isSuperAdmin ? "Remove" : "Grant"} super admin for ${u.email}?`)) return;
    try { await call(`/api/platform/users/${u.id}`, { method: "PATCH", json: { isSuperAdmin: !u.isSuperAdmin } }); load(); } catch (e) { say(msg(e), true); }
  };
  return (
    <>
      <h1>Users & super admins</h1>
      <p className="sub">Super admins control branding, email, storage, integrations and sign-up for the whole installation. Workspace roles are managed inside each workspace.</p>
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}><input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} placeholder="Search name or email" style={{ maxWidth: 320 }} /><button className="btn" onClick={load}>Search</button></div>
        <table><thead><tr><th>Name</th><th>Email</th><th>2FA</th><th>Workspaces</th><th>Last seen</th><th /></tr></thead><tbody>
          {users.map((u) => (
            <tr key={u.id}><td>{u.name} {u.isSuperAdmin && <span className="pill ok">Super admin</span>}</td><td>{u.email}</td><td>{u.twoFactor ? "On" : "Off"}</td><td>{u.workspaces}</td>
              <td>{u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleDateString() : "—"}</td>
              <td style={{ textAlign: "right" }}><button className={"btn" + (u.isSuperAdmin ? " dan" : "")} disabled={u.id === meId && u.isSuperAdmin} onClick={() => toggle(u)}>{u.isSuperAdmin ? "Remove super admin" : "Make super admin"}</button></td></tr>
          ))}
        </tbody></table>
      </div>
      <div className="card">
        <h2>Workspaces</h2>
        <table><thead><tr><th>Name</th><th>URL</th><th>Owner</th><th>Members</th><th>Projects</th><th>Plan</th></tr></thead><tbody>
          {ws.map((w) => <tr key={w.id}><td>{w.name}</td><td><code>{w.url}</code></td><td>{w.owner}</td><td>{w.members}</td><td>{w.projects}</td><td>{w.plan}</td></tr>)}
        </tbody></table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ platform audit */
export function PlatformAudit({ say }: { say: Say }) {
  const [rows, setRows] = useState<Any[]>([]);
  useEffect(() => { call<Any>("/api/platform/audit").then((d) => setRows(d.events)).catch((e) => say(msg(e), true)); }, []); // eslint-disable-line
  return (
    <>
      <h1>Platform audit log</h1>
      <p className="sub">Changes to platform settings, brand assets and super-admin access, plus workspace deletions and account erasures.</p>
      <div className="card">
        <table><thead><tr><th>Time</th><th>Event</th><th>By</th><th>Details</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td style={{ whiteSpace: "nowrap" }}>{new Date(r.createdAt).toLocaleString()}</td><td><code>{r.action}</code></td><td>{r.actorEmail ?? "system"}</td>
            <td className="mono" style={{ color: "var(--muted)", maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis" }}>{r.targetId ? `${r.targetId} ` : ""}{Object.keys(r.metadata ?? {}).length ? JSON.stringify(r.metadata) : ""}</td></tr>)}
        </tbody></table>
      </div>
    </>
  );
}
