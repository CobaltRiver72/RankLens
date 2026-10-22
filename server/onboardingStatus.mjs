// ---------------------------------------------------------------------------
// Is tracking ready for this client? (docs/ONBOARDING-PLAN.md Part 1.) The 14 items of src/lib/onboarding/readiness.ts, measured from what
// this server stores: the vault's client records (services, tracked keywords, switches), the market store (stored Google and Maps checks,
// map grid scans, Business Profile reads, keyword volumes), the AI store (stored answers), Search Console's lifetime store (the first
// stored day), the report store (the start baseline). Nothing is ticked by hand, nothing is fetched, nothing spends.
//
// Fast for the whole portfolio: ONE vault read of the few tables involved, kept 30 s, and one status per client kept 60 s (`fresh` skips
// both). The override and the recorded phase come from the same vault read, so a status never contradicts the lock the MCP enforces.
// ---------------------------------------------------------------------------

import { computeReadiness, missingLabels } from "../src/lib/onboarding/readiness.ts";
import { describeState, normalizeOnboarding } from "../src/lib/onboarding/state.ts";
import { lockMessage } from "../src/lib/onboarding/lock.ts";
import { startedDay } from "../src/lib/report/startDate.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";
import { gridSchedule } from "../src/lib/grid/schedule.ts";
import { trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { trackingCost as gbpCost, readCap, normalizeTracking as gbpTracking } from "../src/lib/gbp/tracking.ts";
import { aiCost } from "../src/lib/ai/cost.ts";
import { keywordCost } from "../src/lib/ai/keywords.ts";
import { DEFAULT_TRACKING as AI_DEFAULT } from "../src/lib/ai/types.ts";

const TABLES = ["project", "servicePage", "trackedKeyword", "sitePage"];

/** The key a stored check carries for a keyword: `${keyword}|${location}|${device}` → keyword. */
const kwOfKey = (k) => String(k).split("|")[0];

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   market?: () => any | null,
 *   ai?: () => any | null,
 *   gsc?: () => { info(site: string): any, coverage?(site: string): any, isTracked?(site: string): boolean } | null,
 *   reports?: () => any | null,
 *   now?: () => number,
 * }} deps
 */
