/**
 * Email templates: built-in defaults that super admins can override in the console
 * (Platform → Email → Templates). Syntax:
 *   {{name}}             value, HTML-escaped in the HTML part
 *   {{{name}}}           raw value (only for trusted values such as the rendered content)
 *   {{#if name}}…{{else}}…{{/if}}   conditional on a non-empty value
 * Every template also receives the brand variables (productName, companyName, appUrl, logoUrl,
 * primaryColor, copyright, supportEmail, year).
 */

export const MODULES = {
  auth: { label: "Account & sign-in", description: "Email verification, password reset" },
  security: { label: "Security alerts", description: "Password changed, two-factor changes" },
  invitations: { label: "Invitations", description: "Workspace invitations" },
  notifications: { label: "Notifications", description: "Assignments, @mentions, comments (respects each user's email preferences)" },
  system: { label: "System", description: "Test emails and administrative messages" },
} as const;
export type Module = keyof typeof MODULES;

type Var = { name: string; description: string; sample: string };
export type TemplateDef = { key: string; module: Module; name: string; description: string; variables: Var[]; subject: string; html: string; text: string };

const BRAND_VARS: Var[] = [
  { name: "productName", description: "Product name from branding", sample: "Avengers Portal" },
  { name: "companyName", description: "Company name from branding", sample: "Avengers" },
  { name: "appUrl", description: "Address of the app", sample: "https://portal.avengers.com" },
  { name: "supportEmail", description: "Support email from branding", sample: "support@avengers.com" },
  { name: "year", description: "Current year", sample: String(new Date().getFullYear()) },
];
export const brandVariables = BRAND_VARS;

const btn = (label: string) =>
  `<p style="margin:28px 0"><a href="{{link}}" style="background:{{primaryColor}};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">${label}</a></p>
<p style="color:#6b6a66;font-size:12px">If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all">{{link}}</span></p>`;

export const LAYOUT: TemplateDef = {
  key: "layout.base",
  module: "system",
  name: "Base layout",
  description: "Wraps every email. {{{content}}} is replaced by the template body.",
  variables: [
    { name: "content", description: "Rendered body of the email (use triple braces)", sample: "<p>Hello!</p>" },
    { name: "subject", description: "Email subject", sample: "Welcome" },
    { name: "logoUrl", description: "Logo image URL", sample: "https://portal.avengers.com/api/branding/asset/logo" },
    { name: "primaryColor", description: "Brand colour", sample: "#4F46E5" },
    { name: "copyright", description: "Copyright line", sample: "© 2026 Avengers" },
    ...BRAND_VARS,
  ],
  subject: "{{subject}}",
  html: `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d1c1a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px;border:1px solid #e7e5e4;border-top:4px solid {{primaryColor}}">
<tr><td><img src="{{logoUrl}}" alt="{{productName}}" height="32" style="height:32px;display:block;margin-bottom:24px"></td></tr>
<tr><td style="font-size:15px;line-height:1.6">{{{content}}}</td></tr>
</table>
<p style="color:#8a8780;font-size:12px;margin-top:16px">{{copyright}}{{#if supportEmail}} · <a href="mailto:{{supportEmail}}" style="color:#8a8780">{{supportEmail}}</a>{{/if}}</p>
</td></tr></table></body></html>`,
  text: `{{{content}}}

—
{{productName}}
{{copyright}}`,
};

