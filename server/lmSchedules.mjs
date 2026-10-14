// ---------------------------------------------------------------------------
// RankLens's own scheduled work, read-only (docs/LINKMAP-API-CONTRACT.md §15.5): GET /api/v1/schedules.
//
// One row per client per kind of scheduled work, from each scheduler's OWN state: the client's switch and cadence (the vault's project row),
// when the work last ran and failed (the stores each scheduler writes to), and when it is due next by the scheduler's own rule
// (src/lib/rank/schedule.ts isDue, pullSchedule.ts, gbp/tracking.ts, ai/schedule.ts). Nothing here runs, spends or writes.
//
//   what: rank-checks | map-pack | gbp | ai | competitor-pulls | page-watch | url-inspection | reports
//   row:  { client, clientName, what, on, cadence, lastRunAt, nextRunAt, lastError, lastErrorAt? }
//
// `on` is the client's switch (or, for the free reads with no switch, whether the scheduler is running at all). `nextRunAt` is null when the
// work is off or its timer is switched off on this server; a time in the past means "due at the next tick". `lastError` is plain text or null.
// Every source is optional: a store that did not start leaves its rows with `lastRunAt: null`, never a 500.
// ---------------------------------------------------------------------------

import { projectDomain } from "../src/lib/projectDomain.ts";
import { DUE_SLACK_MS, cadenceDays, effectiveSchedule } from "../src/lib/rank/schedule.ts";
import { normalizeMapsSchedule } from "../src/lib/rank/mapsSchedule.ts";
import { competitorsToPull, PULL_EVERY_MS } from "../src/lib/market/pullSchedule.ts";
import { EVERY_DAYS, normalizeTracking } from "../src/lib/gbp/tracking.ts";
import { CYCLE_MS } from "../src/lib/ai/schedule.ts";
import { guardPayload } from "./lmGuard.mjs";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const SLACK = DUE_SLACK_MS;
/** Does a scheduler's environment switch say it is off? (RANKLENS_*=0|false|off|no, like the server's own check.) */
const envOff = (name) => /^(0|false|off|no)$/i.test((process.env[name] ?? "").trim());
const iso = (ms) => (Number.isFinite(ms) && ms ? new Date(ms).toISOString() : null);
const max = (list) => list.reduce((m, v) => (Number.isFinite(v) && v > m ? v : m), 0) || null;