export function createOnboardingStatus(deps) {
  const { vault, now = Date.now } = deps;
  const market = () => deps.market?.() ?? null;
  const aiStore = () => deps.ai?.() ?? null;
  const gscAccess = () => deps.gsc?.() ?? null;
  const reports = () => deps.reports?.() ?? null;

  let snap = null; // { at, tables, baselines }
  let pending = null;
  /** The client records of the whole vault, read once and kept 30 s. */
  async function tables(fresh) {
    if (!fresh && snap && now() - snap.at < 30_000) return snap;
    if (!fresh && pending) return pending;
    const p = (async () => {
      const s = await vault.read(TABLES);
      const t = s?.tables ?? {};
      const by = (name, keep = () => true) => {
        const m = new Map();
        for (const r of t[name] ?? []) {
          if (!r || !r.projectId || !keep(r)) continue;
          const list = m.get(r.projectId);
          if (list) list.push(r);
          else m.set(r.projectId, [r]);
        }
        return m;
      };
      let baselines = {};
      try {
        baselines = reports()?.baselineDates?.() ?? {};
      } catch {
        baselines = {};
      }
      snap = {
        at: now(),
        projects: (t.project ?? []).filter((p) => p && p.id && !p.trashedAt && !p.deletedAt),
        services: by("servicePage"),
        keywords: by("trackedKeyword"),
        locationPages: by("sitePage", (r) => r.kind === "location"),
        baselines,
      };
      return snap;
    })().finally(() => {
      pending = null;
    });
    pending = p;
    return p;
  }

  /** The facts one client's readiness is computed from. */
  function factsOf(p, s) {
    const m = market();
    const ai = aiStore();
    const g = gscAccess();
    const rows = s.keywords.get(p.id) ?? [];

    // Keywords, one per spelling: a legacy row in another case is the same keyword.
    const byKey = new Map();
    for (const r of rows) {
      const k = rosterKey(String(r.query ?? ""));
      if (!k) continue;
      const cur = byKey.get(k);
      if (!cur) byKey.set(k, { row: r, active: r.status !== "retired", mapCompetitors: r.mapCompetitors?.length ?? 0, competitors: r.competitors ?? [] });
      else {
        cur.active ||= r.status !== "retired";
        cur.mapCompetitors = Math.max(cur.mapCompetitors, r.mapCompetitors?.length ?? 0);
        if ((r.competitors?.length ?? 0) > cur.competitors.length) cur.competitors = r.competitors;
        if (r.status !== "retired") cur.row = r;
      }
    }

    // Stored results of each kind: which keywords have a good check, and how deep the deepest was.
    const checked = new Map(); // keyword → deepest stored depth
    let mapsResults = 0;
    if (m) {
      try {
        for (const [k, v] of m.lastChecked(p.id, "organic")) {
          const kw = kwOfKey(k);
          checked.set(kw, Math.max(checked.get(kw) ?? 0, v.depth ?? 0));
        }
        const mk = new Set();
        for (const k of m.lastChecked(p.id, "maps").keys()) mk.add(kwOfKey(k));
        mapsResults = mk.size;
      } catch {
        /* a store that has no checks of that kind */
      }
    }
    let volumeKeys = new Set();
    if (m) {
      try {
        volumeKeys = new Set(m.volumesOf(p.id).map((v) => rosterKey(String(v.keyword))));
      } catch {
        volumeKeys = new Set();
      }
    }

    const keywords = [...byKey.entries()]
      .filter(([, v]) => v.active)
      .map(([k, v]) => ({
        query: k,
        ...(v.row.tier ? { tier: v.row.tier } : {}),
        ...(v.row.pageUrl ? { pageUrl: v.row.pageUrl } : {}),
        ...(v.row.tags?.length ? { tags: v.row.tags } : {}),
        mapCompetitors: v.mapCompetitors,
        ...(v.row.schedule?.cadence === "off" ? { scheduleOff: true } : {}),
        checked: checked.has(k),
        hasVolume: volumeKeys.has(k),
      }));

    // City keywords: on a location page (its URL is the keyword's target page), or tagged "location".
    const locPages = s.locationPages.get(p.id) ?? [];
    const locKeys = new Set(locPages.map((x) => pageKey(x.url)));
    const isCity = (v) => (v.row.pageUrl && locKeys.has(pageKey(v.row.pageUrl))) || (v.row.tags ?? []).some((t) => String(t).toLowerCase() === "location");
    const city = [...byKey.entries()].filter(([, v]) => isCity(v));
    const cities = {
      locationPages: locPages.length,
      filed: city.length,
      tracked: city.filter(([, v]) => v.active).length,
      trackedChecked: city.filter(([k, v]) => v.active && checked.has(k)).length,
      qualified: city.filter(([k]) => (checked.get(k) ?? 0) >= 50).length,
    };

    const domains = new Set((p.competitorDomains ?? []).map((d) => String(d).toLowerCase().replace(/^www\./, "")));
    for (const v of byKey.values()) for (const c of v.competitors ?? []) if (c?.domain) domains.add(String(c.domain).toLowerCase().replace(/^www\./, ""));

    // Search Console: connected, switched on, and the first day stored.
    let gscF = { property: !!p.gscProperty, tracked: false, firstDay: null };
    if (g && p.gscProperty) {
      try {
        gscF.tracked = g.isTracked ? !!g.isTracked(p.gscProperty) : !!g.info(p.gscProperty).tracked;
        gscF.firstDay = (g.coverage ? g.coverage(p.gscProperty).firstDay : g.info(p.gscProperty).history?.from) ?? null;
      } catch {
        /* the store is not up */
      }
    }

    let gridScans = 0;
    if (m) {
      try {
        for (const k of m.scanKeywords(p.id)) gridScans += (k.scans || 0) + (k.lastImportedAt ? 1 : 0);
      } catch {
        gridScans = 0;
      }
    }
    let gbpReads = 0;
    if (m) {
      try {
        gbpReads = Number(m.db.prepare("SELECT COUNT(DISTINCT cid) AS n FROM gbp_profile WHERE client = ?").get(String(p.id))?.n) || 0;
      } catch {
        gbpReads = Object.keys(m.latestProfiles(p.id) ?? {}).length;
      }
    }
    let aiDone = 0;
    let aiKwDone = 0;
    if (ai) {
      try {
        aiKwDone = ai.keywordStatus(p.id).counts.done || 0;
        aiDone = Math.max(0, (ai.status(p.id).counts.done || 0) - aiKwDone);
      } catch {
        /* no runs */
      }
    }

    const sched = p.rankSchedule;
    const rankOn = (!!sched && sched.cadence !== "off") || keywords.some((k) => byKey.get(k.query)?.row.schedule && byKey.get(k.query).row.schedule.cadence !== "off");
    const mapsOn = !!p.mapsSchedule?.on && (p.mapsSchedule.cadence ? true : rankOn);
    const prompts = (p.aiPrompts ?? []).filter((x) => x && x.active !== false).length;
    const day = startedDay(p);
    const facts = {
      gsc: gscF,
      start: { day, baseline: !!day && s.baselines?.[p.id] === day },
      pin: { confirmed: !!p.homePoint?.confirmedAt, suggested: !!p.homePoint },
      services: (s.services.get(p.id) ?? []).map((x) => ({ name: x.name, ...(x.url ? { url: x.url } : {}), ...(x.core ? { core: true } : {}), ...(x.mainKeyword ? { mainKeyword: x.mainKeyword } : {}) })),
      keywords,
      rank: { on: rankOn },
      maps: { on: mapsOn, results: mapsResults },
      cities,
      competitorDomains: domains.size,
      grid: { scheduled: gridSchedule(p.mapGrid).length, scans: gridScans },
      gbp: { on: !!p.gbpTracking?.on, reads: gbpReads },
      ai: { prompts, on: !!p.aiTracking?.on, answers: aiDone },
      aiKeywords: { on: !!p.aiTracking?.keywords, answers: aiKwDone },
      volumes: { on: !!p.keywordVolumes?.on },
      ga4: !!p.ga4?.propertyId,
    };
    facts.costs = costsOf(p, rows);
    return facts;
  }

  /** What each switch costs a month as it is set (the same helpers the screens use); a switch that is off has no cost line. */
  function costsOf(p, rows) {
    const out = {};
    const active = rows.filter((r) => r.status !== "retired");
    try {
      const t = trackingMonthlyCost(p, active);
      if (p.rankSchedule && p.rankSchedule.cadence !== "off") out.rankings = t.lines.google;
      if (p.mapsSchedule?.on) out.maps = t.lines.maps + t.lines.finder;
      if (t.lines.grid) out.grid = t.lines.grid;
      if (t.lines.volumes) out.demand = t.lines.volumes;
    } catch {
      /* a cost that cannot be worked out is left off */
    }
    try {
      if (p.gbpTracking?.on) out.gbp = gbpCost(readCap(p.gbpTracking), gbpTracking(p.gbpTracking)).usd;
    } catch {
      /* left off */
    }
    try {
      const tracking = { ...AI_DEFAULT, ...(p.aiTracking ?? {}) };
      if (p.aiTracking?.on) out.ai = aiCost(tracking, (p.aiPrompts ?? []).filter((x) => x?.active !== false)).monthlyUsd;
      if (p.aiTracking?.keywords) out.aiKeywords = keywordCost(tracking, active).monthlyUsd;
    } catch {
      /* left off */
    }
    for (const k of Object.keys(out)) out[k] = +Number(out[k]).toFixed(2);
    return out;
  }

  function build(p, s) {
    const r = computeReadiness(factsOf(p, s));
    const ob = normalizeOnboarding(p.onboarding);
    const unlocked = !!ob.override;
    const locked = !r.ready && !unlocked;
    return {
      client: p.id,
      name: p.name,
      ready: r.ready,
      /** Locked = tracking is not ready AND Kalraj has not unlocked the client. */
      locked,
      unlocked,
      doneCount: r.doneCount,
      total: r.total,
      items: r.items,
      missing: r.missing.map((m) => ({ key: m.key, label: m.label, status: m.status, detail: m.detail })),
      message: r.ready ? null : lockMessage(p.name, r.missing),
      readySince: typeof p.trackingReadySince === "number" ? p.trackingReadySince : null,
      ...describeState(p.onboarding),
      overrideLog: ob.overrideLog ?? [],
      at: now(),
    };
  }

  const memo = new Map(); // client → { at, value }

  /** One client's status, or null when there is no such client. */
  async function status(clientId, { fresh = false } = {}) {
    const hit = memo.get(clientId);
    if (!fresh && hit && now() - hit.at < 60_000) return hit.value;
    const s = await tables(fresh);
    const p = s.projects.find((x) => x.id === clientId);
    if (!p) return null;
    const value = build(p, s);
    memo.set(clientId, { at: now(), value });
    return value;
  }

  /** Every client in one short row: for the Portfolio. */
  async function summary({ fresh = false } = {}) {
    const s = await tables(fresh);
    const rows = [];
    for (const p of s.projects) {
      const hit = memo.get(p.id);
      let v = !fresh && hit && now() - hit.at < 60_000 ? hit.value : null;
      if (!v) {
        v = build(p, s);
        memo.set(p.id, { at: now(), value: v });
      }
      rows.push({ client: v.client, name: v.name, ready: v.ready, unlocked: v.unlocked, locked: v.locked, doneCount: v.doneCount, total: v.total, phase: v.phase, missing: v.missing.map((m) => m.label), ...(v.unlocked && v.override ? { override: { by: v.override.by, at: v.override.at, reason: v.override.reason } } : {}) });
    }
    return rows;
  }

  /**
   * The lock for one client: whether a locked write must be refused, and the sentence. Always read fresh from the vault's override (the
   * app's "Unlock anyway" must take effect at once) but the readiness itself may be up to a minute old.
   */
  async function lock(clientId) {
    const v = await status(clientId, { fresh: false });
    if (!v) return null;
    let unlocked = false;
    if (!v.ready) {
      // Not ready: whether Kalraj has unlocked it is read fresh, so his "Unlock anyway" (or "Lock again") counts at once.
      const p = ((await vault.read(["project"]))?.tables?.project ?? []).find((x) => x && x.id === clientId);
      unlocked = !!normalizeOnboarding(p?.onboarding).override;
    }
    const missing = v.missing;
    return { client: clientId, name: v.name, ready: v.ready, unlocked, locked: !v.ready && !unlocked, missing, message: v.ready ? null : lockMessage(v.name, missing), labels: missingLabels(missing, 6) };
  }

  const forget = () => {
    snap = null;
    memo.clear();
  };

  return { status, summary, lock, forget };
}
