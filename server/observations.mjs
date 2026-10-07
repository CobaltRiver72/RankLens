// ---------------------------------------------------------------------------
// Observations: what LinkMap's crawl saw for approved work (docs/LINKMAP-API-CONTRACT.md §11).
//
//   store     lm_observation in the market store's database: one row per (client, work item, crawl snapshot), idempotent
//   handlers  GET watch / POST observations (routes in lmApi.mjs)
//
// Rules (src/lib/siteplan/watch.ts): `live` marks the work item done (the crawl's date) ONLY when every check it was asked about passed; `reverted`
// is a warning, never a reopen; the rest are kept and shown. Evidence kept: the page, the snapshot id, the crawl time, and each check's `observed`
// value capped at 300 characters: never a page body. Writes the vault only to mark a work item done (a small patch).
// ---------------------------------------------------------------------------

import { MAX_ITEMS_PER_POST, OBSERVED_STATES, CHECK_KINDS, CHECK_RESULTS, capObserved, checksOf, crawlDay, latestOf, liveProblem } from "../src/lib/siteplan/watch.ts";
import { ruleBrokenBy } from "../src/lib/placement/guards.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lm_observation (
  client TEXT NOT NULL,
  work_item_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  crawled_at INTEGER NOT NULL,
  engine TEXT,
  state TEXT NOT NULL,
  checks TEXT NOT NULL,
  page_url TEXT,
  received_at INTEGER NOT NULL,
  marked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (client, work_item_id, snapshot_id)
);
CREATE INDEX IF NOT EXISTS lm_observation_item ON lm_observation (client, work_item_id, crawled_at);
`;

const bad = (message, code = "bad-request", status = 400) => Object.assign(new Error(message), { status, code });

export function createObservationStore(db, now = Date.now) {
  db.exec(SCHEMA);
  // A database made before the `marked` column (whether the done mark was written) has the table without it.
  try {
    db.exec("ALTER TABLE lm_observation ADD COLUMN marked INTEGER NOT NULL DEFAULT 0");
  } catch {
    /* already there */
  }
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const out = (r) => ({ marked: !!r.marked, workItemId: r.work_item_id, snapshotId: r.snapshot_id, crawledAt: r.crawled_at, engine: r.engine, state: r.state, checks: JSON.parse(r.checks), pageUrl: r.page_url });
  return {
    /** Keep one observation; the same (item, snapshot) again keeps the first and says so. */
    add(client, o) {
      const info = prep("INSERT OR IGNORE INTO lm_observation (client, work_item_id, snapshot_id, crawled_at, engine, state, checks, page_url, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(String(client), o.workItemId, o.snapshotId, o.crawledAt, o.engine ?? null, o.state, JSON.stringify(o.checks), o.pageUrl ?? null, now());
      return info.changes > 0;
    },
    /** The done mark for this observation was written (or was not needed): a replay must not write it again. */
    setMarked: (client, workItemId, snapshotId) => prep("UPDATE lm_observation SET marked = 1 WHERE client = ? AND work_item_id = ? AND snapshot_id = ?").run(String(client), String(workItemId), String(snapshotId)),
    get: (client, workItemId, snapshotId) => {
      const r = prep("SELECT * FROM lm_observation WHERE client = ? AND work_item_id = ? AND snapshot_id = ?").get(String(client), String(workItemId), String(snapshotId));
      return r ? out(r) : null;
    },
    forItem: (client, workItemId) => prep("SELECT * FROM lm_observation WHERE client = ? AND work_item_id = ? ORDER BY crawled_at, received_at").all(String(client), String(workItemId)).map(out),
    /** The newest observation of every item of a client, with the warning rule. */
    latestByItem(client) {
      const by = new Map();
      for (const r of prep("SELECT * FROM lm_observation WHERE client = ? ORDER BY crawled_at, received_at").all(String(client)).map(out)) {
        if (!by.has(r.workItemId)) by.set(r.workItemId, []);
        by.get(r.workItemId).push(r);
      }
      return new Map([...by].map(([id, rows]) => [id, latestOf(rows)]));
    },
  };
}

/**
 * @param {{
 *   obs: ReturnType<typeof createObservationStore>,
 *   sitePlan: { view(project: object, o?: object): Promise<{ cards: any[] }> },
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: object[], base: number): Promise<{ ok: boolean, status: number }> },
 *   now?: () => number,
 * }} o
 */
export function createObservations({ obs, sitePlan, vault, now = Date.now }) {
  /** The approved, not-dropped work LinkMap's crawl can test, with its checks. Items with no checks are not listed. */
  async function watchItems(project) {
    const [{ cards }, snap] = await Promise.all([sitePlan.view(project, { facts: false }), vault.read(["lmDecision", "workItem"])]);
    const rows = (snap?.tables.lmDecision || []).filter((r) => r?.projectId === project.id);
    const work = (snap?.tables.workItem || []).filter((w) => w?.projectId === project.id);
    const last = obs.latestByItem(project.id);
    const items = [];
    for (const c of cards) {
      if (!["approved", "done", "verified"].includes(c.state)) continue;
      const w = work.find((x) => x.dedupeKey === c.key);
      if (!w || w.status === "dropped") continue;
      const checks = checksOf(c);
      if (!checks.length) continue;
      const row = rows.find((r) => r.key === c.key);
      const l = last.get(w.id);
      items.push({ item: { workItemId: w.id, kind: w.kind, checks, approvedAt: row?.at ?? w.createdAt ?? 0, ...(l ? { lastState: l.latest.state } : {}) }, card: c, work: w });
    }
    return items;
  }

  /** Mark a work item done with the crawl's date (a small vault patch; a conflict is re-read and tried again). */
  async function markDone(workItemId, day, snapshotId, pageUrl) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const snap = await vault.read(["workItem"]);
      const w = (snap?.tables.workItem || []).find((x) => x.id === workItemId);
      if (!w) return "gone";
      if (w.status === "done") return "already";
      const res = await vault.patch([{ op: "put", table: "workItem", keyPath: "id", row: { ...w, status: "done", doneOn: day, doneBy: "evidence", proof: { source: "crawl", at: day, ...(pageUrl ? { url: pageUrl } : {}), note: `LinkMap's crawl, snapshot ${snapshotId}` }, updatedAt: now(), updatedBy: "linkmap", evidence: `Confirmed by LinkMap's crawl on ${day} (snapshot ${snapshotId}).` } }], snap.mtimeMs);
      if (res.ok) return "done";
      if (res.status !== 412) return `failed (HTTP ${res.status})`;
    }
    return "failed (the vault kept changing)";
  }

  async function post(project, body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("The body must be an object.");
    const crawl = body.crawl;
    if (!crawl || typeof crawl !== "object" || typeof crawl.snapshotId !== "string" || !crawl.snapshotId || crawl.snapshotId.length > 200) throw bad("crawl.snapshotId (text) is required.");
    const crawledAt = Date.parse(crawl.crawledAt);
    if (!Number.isFinite(crawledAt)) throw bad("crawl.crawledAt must be a date and time.");
    if (crawledAt > now() + 24 * 3_600_000) throw bad("crawl.crawledAt is in the future.");
    if (crawl.engine !== undefined && !["quick", "full"].includes(crawl.engine)) throw bad('crawl.engine must be "quick" or "full".');
    if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS_PER_POST) throw bad(`items must be a list of at most ${MAX_ITEMS_PER_POST}.`);
    const watch = new Map((await watchItems(project)).map((x) => [x.item.workItemId, x]));
    const accepted = [];
    const ignored = [];
    const seen = new Set();
    for (const it of body.items) {
      const id = typeof it?.workItemId === "string" ? it.workItemId : "";
      if (!id) {
        ignored.push({ workItemId: null, reason: "no workItemId" });
        continue;
      }
      if (seen.has(id)) {
        ignored.push({ workItemId: id, reason: "listed twice in this post" });
        continue;
      }
      seen.add(id);
      const w = watch.get(id);
      if (!w) {
        ignored.push({ workItemId: id, reason: "not on the watch list (unknown, not approved, or no checks)" });
        continue;
      }
      if (!OBSERVED_STATES.includes(it.state)) {
        ignored.push({ workItemId: id, reason: `state must be one of ${OBSERVED_STATES.join(", ")}` });
        continue;
      }
      const checksIn = Array.isArray(it.checks) ? it.checks : [];
      if (checksIn.length > 200 || !checksIn.every((c) => c && CHECK_KINDS.includes(c.check) && CHECK_RESULTS.includes(c.result))) {
        ignored.push({ workItemId: id, reason: `each check needs a check of ${CHECK_KINDS.join(", ")} and a result of pass, fail or cannot_check (at most 200)` });
        continue;
      }
      // `observed` is shown in the app and by the MCP: text that breaks a hard rule is dropped (the check's result is kept).
      const checks = checksIn.map((c) => {
        const seen = c.observed !== undefined && c.observed !== null ? capObserved(c.observed) : null;
        return { check: c.check, result: c.result, ...(seen !== null && !ruleBrokenBy(seen) ? { observed: seen } : {}) };
      });
      if (it.state === "live") {
        // A crawl from before the owner approved the work can't be evidence that it was done: it saw the page as it was.
        if (crawledAt < (w.item.approvedAt ?? 0)) {
          ignored.push({ workItemId: id, reason: `not accepted as live: the crawl (${new Date(crawledAt).toISOString()}) is from before the work was approved (${new Date(w.item.approvedAt).toISOString()})` });
          continue;
        }
        const why = liveProblem(w.item.checks, checks);
        if (why) {
          ignored.push({ workItemId: id, reason: `not accepted as live: ${why}` });
          continue;
        }
      }
      const fresh = obs.add(project.id, { workItemId: id, snapshotId: crawl.snapshotId, crawledAt, engine: crawl.engine ?? null, state: it.state, checks, pageUrl: w.card.url });
      // The stored one counts, whatever a re-post says; a `live` already stored is made sure of (a vault write that failed the first time is tried again).
      const kept = fresh ? { state: it.state } : obs.get(project.id, id, crawl.snapshotId);
      let marked;
      if (kept.state === "live") {
        // Written once. A replay marks again only if the first write never landed (an owner who reopened the item since is not overruled).
        if (fresh || !kept.marked) {
          marked = await markDone(id, crawlDay(kept.crawledAt ?? crawledAt), crawl.snapshotId, w.card.url);
          if (marked === "done" || marked === "already" || marked === "gone") obs.setMarked(project.id, id, crawl.snapshotId);
        } else marked = "already";
      }
      accepted.push({ workItemId: id, state: kept.state, status: fresh ? "recorded" : "replayed", ...(marked ? { workItem: marked } : {}) });
    }
    return { crawl: { snapshotId: crawl.snapshotId }, accepted, ignored };
  }

  return {
    watch: async (project) => (await watchItems(project)).map((x) => x.item),
    post,
  };
}
