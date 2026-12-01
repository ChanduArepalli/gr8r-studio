import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import { brandVariables, LAYOUT, templateDef, unknownVariables } from "@/lib/email-templates";
import { loadTemplate } from "@/lib/mailer";

type P = RouteCtx<{ key: string }>;
const def = async (params: P["params"]) => {
  const { key } = await params;
  const d = templateDef(key);
  if (!d) throw notFound("Email template");
  return d;
};

/** Current template (override or default) plus the default, variables and warnings. */
export const GET = route(async (req: NextRequest, { params }: P) => {
  await requireSuperAdmin(req);
  const d = await def(params);
  const t = await loadTemplate(sql(), d.key);
  return json({
    key: d.key, module: d.module, name: d.name, description: d.description, variables: d.variables, brandVariables,
    subject: t.subject, html: t.html, text: t.text, enabled: t.enabled, customized: t.customized,
    defaults: { subject: d.subject, html: d.html, text: d.text },
    unknownVariables: unknownVariables(d, t.subject, t.html, t.text),
  });
});

const Edit = z.object({ subject: z.string().min(1).max(300), html: z.string().min(1).max(100_000), text: z.string().min(1).max(50_000), enabled: z.boolean().default(true) });

export const PUT = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const d = await def(params);
  const v = await body(req, Edit);
  if (d.key === LAYOUT.key && (!v.html.includes("{{{content}}}") || !v.text.includes("{{{content}}}")))
    throw badRequest("The layout must contain {{{content}}} in both the HTML and the text version");
  if (d.key === LAYOUT.key && !v.enabled) throw badRequest("The layout can't be disabled");
  await tx(async (t) => {
    await t`INSERT INTO email_templates (key, subject, html, text, enabled, version, updated_by, updated_at)
            VALUES (${d.key}, ${v.subject}, ${v.html}, ${v.text}, ${v.enabled}, 1, ${a.user.id}, now())
            ON CONFLICT (key) DO UPDATE SET subject = excluded.subject, html = excluded.html, text = excluded.text, enabled = excluded.enabled,
              version = email_templates.version + 1, updated_by = excluded.updated_by, updated_at = now()`;
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_template_updated", targetType: "email_template", targetId: d.key, metadata: { enabled: v.enabled } });
  });
  return json({ ok: true, unknownVariables: unknownVariables(d, v.subject, v.html, v.text) });
});

/** Reset to the built-in default. */
export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const d = await def(params);
  await tx(async (t) => {
    await t`DELETE FROM email_templates WHERE key = ${d.key}`;
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_template_reset", targetType: "email_template", targetId: d.key });
  });
  return json({ ok: true });
});