export const TEMPLATES: TemplateDef[] = [
  {
    key: "auth.verify_email", module: "auth", name: "Verify email address", description: "Sent after sign-up and when a user asks for a new verification link.",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "link", description: "Verification link", sample: "https://portal.avengers.com/#verify?token=…" }],
    subject: "Confirm your email address",
    html: `<h1 style="font-size:20px;margin:0 0 12px">Confirm your email address</h1>
<p>Hi {{name}}, welcome to {{productName}}! Please confirm this is your email address.</p>${btn("Confirm email")}`,
    text: "Hi {{name}}, welcome to {{productName}}! Please confirm this is your email address:\n{{link}}",
  },
  {
    key: "auth.password_reset", module: "auth", name: "Password reset", description: "Sent when someone requests a password reset.",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "link", description: "Reset link", sample: "https://portal.avengers.com/#reset?token=…" }, { name: "expiresIn", description: "Link lifetime", sample: "2 hours" }],
    subject: "Reset your password",
    html: `<h1 style="font-size:20px;margin:0 0 12px">Reset your password</h1>
<p>Hi {{name}}, we received a request to reset your {{productName}} password. The link expires in {{expiresIn}}.</p>${btn("Choose a new password")}
<p style="color:#6b6a66">If you didn't ask for this, you can ignore this email — your password won't change.</p>`,
    text: "Hi {{name}}, reset your {{productName}} password (link expires in {{expiresIn}}):\n{{link}}\n\nIf you didn't ask for this, ignore this email.",
  },
  {
    key: "security.password_changed", module: "security", name: "Password changed", description: "Security alert after a password change or reset.",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "time", description: "When it happened (UTC)", sample: "1 Dec 2026, 09:12 UTC" }, { name: "ip", description: "IP address of the request", sample: "203.0.113.7" }],
    subject: "Your password was changed",
    html: `<h1 style="font-size:20px;margin:0 0 12px">Your password was changed</h1>
<p>Hi {{name}}, the password for your {{productName}} account was changed on {{time}}{{#if ip}} from {{ip}}{{/if}}. Other devices have been signed out.</p>
<p>If this wasn't you, reset your password immediately{{#if supportEmail}} and contact <a href="mailto:{{supportEmail}}">{{supportEmail}}</a>{{/if}}.</p>`,
    text: "Hi {{name}}, your {{productName}} password was changed on {{time}}{{#if ip}} from {{ip}}{{/if}}. If this wasn't you, reset your password now{{#if supportEmail}} and contact {{supportEmail}}{{/if}}.",
  },
  {
    key: "security.two_factor_changed", module: "security", name: "Two-factor authentication changed", description: "Security alert when 2FA is turned on or off.",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "action", description: "\"turned on\" or \"turned off\"", sample: "turned on" }, { name: "time", description: "When it happened (UTC)", sample: "1 Dec 2026, 09:12 UTC" }],
    subject: "Two-factor authentication was {{action}}",
    html: `<h1 style="font-size:20px;margin:0 0 12px">Two-factor authentication was {{action}}</h1>
<p>Hi {{name}}, two-factor authentication was {{action}} for your {{productName}} account on {{time}}.</p>
<p>If this wasn't you, secure your account now{{#if supportEmail}} and contact <a href="mailto:{{supportEmail}}">{{supportEmail}}</a>{{/if}}.</p>`,
    text: "Hi {{name}}, two-factor authentication was {{action}} for your {{productName}} account on {{time}}. If this wasn't you, secure your account now.",
  },
  {
    key: "invitations.member_invite", module: "invitations", name: "Workspace invitation", description: "Sent when an admin invites someone to a workspace.",
    variables: [{ name: "inviterName", description: "Who sent the invitation", sample: "Steve Rogers" }, { name: "workspaceName", description: "Workspace name", sample: "Avengers HQ" }, { name: "role", description: "Role being granted", sample: "Member" }, { name: "link", description: "Accept link", sample: "https://portal.avengers.com/#accept-invite?token=…" }],
    subject: "{{inviterName}} invited you to {{workspaceName}}",
    html: `<h1 style="font-size:20px;margin:0 0 12px">You're invited to {{workspaceName}}</h1>
<p>{{inviterName}} invited you to collaborate in <strong>{{workspaceName}}</strong> on {{productName}} as a {{role}}.</p>${btn("Accept invitation")}
<p style="color:#6b6a66;font-size:13px">The invitation expires in 14 days.</p>`,
    text: "{{inviterName}} invited you to {{workspaceName}} on {{productName}} as a {{role}}. Accept the invitation:\n{{link}}",
  },
  {
    key: "notifications.task_assigned", module: "notifications", name: "Task assigned", description: "Sent when a task is assigned to someone (if their \"email on assignment\" preference is on).",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "actorName", description: "Who assigned it", sample: "Steve Rogers" }, { name: "taskKey", description: "Task key", sample: "OPS-112" }, { name: "taskTitle", description: "Task title", sample: "Prepare the briefing" }, { name: "projectName", description: "Project", sample: "Operations" }, { name: "details", description: "Due date / priority summary", sample: "Due 4 Dec · High priority" }, { name: "link", description: "Link to the task", sample: "https://portal.avengers.com/#task/t1" }],
    subject: "{{actorName}} assigned you {{taskKey}}: {{taskTitle}}",
    html: `<p>{{actorName}} assigned you a task in <strong>{{projectName}}</strong>:</p>
<p style="font-size:17px;font-weight:600;margin:12px 0">{{taskKey}} · {{taskTitle}}</p>{{#if details}}<p style="color:#6b6a66">{{details}}</p>{{/if}}${btn("Open task")}`,
    text: "{{actorName}} assigned you {{taskKey}}: {{taskTitle}} ({{projectName}}){{#if details}}\n{{details}}{{/if}}\n{{link}}",
  },
  {
    key: "notifications.mentioned", module: "notifications", name: "Mentioned in a comment", description: "Sent when someone @mentions a user (if their \"email on mention\" preference is on).",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "actorName", description: "Who mentioned them", sample: "Steve Rogers" }, { name: "taskKey", description: "Task key", sample: "OPS-112" }, { name: "taskTitle", description: "Task title", sample: "Prepare the briefing" }, { name: "comment", description: "Comment text", sample: "@Natasha can you review this?" }, { name: "link", description: "Link to the task", sample: "https://portal.avengers.com/#task/t1" }],
    subject: "{{actorName}} mentioned you on {{taskKey}}",
    html: `<p>{{actorName}} mentioned you on <strong>{{taskKey}} · {{taskTitle}}</strong>:</p>
<blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid {{primaryColor}};background:#fafaf9;color:#3f3e3a">{{comment}}</blockquote>${btn("Reply")}`,
    text: "{{actorName}} mentioned you on {{taskKey}} · {{taskTitle}}:\n\n\"{{comment}}\"\n\n{{link}}",
  },
  {
    key: "notifications.commented", module: "notifications", name: "New comment", description: "Sent to the task's assignee and creator (if their \"email on comment\" preference is on).",
    variables: [{ name: "name", description: "Recipient's name", sample: "Natasha" }, { name: "actorName", description: "Who commented", sample: "Steve Rogers" }, { name: "taskKey", description: "Task key", sample: "OPS-112" }, { name: "taskTitle", description: "Task title", sample: "Prepare the briefing" }, { name: "comment", description: "Comment text", sample: "Looks good to me." }, { name: "link", description: "Link to the task", sample: "https://portal.avengers.com/#task/t1" }],
    subject: "{{actorName}} commented on {{taskKey}}",
    html: `<p>{{actorName}} commented on <strong>{{taskKey}} · {{taskTitle}}</strong>:</p>
<blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid {{primaryColor}};background:#fafaf9;color:#3f3e3a">{{comment}}</blockquote>${btn("Open task")}`,
    text: "{{actorName}} commented on {{taskKey}} · {{taskTitle}}:\n\n\"{{comment}}\"\n\n{{link}}",
  },
  {
    key: "system.test", module: "system", name: "Test email", description: "Sent by the \"Send test\" buttons in the console.",
    variables: [{ name: "providerName", description: "Provider used for the test", sample: "Primary SMTP" }],
    subject: "Test email from {{productName}}",
    html: `<h1 style="font-size:20px;margin:0 0 12px">It works 🎉</h1>
<p>This test was sent from {{productName}} through <strong>{{providerName}}</strong>. Email delivery is configured correctly.</p>`,
    text: "This test was sent from {{productName}} through {{providerName}}. Email delivery is configured correctly.",
  },
];

