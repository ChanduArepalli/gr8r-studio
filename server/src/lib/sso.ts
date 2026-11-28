/**
 * Enterprise SSO: OIDC (Okta, Microsoft Entra ID, Google Workspace, Auth0, Keycloak, ...) and SAML 2.0.
 * Connections are per workspace and routed by email domain.
 */
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify, createRemoteJWKSet, type JWTPayload } from "jose";
import { SAML } from "@node-saml/node-saml";
import { sql, type Db } from "./db";
import { ApiError } from "./errors";
import { decrypt } from "./crypto";
import { redis } from "./redis";
import { audit } from "./audit";

export type Connection = {
  id: string; workspaceId: string; type: "oidc" | "saml"; name: string; domains: string[]; enabled: boolean; enforce: boolean;
  jit: boolean; defaultRole: "admin" | "member" | "guest"; oidcIssuer: string | null; oidcClientId: string | null;
  oidcClientSecretEnc: string | null; oidcScopes: string; samlEntryPoint: string | null; samlIdpIssuer: string | null; samlIdpCert: string | null;
};

export const publicUrl = () => (process.env.APP_URL ?? "http://localhost:8080").replace(/\/$/, "");
const secret = () => new TextEncoder().encode(process.env.JWT_SECRET ?? "");
export const STATE_COOKIE = "gr8r_sso";

export async function getConnection(id: string) {
  const [c] = await sql()<Connection[]>`SELECT * FROM sso_connections WHERE id = ${id}`;
  return c ?? null;
}

export async function connectionForEmail(email: string) {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  const [c] = await sql()<Connection[]>`
    SELECT * FROM sso_connections WHERE enabled AND ${domain}::citext = ANY(domains) ORDER BY enforce DESC, created_at LIMIT 1`;
  return c ?? null;
}

/* ------------------------------------------------------------------ OIDC */
const discoveryCache = new Map<string, { at: number; doc: OidcDiscovery }>();
type OidcDiscovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; end_session_endpoint?: string };

export async function discover(issuer: string): Promise<OidcDiscovery> {
  const hit = discoveryCache.get(issuer);
  if (hit && Date.now() - hit.at < 3600_000) return hit.doc;
  const url = issuer.replace(/\/$/, "") + "/.well-known/openid-configuration";
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new ApiError(502, "idp_unreachable", `Could not load OIDC discovery from ${url} (${res.status})`);
  const doc = (await res.json()) as OidcDiscovery;
  discoveryCache.set(issuer, { at: Date.now(), doc });
  return doc;
}
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const jwks = (uri: string) => jwksCache.get(uri) ?? jwksCache.set(uri, createRemoteJWKSet(new URL(uri))).get(uri)!;

export const oidcCallbackUrl = () => `${publicUrl()}/api/auth/sso/oidc/callback`;
const b64url = (b: Buffer) => b.toString("base64url");

