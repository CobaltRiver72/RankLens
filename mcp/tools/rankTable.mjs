// Rank tracking, the parts Claude couldn't do (docs/MCP-PARITY-PLAN.md §8):
//   trackedWithPositions   every tracked keyword of a client with its positions in ONE call (list_tracked_keywords uses it): the
//                          SERP Tracker's "Tracked keywords" table (src/views/rank/TrackedPanel.tsx) as data. Reads the stored
//                          Search Console days and the stored Google / map / Local Finder checks. It never runs a check.
//   moversExtras           the full before/after table, the mix-adjusted position and the Google-anomaly flag (rank_movers uses it)
//   choose_competitor      the Competitors tab's "Choose": a competitor on every keyword it ranks for
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { positionOf, withCompetitors } from "../../src/lib/rank/competitors.ts";
import { effectiveSchedule, keywordDevices, unschedulable } from "../../src/lib/rank/schedule.ts";
// The app's own checkFor (one copy: SERP Tracker and this table pick the same check), and one device's check for keywords on both.
import { checkFor, checkOnDevice } from "../../src/lib/rank/deviceCheck.ts";
import { buildCompetitorView, finderPositionOf } from "../../src/lib/market/competitorsView.ts";
import { confirmedHome, resolveCheckPoint, checkedFromLabel } from "../../src/lib/serp/point.ts";
import { summarizeTracked } from "../../src/lib/rank/trackedPositions.ts";
import { mapsIdentity, mapsPositionRead } from "../../src/lib/rank/mapsPosition.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const round1 = (n) => (n == null ? null : +n.toFixed(1));
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Run `fn` over `list` with at most `n` in flight. */
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) {
        const at = i++;
        out[at] = await fn(list[at], at);
      }
    }),
  );
  return out;
}

/** A position and how it moved since the check before (positive change = moved up). */
const moved = (now, before) => ({ position: now, previous: before ?? null, change: now != null && before != null ? before - now : null });

/** The client's own Google Maps position (1–100) in a keyword's latest map check, and its move since the one before; null without one. */
export function mapsPositionOut(check, id) {
  const r = mapsPositionRead(check, id);
  if (!r) return null;
  return { ...moved(r.position, r.previous), checkedAt: iso(r.checkedAt), depth: r.depth, location: check.location, ...(r.position == null ? { notIn: `not in the top ${r.depth}` } : {}) };
}

/**
 * @param {object} p  the client's project row
 * @param {object[]} roster  its tracked-keyword rows to show
 * @param {(k: object) => object} base  the existing per-keyword fields (showTracked)
 */