export const ALL_TEMPLATES = [...TEMPLATES, LAYOUT];
export const templateDef = (key: string) => ALL_TEMPLATES.find((t) => t.key === key) ?? null;

/* ------------------------------------------------------------------ renderer */
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function render(tpl: string, data: Record<string, unknown>, mode: "html" | "text") {
  const val = (k: string) => {
    const v = data[k.trim()];
    return v == null ? "" : String(v);
  };
  // conditionals (non-nested is enough for email copy; nested blocks are processed inside-out)
  let out = tpl;
  const re = /\{\{#if\s+([\w.]+)\s*\}\}((?:(?!\{\{#if)[\s\S])*?)(?:\{\{else\}\}((?:(?!\{\{#if)[\s\S])*?))?\{\{\/if\}\}/;
  for (let i = 0; i < 50 && re.test(out); i++) out = out.replace(re, (_m, k, a, b = "") => (val(k) ? a : b));
  out = out.replace(/\{\{\{\s*([\w.]+)\s*\}\}\}/g, (_m, k) => val(k));
  out = out.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, k) => (mode === "html" ? escHtml(val(k)) : val(k)));
  return out;
}

/** Variables used in a template that aren't provided (to warn in the editor). */
export function unknownVariables(def: TemplateDef, ...parts: string[]) {
  const known = new Set([...def.variables.map((v) => v.name), ...BRAND_VARS.map((v) => v.name), "primaryColor", "logoUrl", "copyright", "subject"]);
  const used = new Set<string>();
  for (const p of parts) for (const m of p.matchAll(/\{\{\{?\s*(?:#if\s+)?([\w.]+)\s*\}?\}\}/g)) if (!["else"].includes(m[1])) used.add(m[1]);
  return [...used].filter((u) => !known.has(u));
}

export const sampleData = (def: TemplateDef) => Object.fromEntries(def.variables.map((v) => [v.name, v.sample]));
