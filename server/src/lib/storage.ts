/**
 * Blob storage with two interchangeable drivers:
 *
 *   STORAGE_DRIVER=local  Files on disk under UPLOAD_DIR. In Docker this is a bind mount of a host
 *                         (VM) folder, e.g. /srv/gr8r/media:/app/uploads, shared by every API
 *                         replica on that VM and trivially backed up / rsynced.
 *   STORAGE_DRIVER=s3     Any S3-compatible service: AWS S3, MinIO, Cloudflare R2, Wasabi, Backblaze B2.
 *                         S3_BUCKET, S3_REGION, S3_ENDPOINT (non-AWS), S3_ACCESS_KEY_ID,
 *                         S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE=true for MinIO, S3_PREFIX.
 *
 * Keys are opaque random ids; the database stores the key, never a path or URL.
 */
import { mkdir, writeFile, unlink, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } from "@aws-sdk/client-s3";

export type Blob = { key: string; sha256: string };
export interface Driver {
  name: "local" | "s3";
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ size: number; stream: ReadableStream }>;
  del(key: string): Promise<void>;
  check(): Promise<void>;
}

const KEY_RE = /^[a-z0-9]{2}\/[A-Za-z0-9_-]{20,}$/;

type S3Config = { bucket: string; region: string; endpoint?: string; forcePathStyle: boolean; accessKeyId?: string; secretAccessKey?: string; prefix: string; sse: string };

function localDriver(): Driver {
  const root = path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR ?? "./uploads");
  const p = (key: string) => {
    if (!KEY_RE.test(key)) throw new Error("bad storage key");
    return path.join(/*turbopackIgnore: true*/ root, key);
  };
  return {
    name: "local",
    async put(key, data) {
      await mkdir(path.dirname(p(key)), { recursive: true });
      await writeFile(p(key), data, { flag: "wx", mode: 0o640 });
    },
    async get(key) {
      const s = await stat(p(key));
      return { size: s.size, stream: Readable.toWeb(createReadStream(p(key))) as ReadableStream };
    },
    async del(key) {
      try {
        await unlink(p(key));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    },
    async check() {
      await mkdir(root, { recursive: true });
      await stat(root);
    },
  };
}

function s3Driver(c: S3Config): Driver {
  const bucket = c.bucket;
  if (!bucket) throw new Error("S3 bucket is not configured");
  const prefix = c.prefix.replace(/^\/|\/$/g, "");
  const client = new S3Client({
    region: c.region || "us-east-1",
    endpoint: c.endpoint || undefined,
    forcePathStyle: c.forcePathStyle,
    credentials: c.accessKeyId ? { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey ?? "" } : undefined, // else default chain (instance role)
  });
  const k = (key: string) => {
    if (!KEY_RE.test(key)) throw new Error("bad storage key");
    return prefix ? `${prefix}/${key}` : key;
  };
  return {
    name: "s3",
    async put(key, data, contentType) {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: k(key), Body: data, ContentType: contentType,
        ServerSideEncryption: (c.sse as "AES256" | "aws:kms") || undefined,
      }));
    },
    async get(key) {
      const o = await client.send(new GetObjectCommand({ Bucket: bucket, Key: k(key) }));
      return { size: Number(o.ContentLength ?? 0), stream: o.Body!.transformToWebStream() };
    },
    async del(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: k(key) }));
    },
    async check() {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    },
  };
}

/**
 * Active driver. Configured by super admins in Platform → Storage; "env" (the default) falls back
 * to STORAGE_DRIVER / S3_* environment variables. Rebuilt whenever the configuration changes.
 */
const g = globalThis as unknown as { __gr8rStorage?: { key: string; d: Driver } };
export async function storage(): Promise<Driver> {
  const { platform, secret } = await import("./platform");
  const st = (await platform()).settings.storage;
  let cfg: { driver: "local" | "s3"; s3?: S3Config };
  if (st.driver === "env") {
    cfg = (process.env.STORAGE_DRIVER ?? "local") === "s3"
      ? { driver: "s3", s3: { bucket: process.env.S3_BUCKET ?? "", region: process.env.S3_REGION ?? "us-east-1", endpoint: process.env.S3_ENDPOINT || undefined,
          forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true", accessKeyId: process.env.S3_ACCESS_KEY_ID || undefined,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || undefined, prefix: process.env.S3_PREFIX ?? "", sse: process.env.S3_SSE === "none" ? "" : process.env.S3_SSE ?? "" } }
      : { driver: "local" };
  } else if (st.driver === "s3") {
    cfg = { driver: "s3", s3: { bucket: st.s3Bucket, region: st.s3Region, endpoint: st.s3Endpoint || undefined, forcePathStyle: st.s3ForcePathStyle,
      accessKeyId: st.s3AccessKeyId || undefined, secretAccessKey: (await secret("storage", "s3SecretAccessKey")) || undefined, prefix: st.s3Prefix, sse: st.s3Sse } };
  } else cfg = { driver: "local" };
  const key = JSON.stringify(cfg);
  if (g.__gr8rStorage?.key !== key) g.__gr8rStorage = { key, d: cfg.driver === "s3" ? s3Driver(cfg.s3!) : localDriver() };
  return g.__gr8rStorage.d;
}

/** Builds a driver from explicit settings without activating it (for "Test connection"). */
export function driverFor(cfg: { driver: "local" } | { driver: "s3"; s3: S3Config }) {
  return cfg.driver === "s3" ? s3Driver(cfg.s3) : localDriver();
}
export type { S3Config };

export async function putBlob(data: Uint8Array, contentType = "application/octet-stream"): Promise<Blob> {
  const id = randomBytes(18).toString("base64url");
  const key = `${id.slice(0, 2).toLowerCase().replace(/[^a-z0-9]/g, "0")}/${id}`;
  await (await storage()).put(key, data, contentType);
  return { key, sha256: createHash("sha256").update(data).digest("hex") };
}
export const readBlob = async (key: string) => (await storage()).get(key);

/** Deletes now; if that fails, leaves a tombstone for the worker to retry. */
export async function deleteBlob(key: string) {
  try {
    await (await storage()).del(key);
  } catch {
    const { sql } = await import("./db");
    await sql()`INSERT INTO blob_deletions (storage_key) VALUES (${key}) ON CONFLICT DO NOTHING`.catch(() => {});
  }
}

const KIND: [RegExp, string][] = [
  [/\.fig$/i, "fig"], [/\.pdf$/i, "pdf"], [/\.(png|jpe?g|gif|webp|svg|avif)$/i, "img"], [/\.(zip|rar|7z|tar|gz)$/i, "zip"],
  [/\.(xlsx?|csv|numbers|ods)$/i, "sheet"], [/\.(docx?|pages|odt|rtf|txt|md)$/i, "doc"],
  [/\.(json|js|ts|py|go|rb|java|html|css|sql|ya?ml)$/i, "code"], [/\.(mp4|mov|webm)$/i, "video"],
];
export const fileKind = (name: string) => KIND.find(([re]) => re.test(name))?.[1] ?? "file";
