"use client";
/* Enterprise admin console (same-origin, uses the session cookie). Branding comes from /api/branding. */
import { useCallback, useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import { Branding, EmailSettings, GeneralSettings, Integrations, PlatformAudit, PlatformOverview, PlatformUsers, StorageSettings } from "./platform";

type Ws = { id: string; name: string; role: string };
type Me = { user: { id: string; name: string; email: string; isSuperAdmin?: boolean }; workspaces: Ws[] };
type Brand = { productName: string; companyName: string; copyright: string; primaryColor: string; logoUrl: string; faviconUrl: string };
type Tab = "security" | "account" | "sso" | "scim" | "policies" | "audit" | "data" | "p-overview" | "p-branding" | "p-email" | "p-storage" | "p-integrations" | "p-general" | "p-users" | "p-audit";

function useApi(ws: string | null) {
  return useCallback(
    async <T,>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> => {
      const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
      if (ws) headers["x-workspace-id"] = ws;
      if (init.json !== undefined) headers["content-type"] = "application/json";
      const res = await fetch(path, { ...init, headers, credentials: "include", body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
      if (res.status === 204) return null as T;
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.details?.[0]?.message ?? data?.error?.message ?? `Request failed (${res.status})`);
      return data as T;
    },
    [ws],
  );
}

export default function Console() {
  const [me, setMe] = useState<Me | null>(null);
  const [authErr, setAuthErr] = useState(false);
  const [ws, setWs] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("security");
  const [brand, setBrand] = useState<Brand | null>(null);
  const loadBrand = () =>
    fetch("/api/branding", { cache: "no-store" }).then((r) => r.json()).then((b: Brand) => {
      setBrand(b);
      document.title = `Admin · ${b.productName}`;
      document.documentElement.style.setProperty("--accent", b.primaryColor);
      let link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
      if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
      link.href = b.faviconUrl;
    }).catch(() => {});
  useEffect(() => { loadBrand(); }, []);
  const say = (t: string, err = false) => void (err ? toast.error(t, { duration: 7000 }) : toast.success(t));

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const d = (await r.json()) as Me;
        setMe(d);
        const saved = localStorage.getItem("gr8r.ws");
        setWs(d.workspaces.find((w) => w.id === saved)?.id ?? d.workspaces[0]?.id ?? null);
        const t = new URLSearchParams(location.search).get("tab") as Tab | null;
        if (t) setTab(t);
      })
      .catch(() => setAuthErr(true));
  }, []);

  if (authErr)
    return (
      <div style={{ padding: 60, textAlign: "center" }}>
        <h1>Sign in required</h1>
        <p className="sub">Sign in to {brand?.productName ?? "the app"} first, then come back to the admin console.</p>
        <a className="btn pri" href="/#login">Go to sign in</a>
      </div>
    );
  if (!me) return <div style={{ padding: 60 }}>Loading…</div>;

  const role = me.workspaces.find((w) => w.id === ws)?.role ?? "member";
  const admin = role === "owner" || role === "admin";
  const items: [Tab, string, boolean][] = [
    ["security", "Two-factor authentication", true],
    ["account", "Privacy & account", true],
    ["sso", "Single sign-on", admin],
    ["scim", "User provisioning (SCIM)", admin],
    ["policies", "Security & retention", admin],
    ["audit", "Audit log", admin],
    ["data", "Workspace export", admin],
  ];
  const props = { ws, say, role, me };

  return (
    <div className="adm">
      <aside>
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {brand ? <img src={brand.logoUrl} alt={brand.productName} style={{ maxHeight: 28, maxWidth: 190 }} /> : <i />}
        </div>
        {me.workspaces.length > 0 && (
          <select value={ws ?? ""} onChange={(e) => { setWs(e.target.value); localStorage.setItem("gr8r.ws", e.target.value); }} style={{ marginBottom: 8 }}>
            {me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name} · {w.role}</option>)}
          </select>
        )}
        <nav>
          <div className="sec">You</div>
          {items.slice(0, 2).map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
          {admin && <div className="sec">Workspace admin</div>}
          {items.slice(2).filter((i) => i[2]).map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
          {me.user.isSuperAdmin && (
            <>
              <div className="sec">Platform · super admin</div>
              {([["p-overview", "Overview"], ["p-branding", "Branding"], ["p-email", "Email (SMTP)"], ["p-storage", "File storage"], ["p-integrations", "Integrations"],
                ["p-general", "Sign-up & access"], ["p-users", "Users & super admins"], ["p-audit", "Platform audit log"]] as [Tab, string][]).map(([k, l]) => (
                <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
              ))}
            </>
          )}
          <div className="sec" />
          <button onClick={() => (location.href = "/")}>← Back to the app</button>
        </nav>
      </aside>
      <main key={ws ?? "none"}>
        {tab === "security" && <TwoFactor {...props} />}
        {tab === "account" && <Account {...props} />}
        {tab === "sso" && admin && <Sso {...props} />}
        {tab === "scim" && admin && <Scim {...props} />}
        {tab === "policies" && admin && <PoliciesTab {...props} />}
        {tab === "audit" && admin && <Audit {...props} />}
        {tab === "data" && admin && <DataTab {...props} />}
        {me.user.isSuperAdmin && (
          <>
            {tab === "p-overview" && <PlatformOverview say={say} />}
            {tab === "p-branding" && <Branding say={say} onChange={loadBrand} />}
            {tab === "p-email" && <EmailSettings say={say} me={me.user.email} />}
            {tab === "p-storage" && <StorageSettings say={say} />}
            {tab === "p-integrations" && <Integrations say={say} />}
            {tab === "p-general" && <GeneralSettings say={say} />}
            {tab === "p-users" && <PlatformUsers say={say} meId={me.user.id} />}
            {tab === "p-audit" && <PlatformAudit say={say} />}
          </>
        )}
        {brand && <p style={{ color: "var(--muted)", fontSize: 12, marginTop: 32 }}>{brand.copyright}</p>}
      </main>
      <Toaster position="bottom-right" theme="system" closeButton richColors visibleToasts={4} className="adm-toaster" />
    </div>
  );
}