export async function trackedWithPositions(p, roster, base) {
  const notes = [];
  const client = await gscClientForProject(p.id);
  const end = client?.stored?.lastDay ?? addDays(new Date().toISOString().slice(0, 10), -3);
  const start = addDays(end, -27);
  const own = projectDomain(p);

  // Search Console: each keyword's 28 days, as the app's table reads them (a series and the URLs that ranked, per keyword).
  let summaries = new Map();
  if (client) {
    const done = await pool(roster, 6, async (k) => {
      const q = rosterKey(k.query);
      try {
        const [series, urls] = await Promise.all([gsc.series(client, start, end, { query: q }), gsc.queryUrls(client, start, end, q).catch(() => ({ days: [] }))]);
        return [k.id, { s: summarizeTracked(series.rows ?? [], urls.days ?? [], k.pageUrl) }];
      } catch (e) {
        return [k.id, { error: String(e?.message || e) }];
      }
    });
    summaries = new Map(done);
  } else {
    notes.push("No Search Console history in the lifetime store for this client: the rank figures are empty.");
  }

  // The stored Google checks, and the Local Finder ones when that switch is on. Nothing is run.
  let organic = [];
  let finder = [];
  let maps = [];
  try {
    organic = (await market(`latest?client=${encodeURIComponent(p.id)}&items=100`)).checks;
    if (p.finderSchedule?.on) finder = (await market(`latest?client=${encodeURIComponent(p.id)}&items=100&kind=finder`)).checks;
  } catch (e) {
    notes.push(`Google checks could not be read: ${String(e?.message || e)}`);
  }
  // The map checks (Map pack top 10 reads Google Maps 100 deep): the client's own Maps position. Kept after the switch goes off.
  try {
    maps = (await market(`latest?client=${encodeURIComponent(p.id)}&items=100&kind=maps`)).checks;
  } catch (e) {
    notes.push(`Map checks could not be read: ${String(e?.message || e)}`);
  }
  const mapsId = mapsIdentity(p, own);
  const cid = confirmedHome(p)?.cid ?? null;
  const names = [p.business?.gmbName, p.name].filter(Boolean);

  /** One stored Google check as the table reports it: the client's position, its move since the check before, when, where and on what. */
  const googleOut = (g) =>
    g
      ? { ...moved(own ? positionOf(g.items, own) : null, g.previous && own ? positionOf(g.previous.items, own) : undefined), checkedAt: iso(g.checkedAt), previousCheckedAt: iso(g.previous?.checkedAt), location: g.location, device: g.device, depth: g.depth, source: g.source, ...(own && positionOf(g.items, own) == null ? { notIn: `not in the top ${g.depth}` } : {}) }
      : null;

  const keywords = roster.map((k) => {
    const sum = summaries.get(k.id);
    const s = sum?.s ?? null;
    const g = checkFor(organic, k, p.rankSchedule?.device);
    const f = finder.length ? checkFor(finder, k, p.rankSchedule?.device) : null;
    const from = resolveCheckPoint(p, k);
    const eff = effectiveSchedule(p, k);
    const hasDays = !!s && s.days > 0;
    return {
      ...base(k),
      rank: sum?.error
        ? { error: sum.error }
        : hasDays
          ? {
              position7d: round1(s.latestPosition),
              previous7d: round1(s.previousPosition),
              // positive = moved up (the app's arrow); only reported when it moved half a place or more
              change7d: s.latestPosition != null && s.previousPosition != null ? round1(s.previousPosition - s.latestPosition) : null,
              avg28d: round1(s.avgPosition),
              clicks28d: s.clicks,
              impressions28d: s.impressions,
              daysWithData: s.days,
              rankingUrl7d: s.recentRankingUrl,
              rankingUrl28d: s.rankingUrl,
              byUrl: s.byUrl.slice(0, 3).map((u) => ({ page: u.page, position: round1(u.position), impressions: u.impressions, clicks: u.clicks, isTarget: u.isTarget })),
              targetPage: k.pageUrl ?? null,
              targetRanksNow: k.pageUrl ? s.targetRanksNow : null,
              targetPosition: round1(s.targetPosition),
              flags: {
                wrongPage: s.cannibalization,
                daysWrongPage: s.daysOffTarget,
                daysWithRankingPage: s.daysWithPages,
                targetNotRanking: !!k.pageUrl && s.cannibalization && s.targetPosition == null,
                urlSwaps: s.urlSwaps.length,
              },
            }
          : null,
      google: googleOut(g),
      // Every device the keyword is checked on, and each one's own latest check (a computer's and a phone's are never mixed; null = none yet).
      // Additive (this tool's rows are read by LinkMap): `google` above is the keyword's one check as ever, the computer's for a keyword on both.
      devices: keywordDevices(p, k),
      positionByDevice: { desktop: googleOut(checkOnDevice(organic, k, "desktop")), mobile: googleOut(checkOnDevice(organic, k, "mobile")) },
      mapsPosition: mapsPositionOut(maps.length ? checkFor(maps, k, p.rankSchedule?.device) : null, mapsId),
      localFinder: f ? { ...moved(own || cid ? finderPositionOf(f.items, own ?? "", names, cid) : null, f.previous && (own || cid) ? finderPositionOf(f.previous.items, own ?? "", names, cid) : undefined), checkedAt: iso(f.checkedAt), depth: f.depth } : null,
      competitors: (k.competitors ?? []).map((c) => ({ domain: c.domain, chosenBy: c.chosenBy ?? null, ...(g ? moved(positionOf(g.items, c.domain), g.previous ? positionOf(g.previous.items, c.domain) : undefined) : {}) })),
      checkFrom: checkedFromLabel(from, k.location),
      ...(k.checkFrom ? { checkFromChoice: k.checkFrom } : {}),
      schedule: { everyDays: eff?.everyDays ?? null, ownCadence: k.schedule ?? null, ...(eff && unschedulable(k) ? { cannotCheck: unschedulable(k) } : {}) },
    };
  });
  return {
    keywords,
    rankRange: client ? { start, end } : null,
    notes,
    sources: {
      rank: "Search Console, from the lifetime store: 7-day = the last 7 days with data, change7d vs the 7 days before (positive = moved up), 28-day over the range.",
      google: "the latest stored Google check for the keyword (its own location and device when it has them; for a keyword on both devices, the computer's); positionByDevice has the computer's and the phone's own latest check side by side; localFinder only when that switch is on. Nothing is checked by this call.",
      mapsPosition: "the client's own place on Google Maps (1–100) in the keyword's latest map check (Map pack top 10, read 100 deep), matched by its confirmed listing id, its website or its business name; change = places moved since the map check before (positive = up). The 3-pack on the Google results page is a different number.",
    },
  };
}

