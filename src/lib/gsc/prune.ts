import type { Table } from "dexie";
import { db } from "@/lib/db";
import { allowShrinkOnNextSave, subscribeSync, suspendSync, type SyncStatus } from "@/lib/vault";

// ---------------------------------------------------------------------------
// Remove Search Console data for every client except the ones kept.
//
// WHY. GSC data used to be stored as one full copy per date range per client,
// and the daily refresh added another copy every day for every client. By
// 2026-09-24 that was 1.45M rows in one browser, too big for the whole-database
// save to upload at all, which is why a month of hand-entered work never
// reached the server. Every one of those rows can be downloaded again from
// Google, and the server now keeps GSC history itself, so the copies in the
// browser are the one thing that can safely go.
//
// SCOPE IS THE WHOLE POINT. Only the tables in GSC_TABLES are opened for
// writing. Links, backlinks, the marketplace, work items, profiles, intake
// answers — every other table — are counted before and after, and the save is
// refused if any of those counts moved.
//
// Deleting ~1.4M rows is far past the server's "this looks like an accident"
// threshold, so the save is sent with the explicit shrink override, and the
// server snapshots the previous file as a pre-shrink backup before replacing it.
// ---------------------------------------------------------------------------

/** Every table that holds Search Console data, and nothing else. */
export const GSC_TABLES = [
  "snapshot",
  "queryRow",
  "pageRow",
  "dateRow",
  "queryPageRow",
  "deviceRow",
  "countryRow",
  "rankFact", // the SERP Tracker's per-day positions: GSC [date, query], local-only
] as const;

/** Tables whose rows belong to one snapshot (everything but rankFact). */
const SNAPSHOT_SCOPED = new Set(["queryRow", "pageRow", "dateRow", "queryPageRow", "deviceRow", "countryRow"]);

/** Per-browser UI state, which may legitimately change while this runs. */
const VOLATILE = new Set(["viewState", "marketplaceImportRun"]);

export interface GscHoldings {
  projectId: string;
  name: string;
  snapshots: number;
  rows: number;
}

const gscTables = (): Table[] => GSC_TABLES.map((n) => db.table(n));

/** How much GSC data this browser holds per client. Counting only; no rows are read. */
export async function gscHoldings(): Promise<GscHoldings[]> {
  const projects = await db.project.toArray();
  const out: GscHoldings[] = [];
  for (const p of projects) {
    let rows = 0;
    for (const t of gscTables()) {
      if (t.name === "snapshot") continue;
      rows += await t.where("projectId").equals(p.id).count();
    }
    const snapshots = await db.snapshot.where("projectId").equals(p.id).count();
    out.push({ projectId: p.id, name: p.name, snapshots, rows });
  }
  return out.sort((a, b) => b.rows - a.rows);
}

/**
 * The one snapshot worth keeping for a client: its latest "last 28 days"
 * window — Google's default range and what the app opens on — or, if it has
 * none, its most recent snapshot of any length.
 */
export async function latestRollingSnapshotId(projectId: string): Promise<string | null> {
  const snaps = await db.snapshot.where("projectId").equals(projectId).toArray();
  const days = (a?: string, b?: string) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1 : 0);
  const byRecency = (x: (typeof snaps)[number], y: (typeof snaps)[number]) =>
    (y.rangeEnd ?? "").localeCompare(x.rangeEnd ?? "") || y.importedAt - x.importedAt;
  const rolling = snaps.filter((s) => days(s.rangeStart, s.rangeEnd) === 28).sort(byRecency);
  return (rolling[0] ?? [...snaps].sort(byRecency)[0])?.id ?? null;
}

export interface PruneReport {
  kept: string[];
  removedRows: Record<string, number>;
  keptRows: Record<string, number>;
  /** Row counts of every non-GSC table, identical before and after. */
  untouched: Record<string, number>;
  saveStatus: SyncStatus;
}

async function countTables(tables: Table[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) out[t.name] = await t.count();
  return out;
}

/** Resolve when the vault reaches a settled status, or after `ms`. */
function settledStatus(ms: number): Promise<SyncStatus> {
  return new Promise((resolve) => {
    let seenSaving = false;
    let last: SyncStatus = "off";
    const timer = setTimeout(() => {
      unsub();
      resolve(last);
    }, ms);
    const unsub = subscribeSync((s) => {
      last = s;
      if (s === "off") {
        // No server sync in this build (plain local use): nothing to wait for.
        clearTimeout(timer);
        queueMicrotask(() => unsub());
        resolve(s);
        return;
      }
      if (s === "saving") seenSaving = true;
      if (seenSaving && s !== "saving" && s !== "loading") {
        clearTimeout(timer);
        unsub();
        resolve(s);
      }
    });
  });
}

/**
 * Keep GSC data for `keepProjectIds` only; delete it for every other client.
 * With `oneSnapshotEach`, a kept client also keeps only its latest 28-day
 * snapshot (its SERP Tracker history is not a snapshot and stays whole).
 * All GSC tables change in ONE transaction, so an interruption leaves the data
 * exactly as it was.
 */
export async function keepGscOnlyFor(keepProjectIds: string[], opts: { oneSnapshotEach?: boolean } = {}): Promise<PruneReport> {
  const projects = await db.project.toArray();
  const byId = new Map(projects.map((p) => [p.id, p]));
  for (const id of keepProjectIds) if (!byId.has(id)) throw new Error(`No project with id ${id}`);

  let keepSnapshots: Set<string> | null = null;
  if (opts.oneSnapshotEach) {
    keepSnapshots = new Set();
    for (const id of keepProjectIds) {
      const snap = await latestRollingSnapshotId(id);
      if (snap) keepSnapshots.add(snap);
    }
  }
  const keepRow = (t: Table, r: { id?: string; snapshotId?: string }) =>
    !keepSnapshots ||
    (t.name === "snapshot" ? keepSnapshots.has(r.id ?? "") : !SNAPSHOT_SCOPED.has(t.name) || keepSnapshots.has(r.snapshotId ?? ""));

  const gscNames = new Set<string>(GSC_TABLES);
  const others = db.tables.filter((t) => !gscNames.has(t.name) && !VOLATILE.has(t.name));
  const untouchedBefore = await countTables(others);
  const gscBefore = await countTables(gscTables());

  const release = suspendSync({ markDirty: true });
  try {
    await db.transaction("rw", gscTables(), async () => {
      for (const t of gscTables()) {
        const kept = keepProjectIds.length
          ? (await t.where("projectId").anyOf(keepProjectIds).toArray()).filter((r) => keepRow(t, r))
          : [];
        await t.clear();
        if (kept.length) await t.bulkAdd(kept);
      }
    });
  } finally {
    release();
  }

  const untouchedAfter = await countTables(others);
  const moved = Object.keys(untouchedBefore).filter((k) => untouchedBefore[k] !== untouchedAfter[k]);
  if (moved.length) {
    // Should be impossible — those tables were never opened for writing — but
    // if it ever happens, nothing is sent to the server.
    throw new Error(`Stopped before saving: non-GSC tables changed (${moved.join(", ")}). Nothing was uploaded.`);
  }
  const gscAfter = await countTables(gscTables());

  const saved = settledStatus(10 * 60 * 1000);
  allowShrinkOnNextSave();
  const saveStatus = await saved;

  return {
    kept: keepProjectIds.map((id) => byId.get(id)!.name),
    removedRows: Object.fromEntries(Object.keys(gscBefore).map((k) => [k, gscBefore[k] - gscAfter[k]])),
    keptRows: gscAfter,
    untouched: untouchedAfter,
    saveStatus,
  };
}
