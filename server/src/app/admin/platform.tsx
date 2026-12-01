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
          <tr><td>Email delivery</td><td>{d.email.primary ? <><span className="pill">{d.email.primary}</span> <span style={{ color: "var(--muted)" }}>{d.email.providers} provider{d.email.providers === 1 ? "" : "s"} · last 24 h: {d.email.last24h.sent} sent, {d.email.last24h.failed} failed, {d.email.last24h.failover} via fallback</span></> : <span className="pill">log only — no provider</span>}</td></tr>
          <tr><td>Integrations</td><td><span className="pill">{d.integrations.enabled} of {d.integrations.connections} connections on</span></td></tr>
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
const Tabs = ({ tabs, cur, set }: { tabs: [string, string][]; cur: string; set: (t: string) => void }) => (
  <div className="row" style={{ gap: 4, borderBottom: "1px solid var(--line)", marginBottom: 16 }}>
    {tabs.map(([k, l]) => (
      <button key={k} className="btn" onClick={() => set(k)}
        style={{ border: 0, borderRadius: 0, background: "transparent", borderBottom: `2px solid ${cur === k ? "var(--accent, #4F46E5)" : "transparent"}`, fontWeight: cur === k ? 600 : 400 }}>{l}</button>
    ))}
  </div>
);
const when = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—");

export function EmailSettings({ say, me }: { say: Say; me: string }) {
  const [tab, setTab] = useState("providers");
  return (
    <>
      <h1>Email</h1>
      <p className="sub">Add as many SMTP servers or email webhooks as you need, choose which one each part of the product sends through (with a fallback), and edit every email the platform sends.</p>
      <Tabs cur={tab} set={setTab} tabs={[["providers", "Providers"], ["routing", "Routing"], ["templates", "Templates"], ["log", "Delivery log"]]} />
      {tab === "providers" && <EmailProviders say={say} me={me} />}
      {tab === "routing" && <EmailRouting say={say} />}
      {tab === "templates" && <EmailTemplates say={say} me={me} />}
      {tab === "log" && <EmailLog say={say} />}
    </>
  );
}

const BLANK_PROVIDER = { id: "", name: "", type: "smtp", enabled: true, isDefault: false, config: { host: "", port: 587, security: "starttls", user: "", fromName: "", fromEmail: "", replyTo: "", webhookUrl: "" }, hasPassword: false, hasToken: false };

