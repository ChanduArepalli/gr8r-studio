import type { Db } from "./db";
import { conflict } from "./errors";

export const DEFAULT_TEAMS = [
  { name: "Design", icon: "palette", color: "#8662C9", description: "Product design, brand, and research" },
  { name: "Engineering", icon: "code", color: "#3B82C4", description: "Web, mobile, and platform engineering" },
  { name: "Marketing", icon: "megaphone", color: "#C54B78", description: "Campaigns, content, and growth" },
  { name: "Product", icon: "target", color: "#C48A1E", description: "Roadmap, planning, and QA" },
];

export async function createWorkspace(db: Db, ownerId: string, v: { name: string; url: string; color?: string; withTeams?: boolean }) {
  const [taken] = await db`SELECT 1 FROM workspaces WHERE url = ${v.url}`;
  if (taken) throw conflict("That workspace URL is taken");
  const [w] = await db<{ id: string }[]>`
    INSERT INTO workspaces (name, url, color, plan, created_by) VALUES (${v.name}, ${v.url}, ${v.color ?? "#2F2E2A"}, 'Free', ${ownerId})
    RETURNING id`;
  await db`INSERT INTO workspace_members (workspace_id, user_id, role, status) VALUES (${w.id}, ${ownerId}, 'owner', 'active')`;
  if (v.withTeams !== false) {
    for (const t of DEFAULT_TEAMS)
      await db`INSERT INTO teams (workspace_id, name, icon, color, description) VALUES (${w.id}, ${t.name}, ${t.icon}, ${t.color}, ${t.description})`;
  }
  return w.id;
}
