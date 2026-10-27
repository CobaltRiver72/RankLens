// ---------------------------------------------------------------------------
// Adaptive depth, on the server (src/lib/rank/adaptiveDepth.ts has the rules): after Google checks are stored, each tracked keyword's own
// depth follows its ranking, both ways.
//
// Every Google check ends in the market store (scheduled passes, Claude's jobs, and the app's own checks once the scheduler mirrors them in),
// so ONE pass over the store covers all of them: it reads the good organic checks stored since its cursor, in the order they were stored, gives
// each to `adaptDepth` with the checks before it, and writes the depth and the note (`depthAuto`) to the keyword in the vault. The write goes
// through the vault's patch route under the actor "depth-auto", so the activity log (and the Change Log) record it with before → after.
//
// Only a keyword that is tracked and scheduled is touched, for the place it is tracked at and a device it is checked on (a one-off check of the
// same keyword in another city says nothing about it). A depth set by hand, and a client with "Adjust depth automatically" off, are never
// changed. Nothing is deleted and nothing is bought: a changed depth only decides what the NEXT scheduled check reads.
//
// The first pass reads the last three days of checks; after that, only what is new.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { adaptDepth, applyDepthChange, autoDepthOn, isManualDepth } from "../src/lib/rank/adaptiveDepth.ts";
import { effectiveSchedule, keywordDevices } from "../src/lib/rank/schedule.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { readSerp } from "../src/lib/rank/serpRead.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

export const DEPTH_ACTOR = "depth-auto";
const DAY = 86_400_000;
const FIRST_LOOK_BACK_MS = 3 * DAY;
const PAGE = 2000;
const EARLIER = 3;

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: object[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   store: any,
 *   stateFile: string,
 *   now?: () => number,
 *   log?: Console,
 * }} o
 */
