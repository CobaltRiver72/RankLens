// keyword_overview: everything RankLens holds about ONE keyword, as JSON: the same parts, in the same order, as the app's Keyword page
// (src/views/keyword/KeywordPage.tsx): the summary line, Search Console for the period and the period before, Google now on a computer and a
// phone, Google Maps and the Local Finder, the Map grid, AI Visibility, the competitors, and the notes with "What changed after".
// READ-ONLY: nothing is checked, scanned or asked; every number is one the screens already show, read with the same functions
// (trackedWithPositions for the ranks, change_results' table for "What changed after", the grid and AI reads).
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { positionOf, topDomains } from "../../src/lib/rank/competitors.ts";
import { checkOnDevice } from "../../src/lib/rank/deviceCheck.ts";
import { keywordDevices } from "../../src/lib/rank/schedule.ts";
import { mapsIdentity, mapsPositionRead } from "../../src/lib/rank/mapsPosition.ts";
import { lsaOf } from "../../src/lib/serp/lsa.ts";
import { keywordServiceOf } from "../../src/lib/rank/keywordService.ts";
import { keywordLine } from "../../src/lib/ai/keywords.ts";
import { notesInScope } from "../../src/lib/timeline/notes.ts";
import { summaryParts } from "../../src/lib/keyword/summary.ts";
import { scanLabel } from "../../src/lib/grid/import.ts";
import { AFTER_WINDOWS, SETTLED_LAG_DAYS } from "../../src/lib/work/beforeAfter.ts";
import { authedFetch } from "../vaultSource.mjs";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { trackedWithPositions } from "./rankTable.mjs";
import { keywordResultsView } from "./changeResults.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const round1 = (n) => (n == null ? null : +n.toFixed(1));
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const span = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const q = encodeURIComponent;

/** The client's place in Google's 3-pack in one check (null: not in it): a local_pack listing on the client's website, phone or business name. */
function packPosition(items, own, identity) {
  const phone = String(identity?.phone ?? "").replace(/\D/g, "");
  const name = String(identity?.name ?? "").trim().toLowerCase();
  const mine = (it) => {
    const d = normalizeDomain(it.domain) ?? normalizeDomain(it.url);
    return (own && d && (d === own || d.endsWith(`.${own}`))) || (phone.length >= 7 && String(it.phone ?? "").replace(/\D/g, "") === phone) || (name.length >= 6 && String(it.title ?? "").trim().toLowerCase() === name);
  };
  return items.filter((i) => i.type === "local_pack" && i.rankGroup != null).sort((a, b) => a.rankGroup - b.rankGroup).find(mine)?.rankGroup ?? null;
}

/** The keyword's one note, as the app reads it (src/lib/notes/itemNote.ts): the tag record's, else a Game Plan item's. */
function noteOf(tables, projectId, key) {
  const tag = (tables.tag || []).find((t) => t.projectId === projectId && t.kind === "keyword" && rosterKey(t.value) === key);
  if (tag?.note?.trim()) return tag.note;
  const items = (tables.gamePlanItem || []).filter((i) => i.projectId === projectId && i.kind === "keyword" && rosterKey(i.value) === key);
  return items.find((i) => !i.archivedAt && i.notes?.trim())?.notes ?? items.find((i) => i.notes?.trim())?.notes ?? null;
}