/** The next time a monthly report is due: the 4th of a month (UTC), once the previous month has none. */
function nextReportAt(now, lastMonthHasReport) {
  const d = new Date(now);
  const thisFourth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 4);
  if (now >= thisFourth && !lastMonthHasReport) return now;
  return now < thisFourth ? thisFourth : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 4);
}
const monthOf = (ms, back = 0) => {
  const d = new Date(ms);
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}`;
};

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   store?: any,
 *   ai?: () => any,
 *   pageWatch?: () => any,
 *   inspection?: () => ({ store: any } | null),
 *   reports?: () => any,
 *   now?: () => number,
 * }} o
 */
export function createSchedulesRead({ vault, store = null, ai = () => null, pageWatch = () => null, inspection = () => null, reports = () => null, now = Date.now }) {
  const safe = (fn, fallback = null) => {
    try {
      return fn() ?? fallback;
    } catch {
      return fallback;
    }
  };

  function rowsFor(p, tables) {
    const t = now();
    const mine = (name) => (tables[name] || []).filter((r) => r && r.projectId === p.id);
    const kws = mine("trackedKeyword").filter((k) => k.status === "active");
    const out = [];
    const push = (what, r) => {
      const on = !!r.on;
      out.push({
        client: p.id,
        clientName: p.name,
        what,
        on,
        cadence: r.cadence ?? null,
        lastRunAt: iso(r.lastRunAt),
        nextRunAt: on && r.timer !== false ? iso(r.nextRunAt) : null,
        lastError: r.lastError ?? null,
        ...(r.lastErrorAt ? { lastErrorAt: iso(r.lastErrorAt) } : {}),
        ...(r.timer === false ? { timerOff: true } : {}),
      });
    };

    // --- rank-checks: the client's Google checks (rankSchedule), as often as its keywords' own cadences say ---
    const rankOn = !!p.rankSchedule && p.rankSchedule.cadence !== "off";
    const rankDays = rankOn ? Math.min(...[...kws.map((k) => effectiveSchedule(p, k)?.everyDays), cadenceDays(p.rankSchedule)].filter((n) => Number.isFinite(n))) : null;
    const rankTimer = !envOff("RANKLENS_RANK_SCHEDULER");
    const cadenceText = (s) => (s?.cadence === "custom" ? `every ${cadenceDays(s)} days` : (s?.cadence ?? null));
    const lastOf = (kind) => max([...(safe(() => store.lastChecked(p.id, kind), new Map())).values()].map((v) => v.at));
    const errOf = (kind, since) => {
      const r = safe(() => store.db.prepare("SELECT error, checked_at FROM serp_check WHERE project = ? AND kind = ? AND error IS NOT NULL ORDER BY checked_at DESC LIMIT 1").get(String(p.id), kind));
      return r && r.checked_at > (since ?? 0) ? { message: String(r.error), at: r.checked_at } : null;
    };
    const rankLast = store ? lastOf("organic") : null;
    const rankErr = store ? errOf("organic", rankLast) : null;
    push("rank-checks", { on: rankOn, cadence: cadenceText(p.rankSchedule), lastRunAt: rankLast, nextRunAt: rankLast ? rankLast + rankDays * DAY - SLACK : t, lastError: rankErr?.message, lastErrorAt: rankErr?.at, timer: rankTimer });

    // --- map-pack: the map pack's top 10, on its own cadence when it has one, else the same as the Google checks ---
    const mapsOwn = normalizeMapsSchedule(p.mapsSchedule).cadence;
    const mapsOn = !!p.mapsSchedule?.on && (rankOn || !!mapsOwn);
    const mapsDays = mapsOwn ? cadenceDays({ cadence: mapsOwn }) : rankDays;
    const mapsLast = store ? lastOf("maps") : null;
    const mapsErr = store ? errOf("maps", mapsLast) : null;
    push("map-pack", { on: mapsOn, cadence: mapsOn ? (mapsOwn ?? cadenceText(p.rankSchedule)) : null, lastRunAt: mapsLast, nextRunAt: mapsLast && mapsDays ? mapsLast + mapsDays * DAY - SLACK : t, lastError: mapsErr?.message, lastErrorAt: mapsErr?.at, timer: rankTimer });

    // --- gbp: the Business profiles reads (profile daily, reviews and posts weekly) ---
    const gbpOn = normalizeTracking(p.gbpTracking).on;
    const runs = store ? Object.values(safe(() => store.gbpRuns(p.id), {})) : [];
    const gbpLast = max(runs.map((r) => r.okAt));
    const gbpFail = runs.filter((r) => r.failAt && r.failAt > (gbpLast ?? 0)).sort((a, b) => b.failAt - a.failAt)[0];
    push("gbp", { on: gbpOn, cadence: "daily", lastRunAt: gbpLast, nextRunAt: gbpLast ? gbpLast + EVERY_DAYS.profile * DAY - SLACK : t, lastError: gbpFail?.failReason || (gbpFail ? "a read failed" : null), lastErrorAt: gbpFail?.failAt, timer: rankTimer });

    // --- ai: AI Visibility answers, a cycle weekly or monthly ---
    const aiOn = !!p.aiTracking?.on;
    const aiStore = ai();
    const aiSt = aiStore ? safe(() => aiStore.status(p.id)) : null;
    const aiLast = aiSt?.lastDoneAt ?? null;
    const aiCad = p.aiTracking?.cadence === "monthly" ? "monthly" : "weekly";
    push("ai", { on: aiOn, cadence: aiCad, lastRunAt: aiLast, nextRunAt: aiLast ? aiLast + CYCLE_MS[aiCad] - SLACK : t, lastError: aiSt?.lastError && aiSt.lastError.at > (aiLast ?? 0) ? aiSt.lastError.error : null, lastErrorAt: aiSt?.lastError && aiSt.lastError.at > (aiLast ?? 0) ? aiSt.lastError.at : null, timer: !envOff("RANKLENS_AI") });

    // --- competitor-pulls: the monthly pull of each chosen competitor's backlinks ---
    const pulls = p.competitorPulls;
    const pullsOn = pulls?.cadence === "monthly";
    const doms = competitorsToPull(p.id, kws);
    const when = store && pullsOn ? doms.map((d) => safe(() => store.lastImportAt(p.id, d, pulls.source), null) ?? 0) : [];
    const pullLast = max(when);
    push("competitor-pulls", { on: pullsOn, cadence: pullsOn ? "monthly" : "off", lastRunAt: pullLast, nextRunAt: when.length ? Math.min(...when.map((w) => (w ? w + PULL_EVERY_MS : t))) : t, lastError: null, timer: rankTimer });

    // --- page-watch: one free read a week of the client's target and top pages (every client with a site) ---
    const watch = pageWatch();
    const pages = watch ? safe(() => watch.pages(p.id), []) : [];
    const good = max(pages.map((x) => x.good?.fetchedAt));
    const failed = pages.map((x) => x.attempt).filter((a) => a?.error && a.fetchedAt > (good ?? 0)).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    push("page-watch", { on: !!projectDomain(p), cadence: "weekly", lastRunAt: good, nextRunAt: good ? good + WEEK - SLACK : t, lastError: failed?.error ?? null, lastErrorAt: failed?.fetchedAt, timer: !envOff("RANKLENS_PAGE_WATCH") });

    // --- url-inspection: Google's indexed-pages answer for clients the owner connected to Search Console ---
    const insp = inspection();
    const connected = !!p.gscProperty && !!insp && safe(() => insp.store.trackedSites().includes(p.gscProperty), false);
    const inspected = connected ? safe(() => insp.store.latestInspections(p.gscProperty), []) : [];
    const inspLast = max(inspected.map((r) => r.checkedAt));
    const inspFail = inspected.filter((r) => r.error && r.checkedAt >= (inspLast ?? 0)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
    push("url-inspection", { on: connected, cadence: "weekly", lastRunAt: inspLast, nextRunAt: inspLast ? inspLast + WEEK - SLACK : t, lastError: inspFail?.error ?? null, lastErrorAt: inspFail?.checkedAt, timer: !envOff("RANKLENS_URL_INSPECTION") });

    // --- reports: a monthly draft on the 4th ---
    const rs = reports();
    const mine1 = rs ? safe(() => rs.db.prepare("SELECT month, MAX(built_at) AS at FROM client_report WHERE client = ? GROUP BY month ORDER BY month DESC LIMIT 1").get(String(p.id))) : null;
    const hasPrev = !!rs && !!safe(() => rs.db.prepare("SELECT 1 FROM client_report WHERE client = ? AND month = ?").get(String(p.id), monthOf(t, 1)));
    push("reports", { on: true, cadence: "monthly (the 4th)", lastRunAt: mine1?.at ?? null, nextRunAt: nextReportAt(t, hasPrev), lastError: null, timer: !envOff("RANKLENS_REPORTS") });
    return out;
  }

  return {
    /** Every row, by client name then kind. */
    async rows() {
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return [];
      const live = (snap.tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt).sort((a, b) => String(a.name).localeCompare(String(b.name)));
      // The names are the owner's own; the error text comes from providers and pages: through the hard-rule guard like every LinkMap-visible text.
      return guardPayload(live.flatMap((p) => rowsFor(p, snap.tables))).payload;
    },
  };
}
