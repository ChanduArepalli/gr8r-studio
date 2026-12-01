/**
 * End-to-end checks for the enterprise features, against a running API seeded with scripts/seed.ts.
 *   API_URL=http://localhost:3000 tsx scripts/enterprise-test.ts
 * The API must run with APP_URL=$API_URL and REDIS_URL set. Starts a mock OIDC IdP on :4455.
 */
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { totpAt } from "../src/lib/totp";

const API = (process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PW = process.env.SEED_PASSWORD ?? "gr8r-demo-2026!";
const uniq = Date.now().toString(36);
let passed = 0;

function ok(cond: unknown, msg: string, detail?: unknown): asserts cond {
  if (!cond) {
    console.error(`✗ ${msg}`, detail !== undefined ? JSON.stringify(detail, null, 2)?.slice(0, 1500) : "");
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${msg}`);
}

class Client {
  jar = new Map<string, string>();
  ws: string | null = "w1";
  async raw(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; redirect?: RequestRedirect; form?: FormData } = {}) {
    const headers: Record<string, string> = { ...opts.headers };
    if (this.jar.size) headers.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (this.ws) headers["x-workspace-id"] = this.ws;
    let body: BodyInit | undefined;
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(path.startsWith("http") ? path : API + path, { method, headers, body, redirect: opts.redirect ?? "follow" });
    for (const c of res.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(";");
      const [k, ...v] = kv.split("=");
      if (attrs.some((a) => /max-age=0/i.test(a.trim())) || v.join("=") === "") this.jar.delete(k.trim());
      else this.jar.set(k.trim(), v.join("="));
    }
    return res;
  }
  async req(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.raw(method, path, { body, headers });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b: unknown = {}) => this.req("POST", p, b);
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string, b?: unknown) => this.req("DELETE", p, b);
}

async function login(email: string, password = PW) {
  const c = new Client();
  const r = await c.post("/api/auth/login", { email, password });
  return { c, r };
}

/* ------------------------------------------------------------------ mock OIDC IdP */
async function startIdp() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const kid = "k-" + randomBytes(4).toString("hex"); // fresh key id per run, like a real rotation
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  const ISS = "http://localhost:4455";
  const codes = new Map<string, { nonce: string; challenge: string; clientId: string; email: string }>();
  const state = { email: "", secret: "idp-secret" };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url!, ISS);
    if (u.pathname === "/.well-known/openid-configuration") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ issuer: ISS, authorization_endpoint: `${ISS}/authorize`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks` }));
    }
    if (u.pathname === "/jwks") return res.end(JSON.stringify({ keys: [jwk] }));
    if (u.pathname === "/authorize") {
      const code = randomBytes(12).toString("hex");
      codes.set(code, { nonce: u.searchParams.get("nonce")!, challenge: u.searchParams.get("code_challenge")!, clientId: u.searchParams.get("client_id")!, email: state.email });
      res.statusCode = 302;
      res.setHeader("location", `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}`);
      return res.end();
    }
    if (u.pathname === "/token" && req.method === "POST") {
      let raw = "";
      for await (const ch of req) raw += ch;
      const p = new URLSearchParams(raw);
      const c = codes.get(p.get("code") ?? "");
      const [id, sec] = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString().split(":");
      const verifierOk = c && createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") === c.challenge;
      res.setHeader("content-type", "application/json");
      if (!c || !verifierOk || id !== c.clientId || decodeURIComponent(sec) !== state.secret) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "invalid_grant", error_description: !verifierOk ? "PKCE failed" : "bad client" }));
      }
      codes.delete(p.get("code")!);
      const idToken = await new SignJWT({ email: c.email, email_verified: true, name: "Ann SSO", nonce: c.nonce })
        .setProtectedHeader({ alg: "RS256", kid }).setIssuer(ISS).setAudience(c.clientId).setSubject("sub-" + c.email)
        .setIssuedAt().setExpirationTime("5m").sign(privateKey);
      return res.end(JSON.stringify({ access_token: "x", token_type: "Bearer", id_token: idToken }));
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(4455, r));
  return { state, close: () => server.close(), ISS };
}

