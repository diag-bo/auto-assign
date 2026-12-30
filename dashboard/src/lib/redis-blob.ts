import { gzipSync, gunzipSync } from "node:zlib";

// Big shared values are stored gzipped: every warm instance re-reads them whole after a
// change, and Redis bandwidth is capped at 10 GB a month (hit on 2026-10-12). Gzip takes
// JSON like ours to about a tenth for ~2 ms to unpack. Plain JSON still reads.
const GZ_PREFIX = "gz1:";

export const packBlob = (v: unknown) => GZ_PREFIX + gzipSync(JSON.stringify(v)).toString("base64");

export function unpackBlob<T>(raw: unknown): T | null {
  if (typeof raw === "string" && raw.startsWith(GZ_PREFIX)) {
    return JSON.parse(gunzipSync(Buffer.from(raw.slice(GZ_PREFIX.length), "base64")).toString("utf8")) as T;
  }
  return (raw ?? null) as T | null;
}
