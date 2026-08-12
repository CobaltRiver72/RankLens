// ---------------------------------------------------------------------------
// Vendor tags — normalization, add-only merging, and the two OPERATOR-INVOKED
// one-shot backfills.
//
// Tags exist to re-segment a 14,643-row directory by the service vertical each
// vendor is relevant to (PPF, ceramic coating, window tint, …). They're stored
// as a plain string[] on LinkVendor with no Dexie index, because filtering runs
// over the rows useLiveQuery already holds in memory — 14k Array.some calls is
// sub-millisecond, and an index would have cost a schema migration for nothing.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";
import { suspendSync, flushSync } from "@/lib/vault";

/** Rows per write batch. Big enough that 14k rows is ~15 transactions, small enough that no single transaction is long-lived. */
const BACKFILL_BATCH = 1000;

/**
 * Trim, drop empties, dedupe case-insensitively keeping the FIRST spelling seen.
 *
 * Case-insensitive dedupe is the whole point: "PPF" typed three ways is three
 * filter entries over the same 3,000 vendors, and nobody notices until the
 * counts don't add up. First-seen casing wins so the presets (which are always
 * offered first) set the canonical spelling, and a free-text variant folds into
 * them rather than the other way round.
 */
export function normalizeTags(input: readonly (string | undefined | null)[] | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const t = (raw ?? "").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/**
 * ADD-only union. An import applies its tags to every vendor it touches, and a
 * vendor may already be tagged from a different client's campaign — replacing
 * would silently delete that segmentation, which is unrecoverable work.
 */
export function mergeTags(existing: readonly string[] | undefined, incoming: readonly string[] | undefined): string[] {
  return normalizeTags([...(existing ?? []), ...(incoming ?? [])]);
}

export function hasTag(v: LinkVendor, tag: string): boolean {
  const key = tag.trim().toLowerCase();
  return (v.tags ?? []).some((t) => t.trim().toLowerCase() === key);
}

/** Matches if the vendor carries ANY of the selected tags (OR, not AND) — the useful default when re-segmenting. */
export function matchesAnyTag(v: LinkVendor, tags: readonly string[]): boolean {
  if (tags.length === 0) return true;
  const keys = new Set((v.tags ?? []).map((t) => t.trim().toLowerCase()));
  return tags.some((t) => keys.has(t.trim().toLowerCase()));
}

/** Every distinct tag in use, with a count, sorted by count desc then alphabetically — the tag filter's own option list. */
export function tagCounts(vendors: readonly LinkVendor[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const v of vendors) {
    for (const raw of v.tags ?? []) {
      const t = raw.trim();
      if (!t) continue;
      const key = t.toLowerCase();
      const cur = counts.get(key);
      if (cur) cur.count += 1;
      else counts.set(key, { tag: t, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// --- operator-invoked backfills --------------------------------------------
//
// Both functions below are reachable ONLY from devConsole.ts's
// window.__ranklens (dev builds only). Neither is called from a boot path, a
// Dexie upgrade hook, or a useEffect — on purpose. A backfill that runs itself
// rewrites 14,643 rows the first time the app happens to load, with no
// confirmation and no way to say no.

/**
 * Add `tag` to every vendor that lacks it.
 *
 * Never replaces existing tags, never touches any field but `tags`/`updatedAt`,
 * and is idempotent — a second call returns `{updated: 0, alreadyTagged: n}`.
 *
 * Batched bulkPut under a sync suspension with exactly one flush at the end:
 * per-row writes would each arm a full-database snapshot (~15MB dump + PUT +
 * server-side re-parses), so 14k of them would saturate the dev server for
 * minutes to accomplish one logical change.
 */
export async function backfillTag(tag: string): Promise<{ updated: number; alreadyTagged: number }> {
  const clean = tag.trim();
  if (!clean) throw new Error("backfillTag: a non-empty tag is required.");

  const release = suspendSync({ markDirty: true });
  let updated = 0;
  let alreadyTagged = 0;
  try {
    const all = await db.linkVendor.toArray();
    const now = Date.now();
    let batch: LinkVendor[] = [];
    for (const v of all) {
      if (hasTag(v, clean)) {
        alreadyTagged += 1;
        continue;
      }
      batch.push({ ...v, tags: mergeTags(v.tags, [clean]), updatedAt: now });
      if (batch.length >= BACKFILL_BATCH) {
        await db.linkVendor.bulkPut(batch);
        updated += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await db.linkVendor.bulkPut(batch);
      updated += batch.length;
    }
  } finally {
    // Inside the finally, not after it. Released-but-never-flushed left `dirty`
    // true with no armed save — and poll() early-returns while dirty — so a
    // throw partway through parked the vault in a stale state until some
    // unrelated write or a tab-hide happened to flush it. The rows were safe in
    // IndexedDB; the mirror silently wasn't.
    release();
    await flushSync();
  }
  return { updated, alreadyTagged };
}

/**
 * Normalize the legacy "LinkDetective already answered" evidence onto the real
 * field: stamp `lastLinkDetectiveCheckAt` on rows whose `source` says they were
 * created by a LinkDetective miss but which predate the field.
 *
 * The timestamp used is the row's own `createdAt` — the moment the miss was
 * actually recorded — not `Date.now()`, which would claim we asked today.
 *
 * Optional, not required: vendorPriceCheckedBefore() consults the same legacy
 * source pattern as a permanent fallback, so imports are quota-safe whether or
 * not this ever runs. It exists so the predicate stops depending on a
 * provenance string for rows it can fix.
 */
export async function backfillLinkDetectiveCheckedFromSource(): Promise<{
  stamped: number;
  alreadyStamped: number;
  untouched: number;
}> {
  const release = suspendSync({ markDirty: true });
  let stamped = 0;
  let alreadyStamped = 0;
  let untouched = 0;
  try {
    const all = await db.linkVendor.toArray();
    let batch: LinkVendor[] = [];
    for (const v of all) {
      if (v.lastLinkDetectiveCheckAt != null) {
        alreadyStamped += 1;
        continue;
      }
      if (!/not-?found/i.test(v.source ?? "")) {
        untouched += 1;
        continue;
      }
      batch.push({ ...v, lastLinkDetectiveCheckAt: v.createdAt, updatedAt: Date.now() });
      if (batch.length >= BACKFILL_BATCH) {
        await db.linkVendor.bulkPut(batch);
        stamped += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await db.linkVendor.bulkPut(batch);
      stamped += batch.length;
    }
  } finally {
    release();
    await flushSync(); // same reasoning as backfillTag's
  }
  return { stamped, alreadyStamped, untouched };
}