async function ssoLogin(email: string) {
  const c = new Client();
  c.ws = null;
  let res = await c.raw("GET", `/api/auth/sso/start?email=${encodeURIComponent(email)}&returnTo=/%23home`, { redirect: "manual" });
  if (res.status !== 302) return { c, res, final: res };
  res = await fetch(res.headers.get("location")!, { redirect: "manual" }); // IdP authorize → callback URL
  const cb = res.headers.get("location")!;
  const final = await c.raw("GET", cb, { redirect: "manual" });
  return { c, res, final };
}

async function main() {
  const idp = await startIdp();
  const owner = (await login("hello@gr8rstudio.com")).c;
  const admin = (await login("sarah@gr8rstudio.com")).c;

  /* ============================================================ ops endpoints */
  ok((await owner.get("/api/ready")).data.ok === true, "readiness: db, migrations, redis, storage ok");
  const metrics = await fetch(API + "/api/metrics").then((r) => r.text());
  ok(metrics.includes("http_request_duration_seconds") && metrics.includes("auth_logins_total"), "Prometheus metrics exposed internally");
  ok((await fetch(API + "/api/metrics", { headers: { "x-forwarded-for": "8.8.8.8" } })).status === 404, "metrics hidden from public clients");
  ok((await owner.get("/api/health")).headers.get("x-request-id"), "every response carries x-request-id");

  /* ============================================================ rate limiting (Redis) */
  const victim = `nobody-${uniq}@example.com`;
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await new Client().post("/api/auth/login", { email: victim, password: "wrong-password-1" })).status;
  ok(last === 429, "per-account login rate limit (Redis-backed) kicks in", last);

  /* ============================================================ 2FA */
  const john = (await login("john@gr8rstudio.com")).c;
  const johnOtherDevice = (await login("john@gr8rstudio.com")).c;
  johnOtherDevice.ws = "w1";
  let r: any = await john.post("/api/auth/2fa/setup");
  ok(r.status === 200 && r.data.secret && r.data.qrDataUrl.startsWith("data:image/svg+xml"), "2FA setup returns secret + QR");
  const secret: string = r.data.secret;
  r = await john.post("/api/auth/2fa/enable", { code: "000000" });
  ok(r.status === 400, "wrong enrollment code rejected");
  r = await john.post("/api/auth/2fa/enable", { code: totpAt(secret) });
  ok(r.status === 200 && r.data.recoveryCodes.length === 10, "2FA enabled, 10 recovery codes issued");
  const recovery: string[] = r.data.recoveryCodes;
  ok((await new Client().get("/api/state")).status === 401, "(sanity) anonymous state is 401");
  r = await new Client().post("/api/auth/login", { email: "john@gr8rstudio.com", password: PW });
  ok(r.data.mfaRequired === true && r.data.mfaToken && !r.data.token, "password login now asks for the second factor");
  const mfaToken = r.data.mfaToken;
  const j2 = new Client();
  r = await j2.post("/api/auth/2fa/verify", { mfaToken, code: "123456" });
  ok(r.status === 401, "wrong TOTP rejected");
  // the code used at enrollment was consumed (replay protection) — wait for a fresh step if needed
  let code = totpAt(secret);
  r = await j2.post("/api/auth/2fa/verify", { mfaToken, code });
  if (r.status !== 200) {
    await new Promise((res) => setTimeout(res, 31_000 - (Date.now() % 30_000)));
    code = totpAt(secret);
    r = await j2.post("/api/auth/2fa/verify", { mfaToken, code });
  }
  ok(r.status === 200 && r.data.token, "valid TOTP completes sign-in");
  ok((await j2.get("/api/state")).status === 200, "MFA session works");
  r = await new Client().post("/api/auth/2fa/verify", { mfaToken, code });
  ok(r.status === 401, "same TOTP code cannot be replayed");
  const j3 = new Client();
  r = await j3.post("/api/auth/2fa/verify", { mfaToken: (await new Client().post("/api/auth/login", { email: "john@gr8rstudio.com", password: PW })).data.mfaToken, recoveryCode: recovery[0] });
  ok(r.status === 200 && r.data.recoveryCodesLeft === 9, "recovery code works once", r.data);
  r = await new Client().post("/api/auth/2fa/verify", { mfaToken: (await new Client().post("/api/auth/login", { email: "john@gr8rstudio.com", password: PW })).data.mfaToken, recoveryCode: recovery[0] });
  ok(r.status === 401, "used recovery code rejected");
  ok((await johnOtherDevice.get("/api/state")).status === 401, "enabling 2FA signed out John's other devices");
  ok((await john.get("/api/state")).status === 200, "…but kept the session that enabled it");
  r = await j2.post("/api/state/sync", { ops: [{ op: "set", c: "tfa", v: false }] });
  ok(r.data.rejected?.[0]?.code === "use_2fa_setup", "2FA cannot be switched off through data sync");

  /* ============================================================ workspace policy: require 2FA */
  r = await admin.patch("/api/admin/settings", { security: { require2fa: true } });
  ok(r.status === 400 && r.data.error.code === "enable_2fa_first", "admin without 2FA can't require 2FA (lockout guard)");
  const ownerSecret = (await owner.post("/api/auth/2fa/setup")).data.secret;
  ok((await owner.post("/api/auth/2fa/enable", { code: totpAt(ownerSecret) })).status === 200, "owner enables 2FA");
  r = await owner.patch("/api/admin/settings", { security: { require2fa: true }, retention: { notificationsDays: 7 } });
  ok(r.status === 200 && r.data.security.require2fa && r.data.retention.notificationsDays === 7, "owner requires 2FA + sets retention");
  r = await owner.patch("/api/admin/settings", { security: { guestsAllowed: true } });
  ok(r.data.security.require2fa === true && r.data.retention.notificationsDays === 7, "partial policy update leaves other fields unchanged", r.data);
  const emma = (await login("emma@gr8rstudio.com")).c;
  emma.ws = "w1";
  r = await emma.get("/api/state");
  ok(r.status === 403 && r.data.error.code === "mfa_enrollment_required", "members without 2FA are sent to enrollment");
  ok((await emma.get("/api/auth/2fa")).data.requiredBy.length === 1, "2FA status lists the requiring workspace");
  ok((await j2.get("/api/state")).status === 200, "members with 2FA keep access");
  ok((await j2.post("/api/auth/2fa/disable", { code: totpAt(secret, Date.now() + 30_000) })).status === 403, "can't disable 2FA while a workspace requires it");
  ok((await owner.patch("/api/admin/settings", { security: { require2fa: false } })).status === 200, "policy lifted");
  ok((await emma.get("/api/state")).status === 200, "access restored");
  ok((await admin.patch("/api/admin/settings", { retention: { activityDays: 60 } })).status === 403, "only the owner changes retention");

  /* ============================================================ SSO (OIDC) */
  const domain = `acme-${uniq}.test`;
  r = await admin.post("/api/admin/sso", { type: "oidc", name: "Mock IdP", domains: [domain], oidcIssuer: idp.ISS, oidcClientId: "gr8r-client", oidcClientSecret: "idp-secret", defaultRole: "member" });
  ok(r.status === 201 && r.data.serviceProvider.redirectUri.endsWith("/api/auth/sso/oidc/callback") && !("oidcClientSecretEnc" in r.data) && r.data.hasClientSecret, "admin creates OIDC connection (secret write-only)", r.data);
  const connId = r.data.id;
  ok((await admin.post("/api/admin/sso", { type: "oidc", name: "Dup", domains: [domain], oidcIssuer: idp.ISS, oidcClientId: "x" })).status === 409, "a domain can route to only one connection");
  ok((await new Client().get(`/api/auth/sso/lookup?email=ann@${domain}`)).data.sso === true, "SSO lookup by email domain");
  idp.state.email = `ann@${domain}`;
  let s = await ssoLogin(`ann@${domain}`);
  ok(s.final.status === 303 && s.final.headers.get("location")!.endsWith("/#home") && s.c.jar.has("gr8r_session"), "OIDC round-trip: PKCE + nonce + JWKS-verified id_token → session", s.final.headers.get("location"));
  s.c.ws = "w1";
  r = await s.c.get("/api/state");
  ok(r.status === 200 && r.data.role === "Member", "JIT-provisioned into the workspace with the default role");
  idp.state.email = `mallory@evil-${uniq}.test`;
  s = await ssoLogin(`ann@${domain}`);
  ok(s.final.headers.get("location")!.includes("sso_error") && !s.c.jar.has("gr8r_session"), "IdP asserting an email outside the connection's domains is refused");
  idp.state.secret = "rotated";
  idp.state.email = `ann@${domain}`;
  s = await ssoLogin(`ann@${domain}`);
  ok(s.final.headers.get("location")!.includes("sso_error"), "token exchange failure is reported back to the login screen");
  idp.state.secret = "idp-secret";
  const bob = new Client();
  r = await bob.post("/api/auth/register", { name: "Bob", email: `bob@${domain}`, password: "bob-password-123" });
  ok((await admin.patch(`/api/admin/sso/${connId}`, { enforce: true })).status === 200, "enforce SSO for the domain");
  r = await admin.patch(`/api/admin/sso/${connId}`, { name: "Okta (renamed)" });
  ok(r.data.enforce === true && r.data.enabled === true, "renaming an SSO connection keeps enforcement", r.data);
  r = await new Client().post("/api/auth/login", { email: `bob@${domain}`, password: "bob-password-123" });
  ok(r.status === 403 && r.data.error.code === "sso_required", "password login blocked for SSO-enforced domains");
  ok((await new Client().post("/api/auth/login", { email: "hello@gr8rstudio.com", password: PW })).data.mfaRequired, "(owner still uses password + 2FA)");
  const { execSync: sh } = await import("node:child_process");
  const cert = sh(`openssl req -x509 -newkey rsa:2048 -nodes -keyout /dev/null -days 2 -subj "/CN=idp-${uniq}" 2>/dev/null`).toString();
  r = await admin.post("/api/admin/sso", { type: "saml", name: "Entra SAML", domains: [`saml-${uniq}.test`], samlEntryPoint: "https://login.example.com/saml", samlIdpIssuer: "https://sts.example.com/x", samlIdpCert: cert });
  ok(r.status === 201 && r.data.serviceProvider.acsUrl.endsWith("/acs"), "SAML connection created with ACS/entity URLs");
  const meta = await fetch(`${API}/api/auth/sso/saml/${r.data.id}/metadata`).then((x) => x.text());
  ok(meta.includes("EntityDescriptor") && meta.includes(r.data.serviceProvider.acsUrl), "SAML SP metadata published");
  const samlStart = await fetch(`${API}/api/auth/sso/start?connection=${r.data.id}`, { redirect: "manual" });
  ok(samlStart.status === 302 && samlStart.headers.get("location")!.startsWith("https://login.example.com/saml?SAMLRequest="), "SAML AuthnRequest redirect");
  const forged = await fetch(`${API}/api/auth/sso/saml/${r.data.id}/acs`, { method: "POST", headers: { origin: "https://evil.example" }, body: new URLSearchParams({ SAMLResponse: Buffer.from("<samlp:Response/>").toString("base64") }), redirect: "manual" });
  ok(forged.status === 303 && forged.headers.get("location")!.includes("sso_error") && !forged.headers.getSetCookie().some((c) => c.startsWith("gr8r_session=")), "forged/unsigned SAML response rejected");
  const unsigned = Buffer.from(`<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_x" Version="2.0" IssueInstant="${new Date().toISOString()}"><saml:Issuer>https://sts.example.com/x</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion ID="_a" Version="2.0" IssueInstant="${new Date().toISOString()}"><saml:Issuer>https://sts.example.com/x</saml:Issuer><saml:Subject><saml:NameID>ceo@saml-${uniq}.test</saml:NameID></saml:Subject></saml:Assertion></samlp:Response>`).toString("base64");
  const forged2 = await fetch(`${API}/api/auth/sso/saml/${r.data.id}/acs`, { method: "POST", body: new URLSearchParams({ SAMLResponse: unsigned }), redirect: "manual" });
  ok(forged2.headers.get("location")!.includes("sso_error") && !forged2.headers.getSetCookie().some((c) => c.startsWith("gr8r_session=")), "well-formed but unsigned SAML assertion rejected (signature required)");

  /* ============================================================ SCIM */
  r = await admin.post("/api/admin/scim-tokens", { name: "Okta" });
  ok(r.status === 201 && r.data.token.startsWith("gr8r_scim_"), "SCIM token issued once");
  const tok = r.data.token;
  const scim = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}/api/scim/v2${path}`, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/scim+json" }, body: body ? JSON.stringify(body) : undefined });
    const t = await res.text();
    return { status: res.status, data: t ? JSON.parse(t) : null, type: res.headers.get("content-type") };
  };
  ok((await fetch(`${API}/api/scim/v2/Users`, { headers: { authorization: "Bearer nope" } })).status === 401, "SCIM rejects bad tokens");
  ok((await scim("GET", "/ServiceProviderConfig")).data.patch.supported === true, "ServiceProviderConfig");
  const email = `carol-${uniq}@example.com`;
  r = await scim("POST", "/Users", { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: email, name: { givenName: "Carol", familyName: "Danvers" }, emails: [{ value: email, primary: true }], externalId: "okta-123", active: true });
  ok(r.status === 201 && r.data.id && r.data.active && r.type?.includes("scim+json"), "SCIM create user", r.data);
  const carol = r.data.id;
  ok((await scim("POST", "/Users", { userName: email })).status === 409, "SCIM duplicate → 409 uniqueness");
  r = await scim("GET", `/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`);
  ok(r.data.totalResults === 1 && r.data.Resources[0].externalId === "okta-123", "SCIM filter by userName");
  r = await scim("PATCH", `/Users/${carol}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: { active: false } }] });
  ok(r.status === 200 && r.data.active === false, "SCIM deactivate (Okta style)");
  ok((await owner.get("/api/members")).data.members.every((m: any) => m.id !== carol), "deactivated member hidden from the app");
  r = await scim("PATCH", `/Users/${carol}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Replace", path: "active", value: "True" }, { op: "replace", path: "name.familyName", value: "Marvel" }] });
  ok(r.data.active === true && r.data.displayName === "Carol Marvel", "SCIM reactivate + rename (Entra style)", r.data);
  r = await scim("POST", "/Groups", { displayName: `Data ${uniq}`, members: [{ value: carol }] });
  ok(r.status === 201 && r.data.members.length === 1, "SCIM group → team with member");
  const grp = r.data.id;
  r = await scim("PATCH", `/Groups/${grp}`, { Operations: [{ op: "remove", path: `members[value eq "${carol}"]` }] });
  ok(r.data.members.length === 0, "SCIM group member removal");
  ok((await scim("DELETE", `/Users/${carol}`)).status === 204, "SCIM delete deprovisions");
  ok((await scim("GET", `/Users/${carol}`)).status === 404, "deprovisioned user gone from SCIM");

  /* ============================================================ real-time (SSE) */
  const sseRes = await fetch(`${API}/api/realtime?workspace=w1`, { headers: { cookie: [...owner.jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
  ok(sseRes.headers.get("content-type")?.startsWith("text/event-stream"), "SSE stream opens");
  const reader = sseRes.body!.getReader();
  let buf = "";
  const got = (async () => {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += new TextDecoder().decode(value);
      if (buf.includes("event: change")) return true;
    }
    return false;
  })();
  await new Promise((res) => setTimeout(res, 300));
  await j2.post("/api/state/sync", { ops: [{ op: "put", c: "tasks", id: "t4", v: { ...(await j2.get("/api/tasks/t4")).data, title: "Finalize navigation (rt)" } }] });
  ok(await got, "a teammate's change arrives over SSE (via Redis pub/sub)", buf.slice(0, 300));
  ok(/"by":"m3"/.test(buf) && /"kinds":\["tasks"\]/.test(buf), "signal carries actor + kinds, no data");
  await reader.cancel();

  /* ============================================================ audit */
  ok((await new Client().post("/api/auth/login", { email: "priya@gr8rstudio.com", password: "not-her-password-1" })).status === 401, "(a member mistypes their password)");
  r = await admin.get("/api/admin/audit?limit=200");
  const acts = new Set(r.data.events.map((e: any) => e.action));
  for (const a of ["auth.login", "auth.login_failed", "user.2fa_enabled", "auth.recovery_code_used", "workspace.policy_changed", "sso.created", "sso.updated", "scim.token_created", "member.provisioned", "member.deactivated", "member.deprovisioned", "auth.login_blocked"])
    ok(acts.has(a), `audit: ${a}`);
  ok(r.data.events.some((e: any) => e.ip && e.requestId), "audit rows carry ip + request id");
  ok((await emma.get("/api/admin/audit")).status === 403, "audit log is admin-only");
  const csv = await admin.raw("GET", "/api/admin/audit?format=csv&action=auth.");
  const csvText = await csv.text();
  ok(csv.headers.get("content-type")?.startsWith("text/csv") && csvText.split("\n")[0].startsWith("id,created_at,action") && csvText.includes("auth.login"), "audit CSV export");
  const nd = await (await admin.raw("GET", "/api/admin/audit?format=ndjson")).text();
  ok(nd.trim().split("\n").every((l) => JSON.parse(l).action), "audit NDJSON export (SIEM)");
  ok((await admin.get("/api/admin/audit?action=audit.exported")).data.events.length >= 2, "exports are themselves audited");
  const pg = (await import("postgres")).default(process.env.DATABASE_URL ?? "postgres://gr8r:gr8r@localhost:5432/gr8r", { max: 1 });
  let immutable = false;
  try { await pg`UPDATE audit_events SET action = 'x' WHERE id = (SELECT min(id) FROM audit_events)`; } catch { immutable = true; }
  ok(immutable, "audit rows are immutable at the database level");

  /* ============================================================ exports + erasure */
  const wexp = await admin.raw("GET", "/api/admin/export");
  const wdoc = JSON.parse(await wexp.text());
  ok(wdoc.format === "gr8r-export/v1" && wdoc.tasks.length >= 49 && wdoc.members.length >= 8 && wdoc.comments.length >= 9, "workspace export (streamed JSON)");
  const mine = JSON.parse(await (await j2.raw("GET", "/api/me/export")).text());
  ok(mine.profile.email === "john@gr8rstudio.com" && mine.profile.twoFactor === true && mine.comments.length > 0 && mine.securityLog.length > 0, "personal data export (GDPR Art. 15/20)");
  const temp = new Client();
  const tempEmail = `temp-${uniq}@example.com`;
  await temp.post("/api/auth/register", { name: "Temp User", email: tempEmail, password: "temp-password-1" });
  temp.ws = null;
  const tw = await temp.post("/api/workspaces", { name: "Temp", url: `temp-${uniq}` });
  ok((await temp.del("/api/auth/me", { password: "wrong", confirm: "DELETE" })).status === 400, "erasure requires re-authentication");
  r = await temp.del("/api/auth/me", { password: "temp-password-1", confirm: "DELETE" });
  ok(r.status === 200, "account erased (GDPR Art. 17)");
  ok((await new Client().post("/api/auth/login", { email: tempEmail, password: "temp-password-1" })).status === 401, "erased account can't sign in; email released");
  const [er] = await pg`SELECT name, email, password_hash, deleted_at FROM users WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 1`;
  ok(er.name === "Deleted user" && er.password_hash === null && er.email.startsWith("deleted+"), "PII scrubbed, row kept for referential integrity");
  const [{ n: wsLeft }] = await pg`SELECT count(*)::int AS n FROM workspaces WHERE id = ${tw.data.id}`;
  ok(wsLeft === 0, "a workspace the user owned alone was deleted with them");

  /* ============================================================ worker: retention */
  await pg`INSERT INTO notifications (workspace_id, user_id, type, text, created_at) VALUES ('w1', 'm1', 'update', 'ancient', now() - interval '30 days')`;
  const { execSync } = await import("node:child_process");
  execSync("npx tsx scripts/worker.ts --once", { stdio: "pipe", env: process.env });
  const [{ n: oldLeft }] = await pg`SELECT count(*)::int AS n FROM notifications WHERE text = 'ancient'`;
  ok(oldLeft === 0, "worker applied the 7-day notification retention");
  const runs = await pg`SELECT name, last_error FROM job_runs`;
  ok(runs.length === 7 && runs.every((j) => !j.last_error), "all 7 worker jobs recorded as successful", runs);

  await pg.end();
  idp.close();
  console.log(`\nAll ${passed} enterprise checks passed.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
