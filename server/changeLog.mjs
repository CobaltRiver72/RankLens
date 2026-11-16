// ---------------------------------------------------------------------------
// The change Log of one client (Timeline → Log, and the MCP's change_log): everything done and seen on the client, newest first, from the
// stores on this server, merged without keeping two copies of one record (src/lib/changelog/merge.ts). Each entry carries who, what, before →
// after where the record has it, the cost if it was paid, and the result so far (the rank, clicks or map coverage since it, from the daily
// series the Chart reads, src/lib/changelog/result.ts).
//
// Read-only, in-process, free: the vault (tables + the activity log), the market store, the page watch, LinkMap's patches, the spend ledger.
// It never fetches anything and never spends. Nothing is stored here and nothing is deleted.
// ---------------------------------------------------------------------------

import { buildChangeLog } from "../src/lib/changelog/merge.ts";
import { countBy, filterEntries, pageEntries } from "../src/lib/changelog/filters.ts";
import { measuresFor, resultsFor } from "../src/lib/changelog/result.ts";
import { clientMetrics } from "../src/lib/grid/metrics.ts";
import { dayInZone, setOwnerZone } from "../src/lib/ui/format.ts";
import { guardPayload } from "./lmGuard.mjs";

const DAY = 86_400_000;
/** Tables read for records Claude marked (made before the activity log existed) and the records that carry a dated change. */
const MARKED_TABLES = ["trackedKeyword", "issue", "gamePlanItem", "linkBudget", "playbook", "prRelease", "syndication", "placementKit"];
const RECORD_TABLES = ["annotation", "workItem", "linkPlanItem", "snapshot", "backlinkImport"];
const ACTIVITY_CAP = 20_000;
/** Series asked for per request (each distinct scope and measure once). */
const MAX_SERIES = 40;

/**
 * @param {{
 *   learn: ReturnType<typeof import("./learnData.mjs").createLearnData>,
 *   activity: { read(o: object): Promise<object[]> },
 *   market?: () => any | null, watch?: () => any | null, patches?: () => any | null, spend?: () => any | null, serpJobs?: () => any | null,
 *   zone?: () => Promise<string> | string,
 *   now?: () => number,
 * }} deps
 */