export function createDepthAdapter({ vault, store, stateFile, now = Date.now, log = console }) {
  let state = { version: 1, cursor: null, changes: [] };
  let loaded = false;
  let chain = Promise.resolve();

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const s = JSON.parse(await fs.readFile(stateFile, "utf8"));
      if (s?.version === 1) state = { changes: [], ...s };
    } catch {
      /* first pass */
    }
  }
  async function save() {
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state), "utf8");
    await fs.rename(tmp, stateFile);
  }

  const positionOf = (items, p) => readSerp(items ?? [], { domain: projectDomain(p) ?? null, phone: p.business?.telephone ?? null, name: p.business?.gmbName ?? null }).position;

  /** The good checks of the same keyword, place and device just before one, newest first. */
  function earlierOf(p, row) {
    const rows = store.history(row.project, row.keyword, { from: row.checkedAt - 30 * DAY, to: row.checkedAt - 1, location: row.location, device: row.device, items: 100, limit: 400 });
    return rows
      .filter((r) => !r.error && !r.suspect)
      .sort((a, b) => b.checkedAt - a.checkedAt)
      .slice(0, EARLIER)
      .map((r) => ({ position: positionOf(r.items, p), scheduled: r.source === "schedule" }));
  }

  async function writeChanges(changed) {
    let snap = await vault.read(["trackedKeyword"]);
    if (!snap) return { wrote: 0, failed: "no vault" };
    for (let attempt = 0; attempt < 4; attempt++) {
      const fresh = new Map((snap.tables.trackedKeyword || []).map((k) => [k.id, k]));
      const ops = [];
      for (const [id, c] of changed) {
        const cur = fresh.get(id);
        // Changed by hand in the meantime: the owner's depth stands.
        if (!cur || (isManualDepth(cur) && cur.depth !== c.row.depth)) continue;
        const row = { ...cur, ...(c.row.depth != null ? { depth: c.row.depth } : {}), depthAuto: c.row.depthAuto, updatedAt: now(), updatedBy: "schedule" };
        if (c.row.depth == null) delete row.depth;
        ops.push({ op: "put", table: "trackedKeyword", keyPath: "id", row });
      }
      if (!ops.length) return { wrote: 0 };
      const res = await vault.patch(ops, snap.mtimeMs);
      if (res.ok) return { wrote: ops.length };
      if (res.status !== 412) return { wrote: 0, failed: `HTTP ${res.status}${res.body?.code ? ` (${res.body.code})` : ""}` };
      snap = (await vault.read(["trackedKeyword"])) ?? snap; // someone saved in between: read again and put again
    }
    return { wrote: 0, failed: "the vault kept changing" };
  }

  async function pass() {
    await load();
    const out = { at: now(), looked: 0, changed: 0 };
    const snap = await vault.read(["project", "trackedKeyword"]);
    if (!snap) return { ...out, note: "no vault yet" };
    const since = state.cursor == null ? now() - FIRST_LOOK_BACK_MS : 0;
    const projects = new Map((snap.tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt).map((p) => [p.id, p]));
    const roster = new Map();
    for (const k of snap.tables.trackedKeyword || []) if (k?.status === "active") roster.set(`${k.projectId}|${rosterKey(k.query)}`, k);
    const working = new Map(); // keyword id → { row (the keyword as changed so far) }
    const log2 = [];
    // The newest stored check BEFORE reading: whatever is stored while this pass runs is read by the next one.
    const head = store.lastCheckCursor();
    let cursor = state.cursor ?? 0;
    for (;;) {
      const rows = store.organicChecksAfter(cursor, { since, limit: PAGE });
      if (!rows.length) break;
      for (const row of rows) {
        cursor = row.rid;
        const p = projects.get(row.project);
        const base = roster.get(`${row.project}|${rosterKey(row.keyword)}`);
        if (!p || !base) continue;
        const k = working.get(base.id)?.row ?? base;
        if (!autoDepthOn(p.rankSchedule) || !effectiveSchedule(p, k)) continue;
        const place = toSerpLocation(k.location)?.locationName;
        if (!place || place.toLowerCase() !== String(row.location).toLowerCase()) continue;
        if (!keywordDevices(p, k).includes(row.device)) continue;
        out.looked++;
        const change = adaptDepth({
          clientDepth: p.rankSchedule?.depth,
          keyword: k,
          autoOn: true,
          check: { position: positionOf(row.items, p), read: row.depth, at: row.checkedAt, scheduled: row.source === "schedule" },
          before: earlierOf(p, row),
        });
        if (!change) continue;
        working.set(base.id, { row: applyDepthChange(k, change, now()) });
        log2.push({ client: p.id, keyword: k.query, from: change.auto.from, to: change.auto.to, reason: change.auto.reason, at: change.auto.at });
      }
      if (rows.length < PAGE) break;
    }
    cursor = Math.max(cursor, head);
    // Written only when something changed; a failed write leaves the cursor where it was, so the next pass reads these checks again.
    if (working.size) {
      const w = await writeChanges(new Map([...working].map(([id, v]) => [id, { row: v.row }])));
      if (w.failed) {
        log.warn?.(`[depth] not saved: ${w.failed}`);
        return { ...out, error: w.failed };
      }
      out.changed = w.wrote;
      state.changes = [...log2.reverse(), ...(state.changes || [])].slice(0, 100);
    }
    state.cursor = cursor;
    state.lastRunAt = out.at;
    await save().catch(() => {});
    if (out.changed) log.log?.(`[depth] ${out.changed} keyword depth(s) changed automatically`);
    return out;
  }

  return {
    /** One pass, after Google checks were stored. Passes run one at a time; a second call waits for the first. */
    run() {
      const next = chain.then(pass, pass);
      chain = next.catch(() => {});
      return next.catch((e) => {
        log.warn?.(`[depth] ${e?.message || e}`);
        return { error: String(e?.message || e) };
      });
    },
    /** What the adapter has done lately (the scheduler's status shows it). */
    status() {
      return { cursor: state.cursor ?? null, lastRunAt: state.lastRunAt ?? null, recent: (state.changes || []).slice(0, 10) };
    },
  };
}