async function api(path) {
  const res = await authedFetch(path);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`${path.split("?")[0]}: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
  return body;
}

/** A part that failed says so in its own place; the rest of the overview still comes back. */
async function part(name, fn, errors) {
  try {
    return await fn();
  } catch (e) {
    errors.push({ part: name, error: String(e?.message || e) });
    return null;
  }
}

/** Search Console over one period for the keyword: the numbers the page's four cards show (the keyword's own row for the days), and its pages. */
// The search is a substring match ordered by clicks: a short keyword has many longer ones above it, so the page of rows must not be cut at 50.
async function scPeriod(client, key, start, end) {
  const [{ rows }, qp] = await Promise.all([gsc.queries(client, start, end, { search: key, limit: 500000 }), gsc.queryPages(client, start, end, { query: key }).catch(() => ({ rows: [] }))]);
  const row = (rows ?? []).find((r) => r.query === key) ?? null;
  return {
    start,
    end,
    days: span(start, end),
    ...(row ? { clicks: row.clicks, impressions: row.impressions, ctrPercent: row.ctr != null ? +(row.ctr * 100).toFixed(2) : null, averagePosition: round1(row.position) } : { clicks: 0, impressions: 0, ctr: null, averagePosition: null, note: "Google showed nothing for this keyword in these days." }),
    pages: (qp.rows ?? [])
      .slice()
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 10)
      .map((r) => ({ page: r.page, impressions: r.impressions, clicks: r.clicks, position: round1(r.position) })),
  };
}

/** The period's end when none is given: the last stored day, but never later than the last SETTLED day (Search Console's last days are not final), as the page's live range ends. */
export function defaultEnd(lastDay, today) {
  const settled = addDays(today, -SETTLED_LAG_DAYS);
  return lastDay && lastDay < settled ? lastDay : settled;
}

export function registerKeywordOverviewTools(server) {
  server.registerTool(
    "keyword_overview",
    {
      title: "Everything about one keyword",
      description:
        "Read-only. The app's Keyword page as JSON: for ONE keyword, the one-line summary ('Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · … · named by 2 of 4 AI tools') and then each part: its facts (service, tier, target page, location, devices), Search Console for the period and the period before (clicks, impressions, CTR, average position, the pages that show), Google now on a computer and on a phone apart (position and move, the URL that ranks, the top 10, the 3-pack, ads), Google Maps and the Local Finder, the latest Map grid scan, AI Visibility (named in X of Y AI tools, cited, which competitors they named, Google's AI Overview), the chosen competitors' positions, and the notes for the keyword, its page and the site with 'What changed after' (28 days) for the newest ones. Use it for 'tell me everything about this keyword'. A keyword that is not tracked still answers (Search Console, AI and grid parts show what exists). Nothing is checked, scanned or bought; a part that could not be read says so in `errors` and the rest still comes back. Longer reads: rank_history, gsc_history, grid_results, ai_keyword_visibility, change_results (the note ids are in `notes`), what_it_takes, backlink_gap.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().min(1).max(200).describe("The keyword, as tracked or as Search Console has it (case and spacing do not matter)."),
        start: DAY.optional().describe("Search Console period start (default: the 28 days ending at the last stored day). Use the client's firstDay (gsc_status) for everything stored."),
        end: DAY.optional().describe("Search Console period end (default: the last stored day)."),
      },
    },
    guarded(async ({ project, keyword, start, end }) => {
      const p = await resolveProject(project);
      const key = rosterKey(keyword);
      const own = projectDomain(p);
      const errors = [];
      const { tables } = await readTables(["trackedKeyword", "annotation", "servicePage", "tag", "gamePlanItem"]);
      const mine = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && rosterKey(k.query) === key);
      const tracked = mine.find((k) => k.status === "active") ?? mine[0] ?? null;
      // A keyword that is not tracked is read through a stand-in row so every part shows what exists for it.
      const row = tracked ?? { id: `${p.id}|${key}`, projectId: p.id, query: key, status: "retired", addedAt: 0 };
      const services = (tables.servicePage || []).filter((s) => s.projectId === p.id);
      const service = keywordServiceOf({ query: row.query, location: row.location, tags: row.tags }, services);
      const devices = tracked ? keywordDevices(p, row) : [];

      const client = await gscClientForProject(p.id).catch(() => null);
      const endDay = end ?? defaultEnd(client?.stored?.lastDay, new Date().toISOString().slice(0, 10));
      const startDay = start ?? addDays(endDay, -27);
      const prevEnd = addDays(startDay, -1);
      const prevStart = addDays(prevEnd, -(span(startDay, endDay) - 1));

      const base = (k) => ({ keyword: k.query, tracked: k.status === "active" });
      const [ranks, organic, maps, finder, sc, scBefore, grid, ai] = await Promise.all([
        part("positions", async () => (await trackedWithPositions(p, [row], base)).keywords[0], errors),
        part("google", async () => (await market(`latest?client=${q(p.id)}&items=100`)).checks, errors),
        part("maps", async () => (await market(`latest?client=${q(p.id)}&items=100&kind=maps`)).checks, errors),
        part("localFinder", async () => (p.finderSchedule?.on ? (await market(`latest?client=${q(p.id)}&items=100&kind=finder`)).checks : []), errors),
        client ? part("searchConsole", () => scPeriod(client, key, startDay, endDay), errors) : null,
        client ? part("searchConsolePeriodBefore", () => scPeriod(client, key, prevStart, prevEnd), errors) : null,
        part("mapGrid", async () => {
          const list = await market(`grid/scans?client=${q(p.id)}&keyword=${q(key)}`);
          const scans = list.scans ?? [];
          const done = scans.filter((s) => s.status === "done" || s.status === "partial");
          if (!done.length) return { scanned: false, running: scans.some((s) => s.status === "running"), note: "Not scanned yet. A scan is started and priced on Local → Map grid (grid_scan shows the cost first)." };
          const d = await market(`grid/scan?client=${q(p.id)}&id=${done[0].id}`);
          return {
            scanned: true,
            latest: { id: done[0].id, scannedAt: iso(done[0].startedAt), label: scanLabel(done[0]), imported: !!done[0].imported, baseline: !!done[0].baseline, points: d.metrics.points, averageRank: d.metrics.avgRank, averageTotalRank: d.metrics.avgTotalRank, shareOfTop3Percent: d.metrics.shareTop3, foundAtPercent: d.metrics.foundAt, changeSinceTheScanBefore: d.change ?? done[0].change ?? null, whoOwnsTheMap: d.leaders.slice(0, 5).map((l) => ({ name: l.name, domain: l.domain, shareOfTop3Percent: l.shareTop3 })) },
            scans: done.slice(0, 12).map((s) => ({ id: s.id, scannedAt: iso(s.startedAt), label: scanLabel(s), shareOfTop3Percent: s.metrics?.shareTop3 ?? null })),
          };
        }, errors),
        part("aiVisibility", async () => {
          const k = await api(`/api/ai/keywords?client=${q(p.id)}`);
          const r = k.board.rows.find((x) => rosterKey(x.keyword) === key);
          if (!r) return { read: false, note: "AI answers are read for tracked keywords: Google's AI Overview comes free with the Google check; AI Mode and the chat assistants are asked when the keyword switch is on (set_ai_tracking keywords: true, after the owner's yes)." };
          const named = new Map();
          for (const x of Object.values(r.reads)) for (const n of x.named ?? []) if (n.who !== "client") named.set(n.name, (named.get(n.name) ?? 0) + 1);
          return {
            read: true,
            keywordSwitchOn: k.on,
            ...(r.brand ? { brandCheck: true } : {}),
            summary: keywordLine(r),
            namedIn: r.named,
            citedIn: r.cited,
            competitorsNamed: [...named].map(([name, answers]) => ({ name, inAnswers: answers })).sort((a, b) => b.inAnswers - a.inAnswers),
            googleAiOverview: r.overview ? { state: r.overview.state, at: iso(r.overview.at) } : null,
            platforms: Object.fromEntries(Object.entries(r.reads).map(([id, x]) => [id, { named: x.mentioned, rank: x.rank, siteCited: x.cited, at: iso(x.at), fromGoogleCheck: x.fromGoogleCheck, namedBusinesses: x.named.map((n) => n.name), sources: x.sources.slice(0, 8).map((s) => s.domain), ...(x.text ? { overviewText: x.text } : {}) }])),
          };
        }, errors),
      ]);

      // Google and Maps now, per device: the same checkOnDevice the SERP Tracker row uses.
      const kwLike = { query: row.query, ...(row.location ? { location: row.location } : {}) };
      const identity = p.business ? { phone: p.business.telephone, name: p.business.gmbName } : undefined;
      const googleBy = {};
      const mapsBy = {};
      const mapsId = mapsIdentity(p, own);
      for (const [name, device] of [["computer", "desktop"], ["phone", "mobile"]]) {
        const c = organic ? checkOnDevice(organic, kwLike, device) : null;
        if (c) {
          const pos = own ? positionOf(c.items, own) : null;
          const before = c.previous && own ? positionOf(c.previous.items, own) : undefined;
          const lsa = lsaOf(c.items, own ?? undefined, identity);
          googleBy[name] = {
            checkedAt: iso(c.checkedAt),
            location: c.location,
            depth: c.depth,
            position: pos,
            ...(pos == null ? { notIn: `not in the top ${c.depth}` } : {}),
            previous: before ?? null,
            change: pos != null && before != null ? before - pos : null,
            rankingUrl: own ? topDomains(c.items, 100).find((t) => t.domain === own)?.url ?? null : null,
            threePack: packPosition(c.items, own, identity),
            threePackShown: c.items.some((i) => i.type === "local_pack"),
            ads: lsa.shown ? { advertisers: lsa.advertisers.length, youRunAds: lsa.mineRuns, text: lsa.text } : null,
            top10: topDomains(c.items, 10).map((t) => ({ position: t.position, domain: t.domain, url: t.url ?? null, title: t.title ?? null })),
          };
        } else googleBy[name] = devices.includes(device) ? { checked: false, note: "Set to be checked on this device, but no check is stored yet." } : null;
        const mc = maps ? checkOnDevice(maps, kwLike, device) : null;
        const r = mc ? mapsPositionRead(mc, mapsId) : null;
        mapsBy[name] = r ? { checkedAt: iso(r.checkedAt), location: mc.location, position: r.position, ...(r.position == null ? { notIn: `not in the top ${r.depth}` } : {}), previous: r.previous ?? null, change: r.moved } : null;
      }

      // Notes for the keyword, its page and the site, with "What changed after" for the newest three.
      const notes = notesInScope(p.id, tables.annotation || [], (tables.trackedKeyword || []).filter((k) => k.projectId === p.id), { kind: "keyword", value: row.query })
        .sort((a, b) => b.day.localeCompare(a.day))
        .map((n) => ({ id: n.eventId, annotationId: n.id, day: n.day, kind: n.kind, label: n.label, ...(n.note ? { note: n.note } : {}) }));
      const after = await Promise.all(
        notes.slice(0, 3).map((n) =>
          part(`whatChangedAfter ${n.day}`, async () => {
            const o = await api(`/api/learn/keyword-outcome?client=${q(p.id)}&event=${q(n.id)}`);
            const v = keywordResultsView(o, [AFTER_WINDOWS[0]]);
            const mineRow = v.keywords.find((x) => rosterKey(x.keyword) === key);
            return { note: n.id, day: n.day, label: n.label, thisKeyword: mineRow ?? null, ...(mineRow ? {} : { notCovered: "This keyword is not among the keywords that note's table covers." }), howToRead: v.howToRead };
          }, errors),
        ),
      );

      const aiSummary = ai?.read && !ai.brandCheck && ai.namedIn?.of ? { named: ai.namedIn.hits, of: ai.namedIn.of } : null;
      const g = (name) => (googleBy[name] && googleBy[name].checkedAt ? { position: googleBy[name].position, depth: googleBy[name].depth } : null);
      const m0 = mapsBy.computer?.checkedAt ? mapsBy.computer : mapsBy.phone?.checkedAt ? mapsBy.phone : null;
      const summary = summaryParts({
        devices: tracked ? devices : ["desktop", "mobile"].filter((d) => googleBy[d === "desktop" ? "computer" : "phone"]?.checkedAt),
        google: { desktop: g("computer"), mobile: g("phone") },
        maps: m0 ? { position: m0.position, depth: m0.position == null ? Number(String(m0.notIn).replace(/\D/g, "")) || 100 : 100 } : null,
        searchConsole: sc ? { position: sc.averagePosition, impressions: sc.impressions, periodLabel: `from ${startDay} to ${endDay}` } : null,
        ai: aiSummary,
      }).join(" · ");

      const finderCheck = (finder ?? []).filter((c) => c.keyword === key).sort((a, b) => b.checkedAt - a.checkedAt)[0];
      const own1 = (items) => (own ? positionOf(items, own) : null);
      const chosen = (row.competitors ?? []).map((c) => ({ domain: c.domain, chosenBy: c.chosenBy ?? null, computer: googleBy.computer?.checkedAt && organic ? positionOf(checkOnDevice(organic, kwLike, "desktop").items, c.domain) : null, phone: googleBy.phone?.checkedAt && organic ? positionOf(checkOnDevice(organic, kwLike, "mobile").items, c.domain) : null }));

      return json({
        project: projectRef(p),
        keyword: row.query,
        summary,
        facts: {
          tracked: tracked?.status === "active",
          service: service.service,
          mainKeyword: service.main,
          tier: row.tier ?? null,
          targetPage: row.pageUrl ?? null,
          location: row.location ?? null,
          devices,
          checkedFrom: ranks?.checkFrom ?? null,
          schedule: ranks?.schedule ?? null,
          note: noteOf(tables, p.id, key),
        },
        searchConsole: client
          ? { period: sc, periodBefore: scBefore, last28DaysAsTheSerpTrackerRowReadsThem: ranks?.rank ?? null, note: "Devices and countries are stored for the whole site only (gsc_devices, gsc_countries), not per keyword." }
          : { note: "No Search Console history is stored for this client." },
        google: { ...googleBy, note: "The latest stored check on each device (never mixed). Nothing was checked by this call: run_serp_check shows the price first." },
        maps: { ...mapsBy, localFinder: finderCheck ? { checkedAt: iso(finderCheck.checkedAt), position: own1(finderCheck.items) ?? null, depth: finderCheck.depth } : null, mapCompetitors: (row.mapCompetitors ?? []).map((c) => ({ name: c.name, domain: c.domain ?? null, chosenBy: c.chosenBy })) },
        mapGrid: grid,
        aiVisibility: ai,
        competitors: { chosen, seeAlso: "competitor_positions (check by check), what_it_takes, backlink_gap" },
        notes,
        whatChangedAfter: after.filter(Boolean),
        ...(errors.length ? { errors } : {}),
      });
    }),
  );
}