// --- rank_movers extras ---------------------------------------------------------------------

/** Google's own logging error that skewed impressions, CTR and average position (not clicks). Mirrors RankTracker.tsx. */
export const GOOGLE_ANOMALY = { start: "2025-05-13", end: "2026-04-27" };
const overlaps = (a, b) => a.start <= b.end && a.end >= b.start;

/**
 * @param {Map<string, object>} before  query → period row
 * @param {Map<string, object>} after
 */
export function moversExtras({ before, after, tracked, ranges }) {
  // Mix-adjusted: the same weights (the before period's impressions) on both halves, over keywords in both.
  let w = 0;
  let b = 0;
  let a = 0;
  let inBoth = 0;
  for (const [q, r] of after) {
    const o = before.get(q);
    if (!o) continue;
    inBoth++;
    if (o.impressions > 0) {
      w += o.impressions;
      b += o.position * o.impressions;
      a += r.position * o.impressions;
    }
  }
  const hit = [ranges.now, ranges.then].filter((r) => overlaps(r, GOOGLE_ANOMALY));
  const table = [];
  for (const q of new Set([...before.keys(), ...after.keys()])) {
    const o = before.get(q);
    const r = after.get(q);
    const side = (x) => (x ? { position: round1(x.position), clicks: x.clicks, impressions: x.impressions } : null);
    table.push({
      keyword: q,
      tracked: tracked ? tracked.has(rosterKey(q)) : undefined,
      status: o && r ? "both" : r ? "new" : "lost",
      before: side(o),
      after: side(r),
      change: o && r ? round1(o.position - r.position) : null,
      clicksChange: (r?.clicks ?? 0) - (o?.clicks ?? 0),
    });
  }
  return {
    mixAdjusted: {
      before: w > 0 ? round1(b / w) : null,
      after: w > 0 ? round1(a / w) : null,
      change: w > 0 ? round1((b - a) / w) : null,
      keywordsInBoth: inBoth,
      note: "Portfolio position with both halves weighted by the earlier period's impressions, so a shift in traffic mix can't explain the change. Positive change = moved up.",
    },
    googleAnomaly: {
      overlaps: hit.length > 0,
      window: GOOGLE_ANOMALY,
      note: hit.length
        ? `A period here overlaps ${GOOGLE_ANOMALY.start} – ${GOOGLE_ANOMALY.end}, when Google's own logging error skewed impressions, CTR and average position (clicks were not affected). Lead with clicks for a client, and say the position figures sit in that window.`
        : null,
    },
    table,
  };
}

// --- choose_competitor ----------------------------------------------------------------------

