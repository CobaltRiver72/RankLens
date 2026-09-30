// ---------------------------------------------------------------------------
// The file store from the MCP (server/filesApi.mjs): store bytes, get the
// FileRef a record keeps, and a short-lived link to show the user. Tools
// return these links, never the bytes.
// ---------------------------------------------------------------------------

import { authedFetch } from "./vaultSource.mjs";

/** Store one file. @returns {Promise<import("../src/lib/placement/types.ts").FileRef>} */
export async function uploadFile(bytes, contentType, name) {
  const res = await authedFetch("/api/files", {
    method: "POST",
    headers: { "content-type": contentType, ...(name ? { "x-file-name": encodeURIComponent(name) } : {}) },
    body: bytes,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ref) throw new Error(`File store: ${body?.message || `HTTP ${res.status}`}. Nothing was stored.`);
  const { deduped: _d, ...ref } = body.ref;
  return ref;
}

/** A link to the file, good for about 5 minutes. */
export async function fileLink(sha256) {
  const res = await authedFetch(`/api/files/${sha256}?json=1`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`File store: ${body?.message || body?.code || `HTTP ${res.status}`}`);
  return { url: body.url, expiresAt: new Date(body.expiresAt).toISOString() };
}
