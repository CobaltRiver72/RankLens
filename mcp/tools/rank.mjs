// Rank Tracker — tracked keywords, position history with provenance, movers,
// SERP snapshots, and target pages.
//
// Where positions come from, and what each source is:
//   gsc        — Search Console, per day, from the server's lifetime store:
//                the average position across every location and device
//                Google saw. Also says WHICH URL ranked each day.
//   dataforseo — a SERP check the app ran (Rank Tracker → SERP Tracker) for one
//                location and device, at one moment: the real results page.
//   ahrefs     — not stored by RankLens per day; never invented here.
// The browser's own per-day cache (rankFact) is never uploaded, so it is not a
// source here; Search Console is the same data, straight from the store.
import { z } from "zod";
import { rosterKey, trackedKeywordId } from "../../src/lib/rank/types.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DAY, DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { annotationsInRange } from "./annotations.mjs";

const DEVICE = z.enum(["desktop", "mobile"]);
const PRIORITY = z.enum(["low", "medium", "high"]);

/** host+path, lowercased host, no www, no trailing slash, no query/hash — enough to say "same page". */
export function pageKey(url) {
  if (!url) return "";
  const m = /^(?:[a-z]+:\/\/)?([^/?#]+)([^?#]*)/i.exec(String(url).trim());
  if (!m) return String(url).toLowerCase();
  const host = normalizeDomain(m[1]) ?? m[1].toLowerCase();
  const path = (m[2] || "/").replace(/\/+$/, "") || "/";
  return host + path;
}

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const daysAgo = (end, n) => new Date(Date.parse(`${end}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function defaultRange(start, end) {
  const e = end ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return { start: start ?? daysAgo(e, 89), end: e };
}

export const showTracked = (k, hasSerp) => ({
  id: k.id,
  keyword: k.query,
  status: k.status,
  tier: k.tier ?? null,
  targetPage: k.pageUrl ?? null,
  location: k.location ?? null,
  device: k.device ?? null,
  priority: k.priority ?? null,
  tags: k.tags ?? [],
  sources: ["gsc", ...(hasSerp ? ["dataforseo"] : [])],
  addedAt: iso(k.addedAt),
  createdBy: k.createdBy ?? "operator",
});

/** The client's position in one SERP check: its best organic result and whether it is in the local pack. */
function positionInSerp(check, domain) {
  const own = (it) => domain && normalizeDomain(it.domain || it.url) === domain;
  const organic = (check.items || []).filter((it) => it.type === "organic").sort((a, b) => (a.rankGroup ?? 999) - (b.rankGroup ?? 999));
  const hit = organic.find(own);
  const pack = (check.items || []).filter((it) => it.type === "local_pack");
  const packHit = pack.findIndex(own);
  return {
    position: hit?.rankGroup ?? null,
    url: hit?.url ?? null,
    localPack: pack.length ? (packHit >= 0 ? packHit + 1 : "not in pack") : "no pack",
  };
}

const serpMatches = (c, keyword, o = {}) =>
  rosterKey(c.keyword) === rosterKey(keyword) &&
  !c.error &&
  (!o.device || c.device === o.device) &&
  (!o.location || (c.locationName || "").toLowerCase().includes(o.location.toLowerCase()));

export function registerRankTools(server) {
  server.registerTool(
    "list_tracked_keywords",
    {
      title: "List tracked keywords",
      description: "A client's tracked-keyword roster, with target page, location, device, priority, tags and which position sources exist for each.",
      inputSchema: { project: PROJECT, status: z.enum(["active", "retired", "all"]).optional().describe("Default active.") },
    },
    guarded(async ({ project, status }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["trackedKeyword", "serpCheck"]);
      const serpKeys = new Set((tables.serpCheck || []).filter((c) => c.projectId === p.id).map((c) => rosterKey(c.keyword)));
      const want = status ?? "active";
      const rows = (tables.trackedKeyword || [])
        .filter((k) => k.projectId === p.id && (want === "all" || k.status === want))
        .sort((a, b) => (a.tier === "money" ? -1 : 0) - (b.tier === "money" ? -1 : 0) || a.query.localeCompare(b.query))
        .map((k) => showTracked(k, serpKeys.has(rosterKey(k.query))));
      return json({ project: projectRef(p), total: rows.length, keywords: rows });
    }),
  );

  server.registerTool(
    "rank_history",
    {
      title: "Rank history",
      description:
        "Day-by-day position for one keyword (or one page) over a range, every point with its source (gsc / dataforseo), fetchedAt and location. For a keyword it also says which URL ranked each day and flags URL swaps and days the ranking URL was not the target page. Annotations inside the range are included.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().optional(),
        page: z.string().optional().describe("Exact page URL, instead of a keyword."),
        start: DAY.optional().describe("Default 90 days before end."),
        end: DAY.optional().describe("Default yesterday."),
        location: z.string().optional().describe("Only SERP checks for this location (substring)."),
        device: DEVICE.optional().describe("Only SERP checks for this device."),
      },
    },
    guarded(async ({ project, keyword, page, start, end, location, device }) => {
      if (!keyword === !page) throw new Error("Pass exactly one of keyword or page.");
      const p = await resolveProject(project);
      const range = defaultRange(start, end);
      const client = await gscClientForProject(p.id);
      const { tables } = await readTables(["trackedKeyword", "serpCheck"]);
      const tracked = keyword ? (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword)) : null;
      const target = tracked?.pageUrl ? pageKey(tracked.pageUrl) : null;

      const points = [];
      let gscNote = null;
      let swaps = [];
      let offTargetDays = 0;
      if (client) {
        const fetchedAt = client.stored?.lastFetchAt ? iso(client.stored.lastFetchAt) : null;
        const series = await gsc.series(client, range.start, range.end, keyword ? { query: keyword.toLowerCase() } : { page });
        const urls = keyword ? await gsc.queryUrls(client, range.start, range.end, keyword.toLowerCase()) : { days: [] };
        const urlByDay = new Map(urls.days.map((d) => [d.date, d.pages]));
        let prevTop = null;
        for (const r of series.rows) {
          const pages = urlByDay.get(r.date) ?? [];
          const top = pages[0]?.page ?? null;
          if (keyword && top && prevTop && pageKey(top) !== pageKey(prevTop)) swaps.push({ date: r.date, from: prevTop, to: top });
          if (top) prevTop = top;
          const offTarget = !!(target && top && pageKey(top) !== target);
          if (offTarget) offTargetDays++;
          points.push({
            date: r.date,
            source: "gsc",
            position: +r.position.toFixed(1),
            clicks: r.clicks,
            impressions: r.impressions,
            ...(keyword ? { rankingUrl: top, otherUrls: pages.length > 1 ? pages.slice(1, 4).map((x) => x.page) : undefined } : {}),
            ...(offTarget ? { notTargetPage: true } : {}),
            location: "all locations (Search Console)",
            fetchedAt,
          });
        }
      } else {
        gscNote = "This client has no Search Console history in the lifetime store (not synced, or no property).";
      }

      if (keyword) {
        const domain = projectDomain(p);
        for (const c of (tables.serpCheck || []).filter((c) => c.projectId === p.id && serpMatches(c, keyword, { device, location }))) {
          const day = new Date(c.checkedAt).toISOString().slice(0, 10);
          if (day < range.start || day > range.end) continue;
          const pos = positionInSerp(c, domain);
          points.push({
            date: day,
            source: "dataforseo",
            position: pos.position,
            rankingUrl: pos.url,
            localPack: pos.localPack,
            location: `${c.locationName} (${c.locationScope})`,
            device: c.device,
            fetchedAt: iso(c.checkedAt),
          });
        }
      }
      points.sort((a, b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source));

      return json({
        project: projectRef(p),
        ...(keyword ? { keyword, tracked: !!tracked, targetPage: tracked?.pageUrl ?? null } : { page }),
        range,
        points,
        ...(keyword ? { urlSwaps: swaps, ...(target ? { daysRankingUrlWasNotTarget: offTargetDays, cannibalization: offTargetDays > 0 } : {}) } : {}),
        annotations: await annotationsInRange(p.id, range.start, range.end),
        sources: {
          gsc: gscNote ?? "Search Console daily average position across all locations and devices.",
          dataforseo: "A real SERP check for one location and device, when one was run.",
          ahrefs: "Not stored per day by RankLens.",
        },
      });
    }),
  );

  server.registerTool(
    "rank_movers",
    {
      title: "Rank movers",
      description:
        "Biggest position gains and losses between two periods (default: the range vs the same-length period before it), plus keywords that entered or left the top 3 / 10 / 20. Search Console data. scope tracked limits it to the roster.",
      inputSchema: {
        project: PROJECT,
        start: DAY.optional().describe("Default 28 days before end."),
        end: DAY.optional().describe("Default yesterday."),
        compareStart: DAY.optional(),
        compareEnd: DAY.optional(),
        scope: z.enum(["all", "tracked"]).optional().describe("Default all."),
        minImpressions: z.number().int().min(0).optional().describe("Ignore keywords with fewer impressions in either period (default 10)."),
        limit: z.number().int().min(1).max(200).optional().describe("Rows per list (default 25)."),
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const client = await gscClientForProject(p.id);
      if (!client) throw new Error(`${p.name} has no Search Console history in the lifetime store.`);
      const end = a.end ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const start = a.start ?? daysAgo(end, 27);
      const len = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
      const cEnd = a.compareEnd ?? daysAgo(start, 1);
      const cStart = a.compareStart ?? daysAgo(cEnd, len - 1);
      const [now, then] = await Promise.all([
        gsc.queries(client, start, end, { limit: 20000, order: "impressions" }),
        gsc.queries(client, cStart, cEnd, { limit: 20000, order: "impressions" }),
      ]);
      let roster = null;
      if (a.scope === "tracked") {
        const { tables } = await readTables(["trackedKeyword"]);
        roster = new Set((tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => rosterKey(k.query)));
      }
      const inScope = (q) => !roster || roster.has(rosterKey(q));
      const before = new Map(then.rows.filter((r) => inScope(r.query)).map((r) => [r.query, r]));
      const after = new Map(now.rows.filter((r) => inScope(r.query)).map((r) => [r.query, r]));
      const min = a.minImpressions ?? 10;
      const limit = a.limit ?? 25;
      const moves = [];
      for (const [q, r] of after) {
        const b = before.get(q);
        if (!b || r.impressions < min || b.impressions < min) continue;
        moves.push({ keyword: q, from: +b.position.toFixed(1), to: +r.position.toFixed(1), change: +(b.position - r.position).toFixed(1), clicks: r.clicks, clicksBefore: b.clicks, impressions: r.impressions });
      }
      const crossed = (n) => ({
        entered: [...after].filter(([q, r]) => r.position <= n && r.impressions >= min && (!before.get(q) || before.get(q).position > n)).map(([q, r]) => ({ keyword: q, position: +r.position.toFixed(1), was: before.get(q) ? +before.get(q).position.toFixed(1) : null })).slice(0, limit),
        left: [...before].filter(([q, b]) => b.position <= n && b.impressions >= min && (!after.get(q) || after.get(q).position > n)).map(([q, b]) => ({ keyword: q, was: +b.position.toFixed(1), position: after.get(q) ? +after.get(q).position.toFixed(1) : null })).slice(0, limit),
      });
      return json({
        project: projectRef(p),
        range: { start, end },
        comparedWith: { start: cStart, end: cEnd },
        scope: a.scope ?? "all",
        source: "gsc",
        gains: moves.filter((m) => m.change > 0).sort((x, y) => y.change - x.change).slice(0, limit),
        losses: moves.filter((m) => m.change < 0).sort((x, y) => x.change - y.change).slice(0, limit),
        top3: crossed(3),
        top10: crossed(10),
        top20: crossed(20),
        annotations: await annotationsInRange(p.id, cStart, end),
      });
    }),
  );

  server.registerTool(
    "serp_snapshot",
    {
      title: "SERP snapshot",
      description: "The results page from a SERP check (DataForSEO) for a keyword: top organic results, the local pack, where the client sits, and which competitor URLs rank. Nearest check on or before date (default: latest).",
      inputSchema: { project: PROJECT, keyword: z.string(), date: DAY.optional(), location: z.string().optional(), device: DEVICE.optional(), top: z.number().int().min(1).max(100).optional().describe("Organic results to return (default 20).") },
    },
    guarded(async ({ project, keyword, date, location, device, top }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["serpCheck"]);
      const cut = date ? Date.parse(`${date}T23:59:59Z`) : Infinity;
      const checks = (tables.serpCheck || []).filter((c) => c.projectId === p.id && serpMatches(c, keyword, { device, location }) && c.checkedAt <= cut).sort((a, b) => b.checkedAt - a.checkedAt);
      const check = checks[0];
      if (!check) {
        return json({ project: projectRef(p), keyword, found: false, note: "No SERP check for this keyword (and location/device) yet. Run one in RankLens → SERP Tracker." });
      }
      const domain = projectDomain(p);
      const organic = (check.items || []).filter((it) => it.type === "organic").sort((a, b) => (a.rankGroup ?? 999) - (b.rankGroup ?? 999));
      const own = (it) => domain && normalizeDomain(it.domain || it.url) === domain;
      return json({
        project: projectRef(p),
        keyword: check.keyword,
        checkedAt: iso(check.checkedAt),
        location: `${check.locationName} (${check.locationScope})`,
        device: check.device,
        source: "dataforseo",
        client: positionInSerp(check, domain),
        organic: organic.slice(0, top ?? 20).map((it) => ({ position: it.rankGroup, url: it.url, domain: it.domain, title: it.title, isClient: !!own(it) })),
        localPack: (check.items || []).filter((it) => it.type === "local_pack").map((it, i) => ({ position: i + 1, title: it.title, domain: it.domain ?? null, rating: it.ratingValue ?? null, votes: it.ratingVotes ?? null, isClient: !!own(it) })),
        competitors: [...new Set(organic.slice(0, 10).filter((it) => !own(it)).map((it) => it.domain))],
        serpFeatures: check.itemTypes ?? [],
        otherChecks: checks.slice(1, 6).map((c) => ({ checkedAt: iso(c.checkedAt), position: positionInSerp(c, domain).position })),
      });
    }),
  );

  // --- roster writes -------------------------------------------------------------

  const TRACK_FIELDS = {
    targetPage: z.string().max(2000).optional().describe("The page this keyword should rank with."),
    location: z.string().max(200).optional().describe('City, zip, or "lat,long".'),
    device: DEVICE.optional(),
    priority: PRIORITY.optional(),
    tags: z.array(z.string().max(60)).max(20).optional(),
    tier: z.enum(["money", "supporting"]).optional(),
    evidence: EVIDENCE,
  };

  const trackedPatch = (a) => {
    const out = {};
    if (a.targetPage !== undefined) out.pageUrl = a.targetPage || undefined;
    for (const k of ["location", "device", "priority", "tags", "tier", "evidence"]) if (a[k] !== undefined) out[k] = a[k];
    return out;
  };

  server.registerTool(
    "add_tracked_keyword",
    {
      title: "Track a keyword",
      description: "Add a keyword to a client's Rank Tracker roster (idempotent: an active one is returned as is; a retired one is reactivated).",
      inputSchema: { project: PROJECT, keyword: z.string().min(1).max(300), ...TRACK_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, dryRun, ...rest }) => {
      const p = await resolveProject(project);
      const out = await writeTables(
        ["trackedKeyword"],
        (t) => {
          const key = rosterKey(keyword);
          const prior = (t.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === key);
          const { now } = clock();
          if (prior && prior.status === "active") return { ops: [{ op: "insert", table: "trackedKeyword", row: prior }] };
          const row = prior
            ? { ...prior, ...trackedPatch(rest), status: "active", updatedAt: now, updatedBy: CLAUDE }
            : { id: trackedKeywordId(p.id, key), projectId: p.id, query: key, addedAt: now, status: "active", ...trackedPatch(rest), createdBy: CLAUDE, updatedBy: CLAUDE, updatedAt: now };
          return { ops: [{ op: "put", table: "trackedKeyword", row }] };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      return json({ project: projectRef(p), ...writeReport(ch.status === "exists" ? "Already tracked." : "Tracking.", out), keyword: showTracked(ch.after, false) });
    }),
  );

  async function patchTracked(project, keyword, patch, dryRun, summary) {
    const p = await resolveProject(project);
    const out = await writeTables(
      ["trackedKeyword"],
      (t) => {
        const cur = (t.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword));
        if (!cur) throw new Error(`"${keyword}" is not tracked for ${p.name}. Use add_tracked_keyword.`);
        return { ops: [{ op: "put", table: "trackedKeyword", row: { ...cur, ...patch, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      },
      { dryRun },
    );
    return { p, out, row: out.changes[0].after, summary };
  }

  server.registerTool(
    "update_tracked_keyword",
    {
      title: "Update a tracked keyword",
      description: "Change a tracked keyword's target page, location, device, priority, tags or tier; status retired stops tracking it (history is kept).",
      inputSchema: { project: PROJECT, keyword: z.string(), status: z.enum(["active", "retired"]).optional(), ...TRACK_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, status, dryRun, ...rest }) => {
      const { p, out, row } = await patchTracked(project, keyword, { ...trackedPatch(rest), ...(status ? { status } : {}) }, dryRun);
      return json({ project: projectRef(p), ...writeReport(`Keyword is ${row.status}.`, out), keyword: showTracked(row, false) });
    }),
  );

  server.registerTool(
    "set_target_page",
    {
      title: "Set a keyword's target page",
      description:
        "Set the page a tracked keyword should rank with, then check which URL actually ranks for it in Search Console (last 28 days) and flag cannibalization when it is a different page.",
      inputSchema: { project: PROJECT, keyword: z.string(), targetPage: z.string().min(1).max(2000), dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, targetPage, dryRun }) => {
      const { p, out, row } = await patchTracked(project, keyword, { pageUrl: targetPage }, dryRun);
      const client = await gscClientForProject(p.id);
      let ranking = null;
      if (client) {
        const end = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        const { rows } = await gsc.queryPages(client, daysAgo(end, 27), end, { query: rosterKey(keyword) });
        const pages = rows.sort((a, b) => b.impressions - a.impressions).slice(0, 5).map((r) => ({ page: r.page, impressions: r.impressions, clicks: r.clicks, position: +r.position.toFixed(1) }));
        const top = pages[0]?.page ?? null;
        ranking = {
          last28Days: pages,
          rankingUrl: top,
          cannibalization: !!(top && pageKey(top) !== pageKey(targetPage)),
          targetRanks: pages.some((x) => pageKey(x.page) === pageKey(targetPage)),
        };
      }
      return json({ project: projectRef(p), ...writeReport("Target page set.", out), keyword: showTracked(row, false), ranking: ranking ?? "No Search Console history in the store for this client." });
    }),
  );
}
