import { z } from "zod";

export const Email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);
/** Mirrors the SPA rule: 10+ characters including a number or symbol. */
export const Password = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(200)
  .regex(/[0-9\W_]/, "Include a number or symbol");
export const Name = z.string().trim().min(1, "Enter your name").max(120);

/**
 * PATCH variant of an object schema: every field optional and *without* its default
 * (zod v4's .partial() still applies defaults, which would overwrite fields the client didn't send).
 */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, f] of Object.entries(schema.shape)) {
    let inner = f as z.ZodType;
    while (inner instanceof z.ZodDefault) inner = inner.unwrap() as z.ZodType;
    shape[k] = inner.optional();
  }
  return z.object(shape) as unknown as z.ZodType<Partial<z.output<z.ZodObject<T>>>>;
}
