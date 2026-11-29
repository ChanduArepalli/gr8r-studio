import type { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { body, json, route } from "@/lib/http";
import { platform, requireSuperAdmin, secret } from "@/lib/platform";
import { driverFor, storage } from "@/lib/storage";

/**
 * Tests a storage configuration by writing, reading and deleting a probe object.
 * With no body it tests the active driver; with { driver, s3... } it tests unsaved settings
 * (the stored secret is used when s3SecretAccessKey is omitted).
 */
export const POST = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const v = await body(req, z.object({
    driver: z.enum(["local", "s3", "active"]).default("active"),
    s3Bucket: z.string().optional(), s3Region: z.string().optional(), s3Endpoint: z.string().optional(), s3ForcePathStyle: z.boolean().optional(),
    s3AccessKeyId: z.string().optional(), s3SecretAccessKey: z.string().optional(), s3Prefix: z.string().optional(), s3Sse: z.string().optional(),
  }));
  const st = (await platform()).settings.storage;
  const d = v.driver === "active" ? await storage()
    : v.driver === "local" ? driverFor({ driver: "local" })
    : driverFor({ driver: "s3", s3: {
        bucket: v.s3Bucket ?? st.s3Bucket, region: v.s3Region ?? st.s3Region, endpoint: (v.s3Endpoint ?? st.s3Endpoint) || undefined,
        forcePathStyle: v.s3ForcePathStyle ?? st.s3ForcePathStyle, accessKeyId: (v.s3AccessKeyId ?? st.s3AccessKeyId) || undefined,
        secretAccessKey: v.s3SecretAccessKey || (await secret("storage", "s3SecretAccessKey")) || undefined, prefix: v.s3Prefix ?? st.s3Prefix, sse: v.s3Sse ?? st.s3Sse } });
  const key = `zz/probe-${randomBytes(16).toString("base64url")}`;
  const payload = new TextEncoder().encode("storage-probe");
  const steps: Record<string, string> = {};
  const started = Date.now();
  try {
    await d.check(); steps.connect = "ok";
    await d.put(key, payload, "text/plain"); steps.write = "ok";
    const got = await d.get(key);
    const text = await new Response(got.stream).text();
    steps.read = text === "storage-probe" ? "ok" : "content mismatch";
    await d.del(key); steps.delete = "ok";
  } catch (e) {
    steps.error = (e as Error).message;
  }
  const ok = !steps.error && Object.values(steps).every((s) => s === "ok");
  return json({ ok, driver: d.name, steps, ms: Date.now() - started }, ok ? 200 : 502);
});