type P = { ws: string | null; say: (t: string, err?: boolean) => void; role: string; me: Me };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/* ------------------------------------------------------------------ 2FA */
function TwoFactor({ ws, say }: P) {
  const api = useApi(ws);
  const [st, setSt] = useState<{ enabled: boolean; recoveryCodesLeft: number; requiredBy: { name: string }[] } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const load = () => api<typeof st>("/api/auth/2fa").then(setSt).catch((e) => say(errMsg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const start = async () => { try { setSetup(await api("/api/auth/2fa/setup", { method: "POST", json: {} })); } catch (e) { say(errMsg(e), true); } };
  const enable = async () => {
    try {
      const r = await api<{ recoveryCodes: string[] }>("/api/auth/2fa/enable", { method: "POST", json: { code } });
      setCodes(r.recoveryCodes); setSetup(null); setCode(""); load(); say("Two-factor authentication is on");
    } catch (e) { say(errMsg(e), true); }
  };
  const disable = async () => {
    try { await api("/api/auth/2fa/disable", { method: "POST", json: { code } }); setCode(""); load(); say("Two-factor authentication is off"); }
    catch (e) { say(errMsg(e), true); }
  };
  const regen = async () => {
    try { const r = await api<{ recoveryCodes: string[] }>("/api/auth/2fa/recovery-codes", { method: "POST", json: { code } }); setCodes(r.recoveryCodes); setCode(""); load(); }
    catch (e) { say(errMsg(e), true); }
  };
  if (!st) return null;
  return (
    <>
      <h1>Two-factor authentication</h1>
      <p className="sub">Protect your account with a code from an authenticator app (1Password, Google Authenticator, Microsoft Authenticator, Authy).</p>
      {st.requiredBy.length > 0 && !st.enabled && <div className="note">Required by {st.requiredBy.map((w) => w.name).join(", ")}. Set it up to keep access.</div>}
      {codes && (
        <div className="card">
          <h2>Save your recovery codes</h2>
          <p className="sub">Each code works once if you lose your phone. They won't be shown again.</p>
          <div className="codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
          <div className="row">
            <button className="btn" onClick={() => navigator.clipboard.writeText(codes.join("\n"))}>Copy</button>
            <button className="btn" onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([codes.join("\n")])); a.download = "gr8r-recovery-codes.txt"; a.click(); }}>Download</button>
            <button className="btn pri" onClick={() => setCodes(null)}>I've saved them</button>
          </div>
        </div>
      )}
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Authenticator app</h2>
          <span className={"pill " + (st.enabled ? "ok" : "")}>{st.enabled ? "On" : "Off"}</span>
        </div>
        {!st.enabled && !setup && <p><button className="btn pri" onClick={start}>Set up</button></p>}
        {setup && (
          <div className="row" style={{ alignItems: "flex-start", marginTop: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qrDataUrl} alt="QR code" width={180} height={180} style={{ background: "#fff", borderRadius: 8, padding: 6 }} />
            <div style={{ flex: 1, minWidth: 240 }}>
              <p>Scan the code, or enter this key manually:</p>
              <p><code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code></p>
              <label>6-digit code from the app</label>
              <div className="row"><input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} style={{ maxWidth: 160 }} /><button className="btn pri" onClick={enable} disabled={code.length < 6}>Turn on</button></div>
            </div>
          </div>
        )}
        {st.enabled && (
          <>
            <p className="sub" style={{ margin: "8px 0" }}>{st.recoveryCodesLeft} recovery codes left.</p>
            <label>Current code from your app</label>
            <div className="row">
              <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} style={{ maxWidth: 160 }} />
              <button className="btn" onClick={regen} disabled={code.length < 6}>New recovery codes</button>
              <button className="btn dan" onClick={disable} disabled={code.length < 6 || st.requiredBy.length > 0}>Turn off</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ account / GDPR */
function Account({ say, me }: P) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const del = async () => {
    try {
      const r = await fetch("/api/auth/me", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw, code: pw, confirm }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error?.message);
      location.href = "/#login";
    } catch (e) { say(errMsg(e), true); }
  };
  return (
    <>
      <h1>Privacy & account</h1>
      <p className="sub">{me.user.name} · {me.user.email}</p>
      <div className="card">
        <h2>Download your data</h2>
        <p className="sub">A JSON file with your profile, memberships, sessions, tasks, comments and security log.</p>
        <a className="btn" href="/api/me/export">Download my data</a>
      </div>
      <div className="card">
        <h2>Delete your account</h2>
        <p className="sub">Removes your personal data permanently. Tasks and comments you wrote in shared workspaces stay, shown as “Deleted user”. Transfer ownership of workspaces with other members first.</p>
        <div className="grid2">
          <div><label>Password (or a 2FA code)</label><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <div><label>Type DELETE to confirm</label><input value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
        </div>
        <p><button className="btn dan" disabled={confirm !== "DELETE" || !pw} onClick={del}>Delete my account</button></p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ SSO */
type Conn = {
  id: string; type: "oidc" | "saml"; name: string; domains: string[]; enabled: boolean; enforce: boolean; jit: boolean; defaultRole: string;
  oidcIssuer?: string; oidcClientId?: string; hasClientSecret?: boolean; samlEntryPoint?: string; samlIdpIssuer?: string; samlIdpCert?: string;
  serviceProvider: Record<string, string>; loginUrl: string;
};
function Sso({ ws, say }: P) {
  const api = useApi(ws);
  const [list, setList] = useState<Conn[]>([]);
  const [edit, setEdit] = useState<Partial<Conn> & { oidcClientSecret?: string; domainsText?: string } | null>(null);
  const load = () => api<{ connections: Conn[] }>("/api/admin/sso").then((d) => setList(d.connections)).catch((e) => say(errMsg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const save = async () => {
    if (!edit) return;
    const { id, serviceProvider: _sp, loginUrl: _l, hasClientSecret: _h, domainsText, ...rest } = edit as Conn & { domainsText?: string; oidcClientSecret?: string };
    const payload: Record<string, unknown> = { ...rest, domains: (domainsText ?? "").split(/[\s,]+/).filter(Boolean) };
    for (const k of Object.keys(payload)) if (payload[k] === "" || payload[k] === null) delete payload[k];
    try {
      if (id) await api(`/api/admin/sso/${id}`, { method: "PATCH", json: payload });
      else await api("/api/admin/sso", { method: "POST", json: payload });
      setEdit(null); load(); say("SSO connection saved");
    } catch (e) { say(errMsg(e), true); }
  };
  const remove = async (id: string) => {
    if (!confirm("Delete this SSO connection? People from its domains will need passwords to sign in.")) return;
    try { await api(`/api/admin/sso/${id}`, { method: "DELETE" }); load(); } catch (e) { say(errMsg(e), true); }
  };
  const set = (k: string, v: unknown) => setEdit((e) => ({ ...e!, [k]: v }));

  return (
    <>
      <h1>Single sign-on</h1>
      <p className="sub">Route sign-ins by email domain to Okta, Microsoft Entra ID, Google Workspace, OneLogin, Auth0, Keycloak or any SAML 2.0 / OpenID Connect provider.</p>
      {!edit && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Connections</h2>
            <div className="row">
              <button className="btn" onClick={() => setEdit({ type: "oidc", enabled: true, jit: true, defaultRole: "member", domainsText: "" })}>New OIDC</button>
              <button className="btn" onClick={() => setEdit({ type: "saml", enabled: true, jit: true, defaultRole: "member", domainsText: "" })}>New SAML</button>
            </div>
          </div>
          {list.length === 0 ? <p className="sub">No connections yet.</p> : (
            <table><thead><tr><th>Name</th><th>Type</th><th>Domains</th><th>Status</th><th /></tr></thead><tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td><td>{c.type.toUpperCase()}</td><td>{c.domains.join(", ")}</td>
                  <td><span className={"pill " + (c.enabled ? "ok" : "")}>{c.enabled ? "Enabled" : "Disabled"}</span> {c.enforce && <span className="pill">Enforced</span>}</td>
                  <td style={{ textAlign: "right" }}><button className="btn" onClick={() => setEdit({ ...c, domainsText: c.domains.join(", ") })}>Edit</button> <button className="btn dan" onClick={() => remove(c.id)}>Delete</button></td>
                </tr>))}
            </tbody></table>
          )}
        </div>
      )}
      {edit && (
        <div className="card">
          <h2>{edit.id ? "Edit" : "New"} {edit.type?.toUpperCase()} connection</h2>
          {edit.serviceProvider && (
            <div className="note">
              Give your identity provider these values:
              {Object.entries(edit.serviceProvider).map(([k, v]) => <div key={k} className="copy" style={{ marginTop: 6 }}><span style={{ minWidth: 110 }}>{k}</span><input readOnly value={v} /><button className="btn" onClick={() => navigator.clipboard.writeText(v)}>Copy</button></div>)}
            </div>
          )}
          <div className="grid2">
            <div><label>Name</label><input value={edit.name ?? ""} onChange={(e) => set("name", e.target.value)} placeholder="Okta" /></div>
            <div><label>Email domains (comma-separated)</label><input value={edit.domainsText ?? ""} onChange={(e) => set("domainsText", e.target.value)} placeholder="acme.com, acme.co.uk" /></div>
            {edit.type === "oidc" ? (
              <>
                <div><label>Issuer URL</label><input value={edit.oidcIssuer ?? ""} onChange={(e) => set("oidcIssuer", e.target.value)} placeholder="https://acme.okta.com" /></div>
                <div><label>Client ID</label><input value={edit.oidcClientId ?? ""} onChange={(e) => set("oidcClientId", e.target.value)} /></div>
                <div><label>Client secret {edit.hasClientSecret && "(stored — leave blank to keep)"}</label><input type="password" value={edit.oidcClientSecret ?? ""} onChange={(e) => set("oidcClientSecret", e.target.value)} /></div>
              </>
            ) : (
              <>
                <div><label>IdP SSO URL</label><input value={edit.samlEntryPoint ?? ""} onChange={(e) => set("samlEntryPoint", e.target.value)} /></div>
                <div><label>IdP entity ID / issuer</label><input value={edit.samlIdpIssuer ?? ""} onChange={(e) => set("samlIdpIssuer", e.target.value)} /></div>
                <div style={{ gridColumn: "1 / -1" }}><label>IdP signing certificate (PEM)</label><textarea value={edit.samlIdpCert ?? ""} onChange={(e) => set("samlIdpCert", e.target.value)} /></div>
              </>
            )}
            <div><label>Role for new members</label>
              <select value={edit.defaultRole} onChange={(e) => set("defaultRole", e.target.value)}><option value="member">Member</option><option value="guest">Guest</option><option value="admin">Admin</option></select></div>
          </div>
          <div className="toggle"><input type="checkbox" checked={!!edit.enabled} onChange={(e) => set("enabled", e.target.checked)} /> Enabled</div>
          <div className="toggle"><input type="checkbox" checked={!!edit.jit} onChange={(e) => set("jit", e.target.checked)} /> Create members automatically on first sign-in (JIT)</div>
          <div className="toggle"><input type="checkbox" checked={!!edit.enforce} onChange={(e) => set("enforce", e.target.checked)} /> Require SSO for these domains (block password sign-in; the workspace owner keeps break-glass access)</div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn pri" onClick={save}>Save</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button>
            {edit.id && <a className="btn" href={edit.loginUrl} target="_blank" rel="noreferrer">Test sign-in</a>}
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ SCIM */
function Scim({ ws, say }: P) {
  const api = useApi(ws);
  const [d, setD] = useState<{ baseUrl: string; tokens: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }[] } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState("Okta");
  const load = () => api<typeof d>("/api/admin/scim-tokens").then(setD).catch((e) => say(errMsg(e), true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const create = async () => { try { const r = await api<{ token: string }>("/api/admin/scim-tokens", { method: "POST", json: { name } }); setFresh(r.token); load(); } catch (e) { say(errMsg(e), true); } };
  const revoke = async (id: string) => { if (confirm("Revoke this token? Provisioning with it stops immediately.")) { await api(`/api/admin/scim-tokens/${id}`, { method: "DELETE" }); load(); } };
  if (!d) return null;
  return (
    <>
      <h1>User provisioning (SCIM 2.0)</h1>
      <p className="sub">Let your identity provider create, update and deactivate members, and sync groups to teams automatically.</p>
      <div className="card">
        <label>SCIM base URL</label>
        <div className="copy"><input readOnly value={d.baseUrl} /><button className="btn" onClick={() => navigator.clipboard.writeText(d.baseUrl)}>Copy</button></div>
        <p className="sub" style={{ marginTop: 8, marginBottom: 0 }}>Authentication: HTTP header, Bearer token. Supported: Users (create, update, deactivate, delete), Groups → teams, filtering on userName / externalId.</p>
      </div>
      {fresh && (
        <div className="card"><h2>New token</h2><p className="sub">Copy it now — it won't be shown again.</p>
          <div className="copy"><input readOnly value={fresh} /><button className="btn" onClick={() => navigator.clipboard.writeText(fresh)}>Copy</button><button className="btn pri" onClick={() => setFresh(null)}>Done</button></div></div>
      )}
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}><input value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 240 }} /><button className="btn pri" onClick={create}>Create token</button></div>
        <table><thead><tr><th>Name</th><th>Token</th><th>Created</th><th>Last used</th><th /></tr></thead><tbody>
          {d.tokens.map((t) => (
            <tr key={t.id}><td>{t.name}</td><td className="mono">{t.prefix}…</td><td>{new Date(t.createdAt).toLocaleDateString()}</td>
              <td>{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : "Never"}</td>
              <td style={{ textAlign: "right" }}>{t.revokedAt ? <span className="pill err">Revoked</span> : <button className="btn dan" onClick={() => revoke(t.id)}>Revoke</button>}</td></tr>))}
        </tbody></table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ policies */
type Pol = { security: { require2fa: boolean; allowedEmailDomains: string[]; guestsAllowed: boolean }; retention: Record<string, number | null> };
function PoliciesTab({ ws, say, role }: P) {
  const api = useApi(ws);
  const [p, setP] = useState<Pol | null>(null);
  useEffect(() => { api<Pol>("/api/admin/settings").then(setP).catch((e) => say(errMsg(e), true)); }, []); // eslint-disable-line
  const save = async (patch: Partial<Pol>) => { try { setP(await api<Pol>("/api/admin/settings", { method: "PATCH", json: patch })); say("Saved"); } catch (e) { say(errMsg(e), true); } };
  if (!p) return null;
  const ret: [string, string][] = [["activityDays", "Activity history"], ["auditDays", "Audit log"], ["notificationsDays", "Notifications"], ["archivedPurgeDays", "Archived projects & tasks (then deleted)"], ["sessionsDays", "Expired sessions"]];
  return (
    <>
      <h1>Security & retention</h1>
      <p className="sub">Workspace-wide policies. Every change is recorded in the audit log.</p>
      <div className="card">
        <h2>Security</h2>
        <div className="toggle"><input type="checkbox" checked={p.security.require2fa} onChange={(e) => save({ security: { ...p.security, require2fa: e.target.checked } })} /> Require two-factor authentication for every member</div>
        <div className="toggle"><input type="checkbox" checked={p.security.guestsAllowed} onChange={(e) => save({ security: { ...p.security, guestsAllowed: e.target.checked } })} /> Allow guests</div>
      </div>
      <div className="card">
        <h2>Data retention {role !== "owner" && <span className="pill">Owner only</span>}</h2>
        <p className="sub">Data older than this is deleted automatically by the background worker. Leave empty to keep forever.</p>
        <table><tbody>
          {ret.map(([k, l]) => (
            <tr key={k}><td>{l}</td><td style={{ width: 200 }}>
              <div className="row"><input type="number" disabled={role !== "owner"} defaultValue={p.retention[k] ?? ""} onBlur={(e) => {
                const v = e.target.value === "" ? null : Number(e.target.value);
                if (v !== p.retention[k]) save({ retention: { ...p.retention, [k]: v } });
              }} style={{ maxWidth: 100 }} /> days</div></td></tr>))}
        </tbody></table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ audit */
type Ev = { id: number; createdAt: string; action: string; actorEmail: string | null; targetType: string | null; targetId: string | null; ip: string | null; metadata: Record<string, unknown> };
function Audit({ ws, say }: P) {
  const api = useApi(ws);
  const [rows, setRows] = useState<Ev[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [action, setAction] = useState("");
  const load = async (before?: number) => {
    try {
      const qs = new URLSearchParams({ limit: "100", ...(action ? { action } : {}), ...(before ? { before: String(before) } : {}) });
      const d = await api<{ events: Ev[]; next: number | null }>(`/api/admin/audit?${qs}`);
      setRows((r) => (before ? [...r, ...d.events] : d.events));
      setNext(d.next);
    } catch (e) { say(errMsg(e), true); }
  };
  useEffect(() => { load(); }, [action]); // eslint-disable-line
  const exportUrl = (f: string) => `/api/admin/audit?format=${f}${action ? `&action=${encodeURIComponent(action)}` : ""}&workspace=${ws}`;
  return (
    <>
      <h1>Audit log</h1>
      <p className="sub">Immutable record of sign-ins, permission changes, SSO/SCIM activity, exports and deletions.</p>
      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <select value={action} onChange={(e) => setAction(e.target.value)} style={{ maxWidth: 260 }}>
            <option value="">All events</option><option value="auth.">Sign-in & sessions</option><option value="member.">Members</option>
            <option value="sso.">SSO</option><option value="scim.">SCIM</option><option value="user.">Account security</option>
            <option value="workspace.">Workspace</option><option value="project.">Projects</option>
          </select>
          <span style={{ flex: 1 }} />
          <a className="btn" href={exportUrl("csv")}>Export CSV</a><a className="btn" href={exportUrl("ndjson")}>Export NDJSON (SIEM)</a>
        </div>
        <table><thead><tr><th>Time</th><th>Event</th><th>Actor</th><th>Target</th><th>IP</th></tr></thead><tbody>
          {rows.map((r) => (
            <tr key={r.id}><td style={{ whiteSpace: "nowrap" }}>{new Date(r.createdAt).toLocaleString()}</td><td><code>{r.action}</code>
              {Object.keys(r.metadata ?? {}).length > 0 && <div className="mono" style={{ color: "var(--muted)", maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis" }}>{JSON.stringify(r.metadata)}</div>}</td>
              <td>{r.actorEmail ?? "system"}</td><td>{r.targetType ? `${r.targetType}:${r.targetId ?? ""}` : ""}</td><td className="mono">{r.ip ?? ""}</td></tr>))}
        </tbody></table>
        {next && <p><button className="btn" onClick={() => load(next)}>Load more</button></p>}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ export */
function DataTab({ ws }: P) {
  return (
    <>
      <h1>Workspace export</h1>
      <p className="sub">Everything in this workspace — members, teams, projects, tasks, subtasks, comments, file metadata, events and activity — as one JSON file. The export is recorded in the audit log.</p>
      <div className="card"><a className="btn pri" href={`/api/admin/export?workspace=${ws}`}>Download workspace export</a></div>
    </>
  );
}
