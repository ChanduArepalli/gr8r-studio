import { z } from "zod";

export const uuid = z.string().uuid();
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected #RRGGBB");
export const key = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, "2–10 chars, letters/digits, starting with a letter");
export const priority = z.enum(["none", "low", "medium", "high", "urgent"]);
export const projectStatus = z.enum(["planned", "active", "paused", "completed", "cancelled"]);
export const statusCategory = z.enum(["backlog", "todo", "in_progress", "review", "done", "cancelled"]);
export const workspaceRole = z.enum(["owner", "admin", "member", "guest"]);

export const pagination = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
};

/** Comma-separated or repeated query params -> string[] */
export const listParam = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : v.split(",")).filter(Boolean)));

export const boolParam = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true" || v === "1"));