/** Builds the IdP authorize URL and a signed, short-lived state cookie (state + nonce + PKCE verifier). */
export async function oidcStart(c: Connection, returnTo: string, loginHint?: string) {
  const d = await discover(c.oidcIssuer!);
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const u = new URL(d.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: "code", client_id: c.oidcClientId!, redirect_uri: oidcCallbackUrl(), scope: c.oidcScopes || "openid email profile",
    state, nonce, code_challenge: challenge, code_challenge_method: "S256", ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  const cookie = await new SignJWT({ state, nonce, verifier, cid: c.id, returnTo })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("10m").sign(secret());
  return { url: u.toString(), cookie };
}

export async function oidcCallback(params: URLSearchParams, cookie: string | undefined) {
  if (params.get("error")) throw new ApiError(400, "idp_error", params.get("error_description") || params.get("error")!);
  if (!cookie) throw new ApiError(400, "sso_state", "Sign-in session expired. Start again.");
  let st: JWTPayload & { state: string; nonce: string; verifier: string; cid: string; returnTo: string };
  try {
    st = (await jwtVerify(cookie, secret(), { algorithms: ["HS256"] })).payload as typeof st;
  } catch {
    throw new ApiError(400, "sso_state", "Sign-in session expired. Start again.");
  }
  if (params.get("state") !== st.state) throw new ApiError(400, "sso_state", "State mismatch");
  const c = await getConnection(st.cid);
  if (!c || !c.enabled || c.type !== "oidc") throw new ApiError(400, "sso_disabled", "This SSO connection is disabled");
  const d = await discover(c.oidcIssuer!);
  const body = new URLSearchParams({ grant_type: "authorization_code", code: params.get("code") ?? "", redirect_uri: oidcCallbackUrl(), code_verifier: st.verifier, client_id: c.oidcClientId! });
  const secretPlain = c.oidcClientSecretEnc ? decrypt(c.oidcClientSecretEnc) : "";
  const res = await fetch(d.token_endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(secretPlain ? { authorization: "Basic " + Buffer.from(`${encodeURIComponent(c.oidcClientId!)}:${encodeURIComponent(secretPlain)}`).toString("base64") } : {}),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const tok = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !tok.id_token) throw new ApiError(400, "idp_token", tok.error_description || tok.error || "The identity provider rejected the sign-in");
  const { payload } = await jwtVerify(tok.id_token, jwks(d.jwks_uri), { issuer: d.issuer, audience: c.oidcClientId!, clockTolerance: 60 });
  if (payload.nonce !== st.nonce) throw new ApiError(400, "sso_nonce", "Nonce mismatch");
  const email = String(payload.email ?? payload.preferred_username ?? payload.upn ?? "").toLowerCase();
  if (payload.email_verified === false) throw new ApiError(403, "email_unverified", "Your identity provider has not verified this email");
  const name = String(payload.name ?? [payload.given_name, payload.family_name].filter(Boolean).join(" ") ?? "") || email.split("@")[0];
  return { connection: c, subject: String(payload.sub), email, name, returnTo: st.returnTo };
}

/* ------------------------------------------------------------------ SAML */
export const samlUrls = (id: string) => ({
  entityId: `${publicUrl()}/api/auth/sso/saml/${id}/metadata`,
  acsUrl: `${publicUrl()}/api/auth/sso/saml/${id}/acs`,
  metadataUrl: `${publicUrl()}/api/auth/sso/saml/${id}/metadata`,
});

export function samlFor(c: Connection) {
  const u = samlUrls(c.id);
  return new SAML({
    callbackUrl: u.acsUrl,
    entryPoint: c.samlEntryPoint ?? "",
    issuer: u.entityId,
    audience: u.entityId,
    idpIssuer: c.samlIdpIssuer ?? undefined,
    idpCert: (c.samlIdpCert ?? "").replace(/-----(BEGIN|END) CERTIFICATE-----|\s/g, ""),
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    signatureAlgorithm: "sha256",
    identifierFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
    acceptedClockSkewMs: 2 * 60_000,
    validateInResponseTo: "never" as never, // stateless across replicas; replay is blocked below instead
    disableRequestedAuthnContext: true,
  });
}

/** Signs RelayState so the ACS can trust returnTo without server-side state. */
export async function signRelay(cid: string, returnTo: string) {
  return new SignJWT({ cid, returnTo }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("15m").sign(secret());
}
export async function readRelay(relay: string | null) {
  if (!relay) return { returnTo: "/" };
  try {
    const { payload } = await jwtVerify(relay, secret(), { algorithms: ["HS256"] });
    return { returnTo: String(payload.returnTo ?? "/") };
  } catch {
    return { returnTo: "/" }; // IdP-initiated sign-in
  }
}

const seen = new Map<string, number>();
/** One-time use of each assertion id (Redis across replicas; memory otherwise). */
export async function claimAssertion(id: string) {
  const r = redis();
  if (r) {
    const ok = await r.set(`saml:${id}`, "1", "EX", 3600, "NX");
    if (ok !== "OK") throw new ApiError(400, "saml_replay", "This SAML response was already used");
    return;
  }
  const now = Date.now();
  for (const [k, t] of seen) if (t < now) seen.delete(k);
  if (seen.has(id)) throw new ApiError(400, "saml_replay", "This SAML response was already used");
  seen.set(id, now + 3600_000);
}

export function samlProfileToUser(p: Record<string, unknown>) {
  const attr = (...keys: string[]) => {
    for (const k of keys) {
      const v = p[k];
      if (v) return String(Array.isArray(v) ? v[0] : v);
    }
    return "";
  };
  const email = (attr("email", "mail", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", "urn:oid:0.9.2342.19200300.100.1.3") || String(p.nameID ?? "")).toLowerCase();
  const first = attr("firstName", "givenName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname");
  const last = attr("lastName", "surname", "sn", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname");
  const name = attr("displayName", "name", "http://schemas.microsoft.com/identity/claims/displayname") || [first, last].filter(Boolean).join(" ") || email.split("@")[0];
  return { subject: String(p.nameID ?? email), email, name };
}

/* ------------------------------------------------------------------ provisioning */
/**
 * Maps an IdP identity to a user + active membership in the connection's workspace.
 * Order: existing identity link → existing user by email (links it) → JIT create (if allowed).
 */
export async function provision(db: Db, c: Connection, idn: { subject: string; email: string; name: string }) {
  if (!/^\S+@\S+\.\S+$/.test(idn.email)) throw new ApiError(400, "sso_no_email", "Your identity provider didn't send an email address");
  const domain = idn.email.split("@")[1];
  if (c.domains.length && !c.domains.map((d) => d.toLowerCase()).includes(domain))
    throw new ApiError(403, "sso_domain", `${domain} is not allowed for this connection`);

  let [u] = await db<{ id: string; deletedAt: Date | null }[]>`
    SELECT u.id, u.deleted_at FROM identities i JOIN users u ON u.id = i.user_id WHERE i.connection_id = ${c.id} AND i.subject = ${idn.subject}`;
  if (!u) [u] = await db<{ id: string; deletedAt: Date | null }[]>`SELECT id, deleted_at FROM users WHERE email = ${idn.email}`;
  if (u?.deletedAt) throw new ApiError(403, "account_deleted", "This account was deleted");
  if (!u) {
    if (!c.jit) throw new ApiError(403, "not_provisioned", "Your account hasn't been provisioned. Ask your administrator.");
    [u] = await db<{ id: string; deletedAt: null }[]>`
      INSERT INTO users (email, name, title, email_verified_at) VALUES (${idn.email}, ${idn.name.slice(0, 120)}, 'Member', now()) RETURNING id, deleted_at`;
  }
  await db`INSERT INTO identities (connection_id, subject, user_id) VALUES (${c.id}, ${idn.subject}, ${u.id})
           ON CONFLICT (connection_id, subject) DO UPDATE SET last_login_at = now(), user_id = excluded.user_id`;
  await db`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${u.id}`;

  const [m] = await db<{ status: string }[]>`SELECT status FROM workspace_members WHERE workspace_id = ${c.workspaceId} AND user_id = ${u.id}`;
  if (m?.status === "deactivated") throw new ApiError(403, "deactivated", "Your access to this workspace was removed");
  if (!m) {
    if (!c.jit) throw new ApiError(403, "not_provisioned", "Your account hasn't been provisioned. Ask your administrator.");
    await db`INSERT INTO workspace_members (workspace_id, user_id, role, status, provisioned_by) VALUES (${c.workspaceId}, ${u.id}, ${c.defaultRole}, 'active', 'sso')`;
    await audit(db, { workspaceId: c.workspaceId, actor: { id: u.id, email: idn.email }, action: "member.provisioned", targetType: "user", targetId: u.id, metadata: { via: "sso-jit", connection: c.id } });
  } else if (m.status === "invited") {
    await db`UPDATE workspace_members SET status = 'active', joined_at = now() WHERE workspace_id = ${c.workspaceId} AND user_id = ${u.id}`;
  }
  const [user] = await db<{ id: string; email: string; name: string }[]>`SELECT id, email, name FROM users WHERE id = ${u.id}`;
  return user;
}

/** Only allow same-site relative return paths (no open redirects). */
export function safeReturn(r: unknown) {
  const s = typeof r === "string" ? r : "/";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}