export function createChangeLog(deps) {
  const { learn, activity, now = Date.now } = deps;
  const m = () => deps.market?.() ?? null;
  const w = () => deps.watch?.() ?? null;
  const ps = () => deps.patches?.() ?? null;
  const sp = () => deps.spend?.() ?? null;
  const sj = () => deps.serpJobs?.() ?? null;
  const zone = async () => (deps.zone ? await deps.zone() : "America/Los_Angeles");
  const built = new Map(); // client → { at, entries }

  /** Every entry of a client, before any filter. Kept ten seconds (the Log asks for several things at once). */
  async function all(clientId) {
    const hit = built.get(clientId);
    if (hit && now() - hit.at < 10_000) return hit.entries;
    const tz = await zone();
    setOwnerZone(tz);
    const tables = await learn.tables([...RECORD_TABLES, ...MARKED_TABLES]);
    const t = now();
    const from = t - 400 * DAY;
    const store = m();

    const checks = [];
    if (store) {
      for (const kind of ["organic", "maps", "finder"]) {
        try {
          for (const c of store.checksBetween(clientId, { from, to: t + DAY, kind, items: 0, limit: 20_000 })) checks.push({ id: c.id, keyword: c.keyword, location: c.location, device: c.device, depth: c.depth, checkedAt: c.checkedAt, source: c.source, ...(kind !== "organic" ? { kind } : {}) });
        } catch {
          /* a kind that has no checks */
        }
      }
    }
    let scans = [];
    try {
      // Set-aside scans stay in the Log (it is the record of what was bought and done), marked as set aside.
      scans = store ? store.scansOf(clientId, { limit: 400, includeSetAside: true }).filter((s) => s.status !== "running") : [];
    } catch {
      scans = [];
    }
    let scanAsides = [];
    try {
      scanAsides = store ? store.asideLog(clientId) : [];
    } catch {
      scanAsides = [];
    }
    let checkAsides = [];
    try {
      checkAsides = store ? store.checkAsideLog(clientId) : [];
    } catch {
      checkAsides = [];
    }
    let scanDeletes = [];
    try {
      scanDeletes = store ? store.deleteLog(clientId) : [];
    } catch {
      scanDeletes = [];
    }
    let imports = [];
    try {
      imports = store ? store.currentImports(clientId).map((r) => ({ id: r.id, at: r.started_at, competitor: r.competitor, tool: r.tool, report: r.report, rows: r.rows, fileName: r.file_name, source: r.source })) : [];
    } catch {
      imports = [];
    }
    let gbpEvents = [];
    try {
      gbpEvents = store ? store.events(clientId, { from: 0, to: t + DAY, limit: 5000, kindPrefix: "gbp_" }) : [];
    } catch {
      gbpEvents = [];
    }
    let pageChanges = [];
    try {
      pageChanges = w() ? w().changes(clientId, { from: 0, to: t + DAY, limit: 2000 }) : [];
    } catch {
      pageChanges = [];
    }
    // LinkMap's words are shown: through the hard-rule guard first (as the Timeline does).
    let patches = [];
    try {
      patches = ps() ? guardPayload(ps().patchesOf(clientId)).payload : [];
    } catch {
      patches = [];
    }
    let spend = [];
    try {
      spend = sp() ? sp().runs({ client: clientId, limit: 2000 }) : [];
    } catch {
      spend = [];
    }

    // Google checks a person or Claude started: a row from the moment they are posted (waiting), before any answer is stored.
    let serpJobs = [];
    try {
      serpJobs = sj() ? sj().list(clientId).filter((j) => t - j.startedAt < 3 * DAY).map((j) => ({ id: j.id, startedAt: j.startedAt, source: j.source, label: j.label, depth: j.depth, entries: j.entries.map((e) => ({ keyword: e.keyword, location: e.location, device: e.device, status: e.status, error: e.error, checkId: e.checkId })) })) : [];
    } catch {
      serpJobs = [];
    }

    let activityRows = [];
    try {
      activityRows = await activity.read({ project: clientId, limit: ACTIVITY_CAP, cap: ACTIVITY_CAP });
    } catch {
      activityRows = [];
    }

    const entries = buildChangeLog({
      projectId: clientId,
      tz,
      activity: activityRows,
      records: {
        annotation: tables.annotation,
        workItem: tables.workItem,
        linkPlanItem: tables.linkPlanItem,
        snapshot: tables.snapshot,
        backlinkImport: tables.backlinkImport,
        marked: MARKED_TABLES.map((table) => ({ table, rows: tables[table] ?? [] })),
      },
      spend,
      checks,
      serpJobs,
      scans,
      scanAsides,
      checkAsides,
      scanDeletes,
      imports,
      gbpEvents,
      pageChanges,
      patches,
    });
    if (built.size > 40) built.clear();
    built.set(clientId, { at: now(), entries });
    return entries;
  }

  /** The share of grid points in the top 3, for the scans on a page of entries (reading every scan's points would be the whole store). */
  function addScanShares(entries) {
    const store = m();
    if (!store) return;
    for (const e of entries) {
      if (!e.id.startsWith("scan|") || e.detail?.startsWith("Failed")) continue;
      try {
        const cm = clientMetrics(store.scanPoints(e.id.slice(5)).points);
        if (cm.shareTop3 != null) e.detail = `${e.detail}, in the top 3 at ${Math.round(cm.shareTop3)}% of the points`;
      } catch {
        /* the points are not there */
      }
    }
  }

  /** The result so far on a page of entries, from the same daily series the Chart reads: each (scope, measure) once. */
  async function addResults(clientId, entries, today) {
    const need = entries.filter((e) => measuresFor(e).length);
    if (!need.length) return;
    const memo = new Map();
    let asked = 0;
    const earliest = need.reduce((d, e) => (e.chart.day < d ? e.chart.day : d), today);
    const from = new Date(Math.max(Date.parse(`${earliest}T00:00:00Z`) - 60 * DAY, now() - 800 * DAY)).toISOString().slice(0, 10);
    const seriesOf = async (scope, measure) => {
      const key = `${scope.kind}|${scope.value ?? (scope.values ?? []).join("+")}|${measure}`;
      if (memo.has(key)) return memo.get(key);
      if (asked >= MAX_SERIES) return undefined;
      asked++;
      let pts = null;
      try {
        if (measure === "rank") {
          let s = await learn.series(clientId, "rank", scope, { from, to: today });
          if ((s?.points.length ?? 0) < 3) s = (await learn.series(clientId, "gsc-position", scope, { from, to: today })) ?? s;
          pts = s?.points ?? [];
        } else pts = (await learn.series(clientId, measure, scope, { from, to: today }))?.points ?? [];
      } catch {
        pts = [];
      }
      memo.set(key, pts);
      return pts;
    };
    for (const e of need) {
      const scope = e.resultScope ?? e.subject ?? { kind: "site" };
      const series = {};
      for (const measure of measuresFor(e)) {
        const pts = await seriesOf(scope, measure);
        if (pts !== undefined) series[measure] = pts;
      }
      const lines = resultsFor(e, series, today);
      if (lines.length) e.result = lines;
    }
  }

  return {
    /**
     * One page of a client's Log. `filter`: { kind, who, from, to, q }. Returns null for a client that does not exist.
     * `counts` are over the date range and words but not the kind and who, so the filter chips can show what each would give.
     */
    async read(clientId, { kind, who, from, to, q, limit = 100, cursor = null, results = true } = {}) {
      const p = await learn.projectOf(clientId);
      if (!p) return null;
      const tz = await zone();
      const everything = await all(clientId);
      const inRange = filterEntries(everything, { from, to, q }, tz);
      const filtered = filterEntries(inRange, { kind, who });
      const { page, next, total } = pageEntries(filtered, { limit, cursor });
      // The page is copied: the cached list stays as built.
      const out = page.map((e) => ({ ...e }));
      addScanShares(out);
      const today = dayInZone(now(), tz);
      if (results) await addResults(clientId, out, today);
      return { project: { id: p.id, name: p.name }, zone: tz, now: now(), total, ...(next ? { next } : {}), counts: countBy(inRange), entries: out };
    },
  };
}
