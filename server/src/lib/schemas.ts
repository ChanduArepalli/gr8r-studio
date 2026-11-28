import { z } from "zod";

export const Email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);
/** Mirrors the SPA rule: 10+ characters including a number or symbol. */
export const Password = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(200)
  .regex(/[0-9\W_]/, "Include a number or symbol");
export const Name = z.string().trim().min(1, "Enter your name").max(120);