function EmailProviders({ say, me }: { say: Say; me: string }) {
  const [list, setList] = useState<Any[] | null>(null);
  const [edit, setEdit] = useState<Any | null>(null);
  const [pw, setPw] = useState("");
  const [tok, setTok] = useState("");
  const [to, setTo] = useState(me);
  const [busy, setBusy] = useState("");
  const load = () => call<Any[]>("/api/platform/email/providers").then(setList).catch((e) => say(msg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  if (!list) return null;
  const setC = (k: string, val: unknown) => setEdit({ ...edit, config: { ...edit!.config, [k]: val } });
  const saveEdit = async () => {
    const payload = { name: edit!.name, type: edit!.type, enabled: edit!.enabled, isDefault: edit!.isDefault, config: edit!.config,
      secrets: { ...(pw ? { password: pw } : {}), ...(tok ? { token: tok } : {}) } };
    try {
      await call(edit!.id ? `/api/platform/email/providers/${edit!.id}` : "/api/platform/email/providers", { method: edit!.id ? "PATCH" : "POST", json: payload });
      say("Provider saved"); setEdit(null); setPw(""); setTok(""); load();
    } catch (e) { say(msg(e), true); }
  };
  const patch = async (p: Any, json: Any) => { try { await call(`/api/platform/email/providers/${p.id}`, { method: "PATCH", json }); load(); } catch (e) { say(msg(e), true); } };
  const remove = async (p: Any) => {
    if (!confirm(`Delete the provider “${p.name}”? Modules routed to it will use the default provider.`)) return;
    try { await call(`/api/platform/email/providers/${p.id}`, { method: "DELETE" }); say("Provider deleted"); load(); } catch (e) { say(msg(e), true); }
  };
  const test = async (p: Any) => {
    setBusy(p.id);
    try {
      const r = await call<Any>(`/api/platform/email/providers/${p.id}/test`, { method: "POST", json: { to } });
      say(r.delivered ? `Test email sent to ${to} via ${p.name}` : `${p.name} failed: ${r.error}`, !r.delivered);
    } catch (e) { say(msg(e), true); }
    setBusy(""); load();
  };

  if (edit) {
    const c = edit.config;
    return (
      <div className="card">
        <h2>{edit.id ? `Edit ${edit.name}` : "Add email provider"}</h2>
        <div className="grid2">
          <Field label="Name" hint="For your reference, e.g. “Amazon SES – transactional”."><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Type">
            <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
              <option value="smtp">SMTP server</option><option value="webhook">Webhook (JSON POST)</option>
            </select>
          </Field>
          <Field label="From name" hint="Blank = product name."><input value={c.fromName} onChange={(e) => setC("fromName", e.target.value)} /></Field>
          <Field label="From email address"><input type="email" value={c.fromEmail} onChange={(e) => setC("fromEmail", e.target.value)} placeholder="no-reply@yourcompany.com" /></Field>
          <Field label="Reply-to (optional)"><input type="email" value={c.replyTo} onChange={(e) => setC("replyTo", e.target.value)} /></Field>
          <div />
          {edit.type === "smtp" ? (<>
            <Field label="Host" hint="Amazon SES, SendGrid, Postmark, Mailgun, Microsoft 365, Google Workspace or your own server."><input value={c.host} onChange={(e) => setC("host", e.target.value)} placeholder="smtp.example.com" /></Field>
            <Field label="Port"><input type="number" value={c.port} onChange={(e) => setC("port", Number(e.target.value))} /></Field>
            <Field label="Security">
              <select value={c.security} onChange={(e) => setC("security", e.target.value)}>
                <option value="starttls">STARTTLS (port 587)</option><option value="tls">TLS (port 465)</option><option value="none">None (internal relays only)</option>
              </select>
            </Field>
            <Field label="Username"><input value={c.user} onChange={(e) => setC("user", e.target.value)} autoComplete="off" /></Field>
            <Secret label="Password / API key" has={edit.hasPassword} value={pw} onChange={setPw} />
          </>) : (<>
            <Field label="Webhook URL" hint="Receives { to, from, subject, text, html } as JSON."><input value={c.webhookUrl} onChange={(e) => setC("webhookUrl", e.target.value)} placeholder="https://" /></Field>
            <Secret label="Bearer token (optional)" has={edit.hasToken} value={tok} onChange={setTok} />
          </>)}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} /> Enabled</label>
          <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={edit.isDefault} disabled={edit.id && edit.isDefault && list.find((p) => p.id === edit.id)?.isDefault}
            onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> Default provider</label>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={() => { setEdit(null); setPw(""); setTok(""); }}>Cancel</button>
          <button className="btn pri" onClick={saveEdit}>Save provider</button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Providers</h2>
          <button className="btn pri" onClick={() => setEdit(structuredClone(BLANK_PROVIDER))}>Add provider</button>
        </div>
        {list.length === 0 ? (
          <p className="sub" style={{ marginBottom: 0 }}>No providers yet — emails are only written to the server log{" "}(or sent to <code>MAIL_WEBHOOK_URL</code> if set). Add an SMTP server to start sending.</p>
        ) : (
          <table><thead><tr><th>Name</th><th>Type</th><th>From</th><th>Last test</th><th /></tr></thead><tbody>
            {list.map((p) => (
              <tr key={p.id} style={{ opacity: p.enabled ? 1 : 0.55 }}>
                <td><strong>{p.name}</strong> {p.isDefault && <span className="pill">default</span>} {!p.enabled && <span className="pill">disabled</span>}</td>
                <td>{p.type === "smtp" ? `SMTP · ${p.config.host}:${p.config.port}` : "Webhook"}</td>
                <td>{p.config.fromEmail || "—"}</td>
                <td>{p.lastTestAt ? (p.lastTestOk ? <span className="pill ok">ok · {when(p.lastTestAt)}</span> : <span className="pill err" title={p.lastError ?? ""}>failed · {when(p.lastTestAt)}</span>) : "—"}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn" disabled={busy === p.id} onClick={() => test(p)}>{busy === p.id ? "Sending…" : "Send test"}</button>{" "}
                  {!p.isDefault && <><button className="btn" onClick={() => patch(p, { isDefault: true })}>Make default</button>{" "}</>}
                  <button className="btn" onClick={() => setEdit(structuredClone(p))}>Edit</button>{" "}
                  <button className="btn dan" onClick={() => remove(p)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
      {list.length > 0 && (
        <div className="card row">
          <span style={{ color: "var(--muted)" }}>Send tests to</span>
          <input type="email" value={to} onChange={(e) => setTo(e.target.value)} style={{ maxWidth: 280 }} />
        </div>
      )}
    </>
  );
}

function EmailRouting({ say }: { say: Say }) {
  const [routes, setRoutes] = useState<Any[] | null>(null);
  const [providers, setProviders] = useState<Any[]>([]);
  useEffect(() => {
    Promise.all([call<Any[]>("/api/platform/email/routes"), call<Any[]>("/api/platform/email/providers")])
      .then(([r, p]) => { setRoutes(r); setProviders(p); }).catch((e) => say(msg(e), true));
  }, []); // eslint-disable-line
  if (!routes) return null;
  const def = providers.find((p) => p.isDefault);
  const set = (i: number, k: string, v: string) => setRoutes(routes.map((r, j) => (j === i ? { ...r, [k]: v || null } : r)));
  const save = async () => {
    try {
      setRoutes(await call<Any[]>("/api/platform/email/routes", { method: "PUT", json: routes.map(({ module, providerId, fallbackId }) => ({ module, providerId, fallbackId })) }));
      say("Routing saved");
    } catch (e) { say(msg(e), true); }
  };
  const opts = providers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.enabled ? "" : " (disabled)"}</option>);
  return (
    <div className="card">
      <h2>Routing by module</h2>
      <p className="sub">Each module sends through its provider; if that fails, the fallback is tried. Failovers are marked in the delivery log.</p>
      {providers.length === 0 && <div className="note">Add a provider first (Providers tab).</div>}
      <table><thead><tr><th>Module</th><th>Provider</th><th>Fallback</th></tr></thead><tbody>
        {routes.map((r, i) => (
          <tr key={r.module}>
            <td><strong>{r.label}</strong><div style={{ color: "var(--muted)", fontSize: 12 }}>{r.description}</div></td>
            <td><select value={r.providerId ?? ""} onChange={(e) => set(i, "providerId", e.target.value)}><option value="">Default{def ? ` (${def.name})` : ""}</option>{opts}</select></td>
            <td><select value={r.fallbackId ?? ""} onChange={(e) => set(i, "fallbackId", e.target.value)}><option value="">No fallback</option>{opts}</select></td>
          </tr>
        ))}
      </tbody></table>
      <p><button className="btn pri" onClick={save} disabled={!providers.length}>Save routing</button></p>
    </div>
  );
}

function EmailTemplates({ say, me }: { say: Say; me: string }) {
  const [data, setData] = useState<Any | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const load = () => call("/api/platform/email/templates").then(setData).catch((e) => say(msg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  if (!data) return null;
  if (key) return <TemplateEditor k={key} say={say} me={me} close={() => { setKey(null); load(); }} />;
  const groups = [...Object.entries(data.modules as Any), ["layout", { label: "Layout", description: "Shared frame around every email" }]] as [string, Any][];
  return (
    <>
      {groups.map(([m, info]) => {
        const items = data.templates.filter((t: Any) => (m === "layout" ? t.key === "layout.base" : t.module === m && t.key !== "layout.base"));
        if (!items.length) return null;
        return (
          <div className="card" key={m}>
            <h2 style={{ marginBottom: 2 }}>{info.label}</h2>
            <p className="sub">{info.description}</p>
            <table><tbody>{items.map((t: Any) => (
              <tr key={t.key}>
                <td><strong>{t.name}</strong><div style={{ color: "var(--muted)", fontSize: 12 }}>{t.description}</div></td>
                <td style={{ whiteSpace: "nowrap" }}>{t.customized ? <span className="pill">customized · v{t.version}</span> : <span className="pill">default</span>}{" "}{!t.enabled && <span className="pill err">off</span>}</td>
                <td style={{ textAlign: "right" }}><button className="btn" onClick={() => setKey(t.key)}>Edit</button></td>
              </tr>
            ))}</tbody></table>
          </div>
        );
      })}
    </>
  );
}

function TemplateEditor({ k, say, me, close }: { k: string; say: Say; me: string; close: () => void }) {
  const [t, setT] = useState<Any | null>(null);
  const [view, setView] = useState<"html" | "text">("html");
  const [preview, setPreview] = useState<Any | null>(null);
  const [to, setTo] = useState(me);
  useEffect(() => { call(`/api/platform/email/templates/${k}`).then(setT).catch((e) => say(msg(e), true)); }, [k]); // eslint-disable-line
  useEffect(() => {
    if (!t) return;
    const h = setTimeout(() => call(`/api/platform/email/templates/${k}/preview`, { method: "POST", json: { subject: t.subject, html: t.html, text: t.text } }).then(setPreview).catch(() => {}), 350);
    return () => clearTimeout(h);
  }, [t?.subject, t?.html, t?.text]); // eslint-disable-line
  if (!t) return null;
  const isLayout = k === "layout.base";
  const save = async () => {
    try {
      const r = await call<Any>(`/api/platform/email/templates/${k}`, { method: "PUT", json: { subject: t.subject, html: t.html, text: t.text, enabled: t.enabled } });
      say(r.unknownVariables?.length ? `Saved — note: unknown variables ${r.unknownVariables.join(", ")} will be blank` : "Template saved", !!r.unknownVariables?.length);
      setT({ ...t, customized: true });
    } catch (e) { say(msg(e), true); }
  };
  const reset = async () => {
    if (!confirm("Discard your changes and restore the built-in template?")) return;
    await call(`/api/platform/email/templates/${k}`, { method: "DELETE" });
    setT({ ...t, ...t.defaults, enabled: true, customized: false });
    say("Template restored to default");
  };
  const test = async () => {
    try {
      const r = await call<Any>(`/api/platform/email/templates/${k}/test`, { method: "POST", json: { to } });
      say(r.delivered ? `Sent to ${to} via ${r.provider}${r.failover ? " (fallback)" : ""}` : r.status === "logged" ? "No provider configured — written to the server log" : r.status === "skipped" ? "This template is turned off" : `Failed: ${r.error}`, r.status === "failed");
    } catch (e) { say(msg(e), true); }
  };
  const vars = [...t.variables, ...t.brandVariables];
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={close}>← All templates</button>
        <h2 style={{ margin: 0 }}>{t.name}</h2>
        {t.customized ? <span className="pill">customized</span> : <span className="pill">default</span>}
      </div>
      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <p className="sub">{t.description}</p>
          {!isLayout && <Field label="Subject"><input value={t.subject} onChange={(e) => setT({ ...t, subject: e.target.value })} /></Field>}
          <div className="row" style={{ margin: "12px 0 4px" }}>
            <button className={`btn ${view === "html" ? "pri" : ""}`} onClick={() => setView("html")}>HTML</button>
            <button className={`btn ${view === "text" ? "pri" : ""}`} onClick={() => setView("text")}>Plain text</button>
          </div>
          <textarea value={view === "html" ? t.html : t.text} onChange={(e) => setT({ ...t, [view]: e.target.value })} spellCheck={false}
            style={{ width: "100%", minHeight: 320, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }} />
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer" }}>Variables</summary>
            <table><tbody>{vars.map((v: Any) => <tr key={v.name}><td><code>{`{{${v.name}}}`}</code></td><td style={{ color: "var(--muted)" }}>{v.description}</td></tr>)}</tbody></table>
            <p style={{ fontSize: 12, color: "var(--muted)" }}>Use <code>{"{{#if name}}…{{else}}…{{/if}}"}</code> for optional parts. Values are HTML-escaped; <code>{"{{{content}}}"}</code> (triple braces) inserts raw HTML and is meant for the layout.</p>
          </details>
          <div className="row" style={{ marginTop: 12 }}>
            {!isLayout && <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={t.enabled} onChange={(e) => setT({ ...t, enabled: e.target.checked })} /> Send this email</label>}
            <span style={{ flex: 1 }} />
            {t.customized && <button className="btn" onClick={reset}>Reset to default</button>}
            <button className="btn pri" onClick={save}>Save template</button>
          </div>
        </div>
        <div className="card" style={{ marginBottom: 0 }}>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Preview with sample data</div>
          {preview && <>
            {!isLayout && <div style={{ fontWeight: 600, margin: "6px 0 10px" }}>{preview.subject}</div>}
            {view === "html"
              ? <iframe title="Email preview" sandbox="" srcDoc={preview.html} style={{ width: "100%", height: 480, border: "1px solid var(--line)", borderRadius: 8, background: "#fff" }} />
              : <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, border: "1px solid var(--line)", borderRadius: 8, padding: 12 }}>{preview.text}</pre>}
          </>}
          {!isLayout && (
            <div className="row" style={{ marginTop: 10 }}>
              <input type="email" value={to} onChange={(e) => setTo(e.target.value)} />
              <button className="btn" onClick={test}>Send test</button>
            </div>
          )}
          {!isLayout && <p style={{ fontSize: 12, color: "var(--muted)", marginBottom: 0 }}>The test uses the saved version and this module's routing.</p>}
        </div>
      </div>
    </>
  );
}

function EmailLog({ say }: { say: Say }) {
  const [items, setItems] = useState<Any[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [f, setF] = useState({ status: "", module: "", q: "" });
  const load = async (before?: number) => {
    const qs = new URLSearchParams(Object.entries({ ...f, ...(before ? { before: String(before) } : {}) }).filter(([, v]) => v) as [string, string][]);
    try {
      const r = await call<Any>(`/api/platform/email/log?${qs}`);
      setItems(before ? [...items, ...r.items] : r.items); setNext(r.next);
    } catch (e) { say(msg(e), true); }
  };
  useEffect(() => { load(); }, [f.status, f.module]); // eslint-disable-line
  const color: Record<string, string> = { sent: "ok", failed: "err", logged: "", skipped: "" };
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} style={{ maxWidth: 150 }}><option value="">All statuses</option>{["sent", "failed", "logged", "skipped"].map((s) => <option key={s}>{s}</option>)}</select>
        <select value={f.module} onChange={(e) => setF({ ...f, module: e.target.value })} style={{ maxWidth: 170 }}><option value="">All modules</option>{["auth", "security", "invitations", "notifications", "system"].map((s) => <option key={s}>{s}</option>)}</select>
        <input placeholder="Recipient or subject" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} onKeyDown={(e) => e.key === "Enter" && load()} />
        <button className="btn" onClick={() => load()}>Search</button>
      </div>
      {items.length === 0 ? <p className="sub">No emails yet.</p> : (
        <table><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Module</th><th>Provider</th><th>Status</th></tr></thead><tbody>
          {items.map((x) => (
            <tr key={x.id}>
              <td style={{ whiteSpace: "nowrap" }}>{when(x.createdAt)}</td><td>{x.recipient}</td><td>{x.subject}</td><td><code>{x.module}</code></td>
              <td>{x.provider ?? "—"}{x.failover && <> <span className="pill">fallback</span></>}</td>
              <td><span className={`pill ${color[x.status]}`} title={x.error ?? ""}>{x.status}</span></td>
            </tr>
          ))}
        </tbody></table>
      )}
      {next && <p><button className="btn" onClick={() => load(next)}>Load more</button></p>}
    </div>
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
const CONN_TYPES: Record<string, { label: string; urlLabel: string; hint: string }> = {
  slack: { label: "Slack", urlLabel: "Incoming webhook URL", hint: "Slack → Apps → Incoming Webhooks → Add to channel." },
  teams: { label: "Microsoft Teams", urlLabel: "Incoming webhook URL", hint: "Teams channel → Workflows (or Connectors) → Incoming webhook." },
  discord: { label: "Discord", urlLabel: "Webhook URL", hint: "Discord channel → Edit → Integrations → Webhooks." },
  telegram: { label: "Telegram", urlLabel: "", hint: "Posts through the platform's Telegram bot (set up above). Add the bot to the group or channel (as an admin for channels), then send /chatid there to get the chat ID." },
  webhook: { label: "Webhook (JSON)", urlLabel: "Endpoint URL", hint: "JSON POST per event, signed with X-Signature: sha256=HMAC(secret, body); X-Delivery is an idempotency id." },
};

export function Integrations({ say }: { say: Say }) {
  const { v, setV, save } = useSettings("integrations", say);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [workspaces, setWorkspaces] = useState<Any[]>([]);
  const [adding, setAdding] = useState("slack");
  useEffect(() => { call<Any>("/api/platform/workspaces").then((r) => setWorkspaces(r.workspaces ?? [])).catch(() => {}); }, []);
  if (!v) return null;
  const conns: Any[] = v.connections;
  const setConn = (i: number, k: string, val: unknown) => setV({ ...v, connections: conns.map((c, j) => (j === i ? { ...c, [k]: val } : c)) });
  const doSave = async () => {
    const sec: Any = {};
    for (const [k, s] of Object.entries(secrets)) if (s) sec[k] = s;
    if (await save({ telegram: v.telegram, connections: conns }, sec)) {
      setSecrets({});
      if (sec.telegramBotToken) testBot(true);
    }
  };
  const tgSet = (k: string, val: unknown) => setV({ ...v, telegram: { ...v.telegram, [k]: val } });
  const testBot = async (quiet = false) => {
    try {
      const r = await call<Any>("/api/platform/telegram/test", { method: "POST", json: {} });
      if (r.ok) {
        setV((cur: Any) => ({ ...cur, telegram: { ...cur.telegram, username: r.username } }));
        say(`Connected to @${r.username}${r.webhookRemoved ? " (removed an old webhook so the portal can receive messages)" : ""}`);
      } else say(`Telegram: ${r.error}`, true);
    } catch (e) { if (!quiet) say(msg(e), true); }
  };
  const test = async (id: string) => {
    try {
      const r = await call<Any>("/api/platform/integrations/test", { method: "POST", json: { target: id } });
      say(r.ok ? "Test delivered" : `Failed: ${r.results?.[0]?.error ?? "no response"}`, !r.ok);
    } catch (e) { say(msg(e), true); }
  };
  const add = () => {
    const id = `${adding}-${Math.random().toString(36).slice(2, 7)}`;
    setV({ ...v, connections: [...conns, { id, type: adding, name: CONN_TYPES[adding].label, enabled: true, events: adding === "webhook" ? ["*"] : ["task.completed", "project.created", "comment.created"], workspaces: [], url: "", chatId: "", threadId: "" }] });
  };
  const evToggle = (list: string[], e: string) => (list.includes(e) ? list.filter((x) => x !== e) : [...list.filter((x) => x !== "*"), e]);
  return (
    <>
      <h1>Integrations</h1>
      <p className="sub">Send activity to chat tools and other systems. Add as many connections as you need, each with its own events and workspaces. Private projects are never broadcast; URLs and signing secrets are stored encrypted.</p>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Telegram bot</h2>
          {v.telegram.username && <span className="pill ok">@{v.telegram.username}</span>}
        </div>
        <p className="sub" style={{ marginTop: 0 }}>One bot for the whole platform. It sends people their own notifications (each user connects Telegram in Settings → Notifications) and posts to Telegram groups or channels you add below. Create it with <b>@BotFather</b> (<code>/newbot</code>) and paste the token here. Messages to the bot are fetched by the worker, so no public URL is needed.</p>
        <div className="grid2">
          <Secret label="Bot token" has={!!v.hasTelegramBotToken} value={secrets.telegramBotToken ?? ""} onChange={(s) => setSecrets({ ...secrets, telegramBotToken: s })} />
          <Field label="Bot API server (optional)" hint="Blank = api.telegram.org. Only for a self-hosted Telegram Bot API server.">
            <input value={v.telegram.apiUrl} onChange={(e) => tgSet("apiUrl", e.target.value)} placeholder="https://api.telegram.org" />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={v.telegram.enabled} onChange={(e) => tgSet("enabled", e.target.checked)} /> Let people get their notifications on Telegram</label>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={() => testBot()} disabled={!v.hasTelegramBotToken}>Test bot</button>
        </div>
      </div>
      <div className="card row">
        <select value={adding} onChange={(e) => setAdding(e.target.value)} style={{ maxWidth: 220 }}>
          {Object.entries(CONN_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select>
        <button className="btn" onClick={add}>Add connection</button>
        <span style={{ flex: 1 }} />
        <button className="btn pri" onClick={doSave}>Save integrations</button>
      </div>
      {conns.length === 0 && <p className="sub">No connections yet.</p>}
      {conns.map((c, i) => {
        const T = CONN_TYPES[c.type];
        const urlKey = `conn:${c.id}:url`, secKey = `conn:${c.id}:secret`;
        const saved = v[`hasUrl:${c.id}`] !== undefined || v[`hasSecret:${c.id}`] !== undefined;
        return (
          <div className="card" key={c.id} style={{ opacity: c.enabled ? 1 : 0.7 }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>{c.name} <span className="pill">{T.label}</span></h2>
              <label className="toggle" style={{ margin: 0 }}><input type="checkbox" checked={c.enabled} onChange={(e) => setConn(i, "enabled", e.target.checked)} /> Enabled</label>
            </div>
            <p className="sub" style={{ marginTop: 0 }}>{T.hint}</p>
            <div className="grid2">
              <Field label="Name"><input value={c.name} onChange={(e) => setConn(i, "name", e.target.value)} /></Field>
              {c.type === "telegram" ? (<>
                <Field label="Chat ID" hint="e.g. -1001234567890 or @yourchannel"><input value={c.chatId} onChange={(e) => setConn(i, "chatId", e.target.value.trim())} /></Field>
                <Field label="Topic ID (optional)" hint="For forum groups: post into one topic."><input value={c.threadId} onChange={(e) => setConn(i, "threadId", e.target.value.trim())} /></Field>
              </>) : c.type === "webhook"
                ? <Field label={T.urlLabel}><input value={c.url} onChange={(e) => setConn(i, "url", e.target.value)} placeholder="https://" /></Field>
                : <Secret label={T.urlLabel} has={!!v[`hasUrl:${c.id}`]} value={secrets[urlKey] ?? ""} onChange={(s) => setSecrets({ ...secrets, [urlKey]: s })} />}
              {c.type === "webhook" && <Secret label="Signing secret" has={!!v[`hasSecret:${c.id}`]} value={secrets[secKey] ?? ""} onChange={(s) => setSecrets({ ...secrets, [secKey]: s })} />}
              <Field label="Events">
                <div><label className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={c.events.includes("*")} onChange={(e) => setConn(i, "events", e.target.checked ? ["*"] : ["task.completed"])} /> All events</label>
                  {!c.events.includes("*") && EVENTS.map((e) => <label key={e} className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={c.events.includes(e)} onChange={() => setConn(i, "events", evToggle(c.events, e))} /> <code>{e}</code></label>)}</div>
              </Field>
              <Field label="Workspaces" hint="None selected = every workspace.">
                <div style={{ maxHeight: 160, overflow: "auto" }}>{workspaces.length === 0 ? <span style={{ color: "var(--muted)" }}>All workspaces</span> : workspaces.map((w) => (
                  <label key={w.id} className="toggle" style={{ padding: "2px 0" }}><input type="checkbox" checked={c.workspaces.includes(w.id)}
                    onChange={() => setConn(i, "workspaces", c.workspaces.includes(w.id) ? c.workspaces.filter((x: string) => x !== w.id) : [...c.workspaces, w.id])} /> {w.name}</label>
                ))}</div>
              </Field>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span style={{ flex: 1 }} />
              <button className="btn" onClick={() => test(c.id)} disabled={!saved} title={saved ? "" : "Save first"}>Send test</button>
              <button className="btn dan" onClick={() => setV({ ...v, connections: conns.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          </div>
        );
      })}
      {conns.length > 0 && <p><button className="btn pri" onClick={doSave}>Save integrations</button></p>}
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