export function registerRankTableTools(server) {
  server.registerTool(
    "choose_competitor",
    {
      title: "Choose a competitor across the keywords it ranks for",
      description:
        "The Competitors tab's 'Choose': make one competitor a chosen competitor on EVERY tracked keyword it ranks for in the latest stored checks (Google's organic top 10 and, when tracked, the map pack's top 10), and add it to the client's competitor list. A keyword that already has it, or already has 10, is left alone. Or pass keywords to choose it on exactly those. set_keyword_competitors replaces ONE keyword's whole list instead. The client's own site is refused. A business that is only in the map pack and has no website can't be chosen (a competitor is a website). dryRun first: it lists the keywords and where the competitor ranks on each.",
      inputSchema: {
        project: PROJECT,
        domain: z.string().min(3).max(300).describe("The competitor's domain or URL."),
        keywords: z.array(z.string()).max(200).optional().describe("Only these tracked keywords. Default: every keyword it ranks for."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, domain, keywords, evidence, dryRun }) => {
      const p0 = await resolveProject(project);
      const d = normalizeDomain(domain);
      if (!d) throw new Error(`"${domain}" is not a domain.`);
      const own = projectDomain(p0);
      if (own && (d === own || d.endsWith(`.${own}`))) throw new Error(`${d} is ${p0.name}'s own site.`);
      let where = null;
      if (!keywords?.length) {
        const [organic, maps] = await Promise.all([market(`latest?client=${encodeURIComponent(p0.id)}&items=20`), market(`latest?client=${encodeURIComponent(p0.id)}&items=20&kind=maps`).catch(() => ({ checks: [] }))]);
        const view = buildCompetitorView({ organic: organic.checks, maps: maps.checks, ownDomain: own, ownNames: [p0.name] });
        const row = [...view.both, ...view.organicOnly, ...view.mapsOnly].find((r) => r.domain === d);
        if (!row) throw new Error(`${d} is not in the top 10 of any stored check for ${p0.name}. Pass keywords to choose it on specific keywords, or suggest_competitors to see who ranks.`);
        where = { where: row.where, positions: new Map(row.keywords.map((k) => [k.keyword, k])) };
      }
      const wanted = keywords?.length ? new Set(keywords.map(rosterKey)) : new Set(where.positions.keys());
      const out = await writeTables(
        ["trackedKeyword", "project"],
        (t) => {
          const p = (t.project || []).find((x) => x.id === p0.id) ?? p0;
          const { now } = clock();
          const ops = [];
          const result = [];
          const active = (t.trackedKeyword || []).filter((k) => k.projectId === p0.id && k.status === "active");
          for (const w of wanted) if (!active.some((k) => rosterKey(k.query) === w)) result.push({ keyword: w, result: "not an active tracked keyword" });
          for (const k of active.filter((x) => wanted.has(rosterKey(x.query)))) {
            const have = (k.competitors ?? []).map((c) => c.domain);
            const pos = where?.positions.get(rosterKey(k.query));
            const at = pos ? { organic: pos.organic, maps: pos.maps } : undefined;
            if (have.includes(d)) result.push({ keyword: k.query, result: "already chosen", ...(at ? { ranks: at } : {}) });
            else if (have.length >= 10) result.push({ keyword: k.query, result: "full (10 competitors)", ...(at ? { ranks: at } : {}) });
            else {
              ops.push({ op: "put", table: "trackedKeyword", row: { ...k, competitors: withCompetitors(k.competitors, [...have, d], "claude", now, own), ...(evidence ? { evidence } : {}), updatedAt: now, updatedBy: CLAUDE } });
              result.push({ keyword: k.query, result: "chosen", ...(at ? { ranks: at } : {}) });
            }
          }
          const known = p.competitorDomains ?? [];
          if (!known.includes(d) && (ops.length || result.some((r) => r.result === "already chosen"))) ops.push({ op: "put", table: "project", row: { ...p, competitorDomains: [...known, d], updatedAt: now } });
          return { ops, result };
        },
        { dryRun },
      );
      const chosen = out.result.filter((r) => r.result === "chosen").length;
      return json({
        project: projectRef(p0),
        ...writeReport(chosen ? `${dryRun ? "Would choose" : "Chose"} ${d} on ${chosen} keyword${chosen === 1 ? "" : "s"}.` : `Nothing to change: ${d} is already chosen wherever it applies.`, out),
        competitor: d,
        ...(where ? { rankedAs: where.where === "both" ? "main competitor (organic AND map pack)" : where.where === "maps" ? "map pack only" : "organic only" } : {}),
        keywords: out.result,
      });
    }),
  );
}
