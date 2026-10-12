// Paging for every /api/v1 list (docs/LINKMAP-API-CONTRACT.md §7): `?cursor=&limit=` (limit ≤ 1000, default 200), the cursor an opaque
// offset. Its own file so the read API and the queue's routes page the same way without one importing the other.

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 200;

/** A page of a list: `cursor` is an opaque offset. A bad cursor is 400. */
export function pageOf(rows, url) {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_LIMIT));
  let offset = 0;
  const c = url.searchParams.get("cursor");
  if (c) {
    const n = Number(Buffer.from(c, "base64url").toString("utf8"));
    if (!Number.isInteger(n) || n < 0) throw Object.assign(new Error("bad cursor"), { status: 400, code: "bad-request" });
    offset = n;
  }
  const items = rows.slice(offset, offset + limit);
  const next = offset + limit < rows.length ? Buffer.from(String(offset + limit)).toString("base64url") : null;
  return { items, nextCursor: next, total: rows.length };
}
