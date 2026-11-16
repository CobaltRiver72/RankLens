// The compact reads the onboarding needs (docs/ONBOARDING-PLAN.md Part 2 #4 and #5), each ONE call where it used to be dozens:
//   city_keyword_candidates   per location page's city, the stored Search Console queries that name it (5+ impressions over all stored days, a service of
//                             the client's), flagged: already on the roster, ranking on the wrong page; home and office queries kept when the client
//                             offers that service, else in their own group for Kalraj. Reads only.
//   positions_table           keyword, device, position, ranking page, map pack, for a list of keywords, from the STORED Google checks. Reads only.
//   tracking_cost_summary     every paid switch of a client, over 30 days, and the total: the screens' own cost functions, to the cent. Reads only.
import { asideNote } from "../../src/lib/serp/aside.ts";
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { devicesOf } from "../../src/lib/rank/schedule.ts";
import { checkOnDevice } from "../../src/lib/rank/deviceCheck.ts";
import { keywordState } from "../../src/lib/rank/keywordState.ts";
import { SCHEDULED_CHECK_PREFIX } from "../../src/lib/rank/keywordState.ts";
import { readSerp, mapPackWord } from "../../src/lib/rank/serpRead.ts";
import { switchCosts } from "../../src/lib/rank/switchCosts.ts";
import { aiBoxKeywords } from "../../src/lib/rank/aiBox.ts";
import { DEFAULT_MIN_IMPRESSIONS, HOME_OFFICE_FLAG, HOME_OFFICE_WORDS, cityCandidates, offersHomeOfficeWork } from "../../src/lib/local/cityCandidates.ts";
import { enrichLocal } from "../../src/lib/local/enrichLocal.ts";
import { makeBrandMatcher } from "../../src/lib/engine/enrich.ts";
import { gscClientForProject } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { buildLocalContext } from "./local.mjs";
import { gbpxRead } from "./gbpExtras.mjs";

const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const pathOf = (u) => {
  if (!u) return null;
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};
const firstPart = (loc) => String(loc || "").split(",")[0];

export function registerOnboardingReadTools(server) {
  // ------------------------------------------------------------------------------------------------ city_keyword_candidates
  server.registerTool(
    "city_keyword_candidates",
    {
      title: "City keyword candidates, per location page",
      description:
        "ONE call per client instead of one keywords_for_page call per location page and a hand filter. For each city the client has a location page for: the stored Search Console queries that NAME that city and a service of the client's, with 5 or more impressions over ALL the stored days (start defaults to the first stored day: read gsc_status; pass start to narrow). Dropped, and counted with a few examples so you can see what the rules removed: brand searches, competitors' names, other cities (they belong on their own page, or this client has none) and near-me queries that name no city. HOME AND OFFICE QUERIES (residential, commercial, home, house, building, office, storefront, apartment) are a real service for some clients (home and office tint): they are KEPT in `cities` (flagged homeOffice: true) when the client offers it (its services, serviceTerms or industry say home, residential, commercial, office, flat glass or architectural film; `rules.offersHomeOffice` says which) and otherwise returned in the separate `homeAndOffice` group, per city, flagged for Kalraj, never dropped and never filed or tracked by the pipeline until he says so. excludeWords overrides all of that: pass it and those words drop a query as before ([] keeps every query, no flag). Each candidate carries: service, targetPage (the city's own service page when it has one, else its city page), onRoster (null, or its state: tracking, filed or retired, and its target page), rankingPage and wrongPage (Google shows another page of the site for it than the target: the fix is on the page, not a new target), impressions, clicks, average position. Location pages whose city cannot be read are listed as unplaced. Read-only: nothing is filed or tracked. To file the ones the owner approves: add_tracked_keywords with tier supporting, priority low, tags [service, \"location\"], location the city, targetPage the candidate's, track false; then qualify_keywords for the live check, then apply.",
      inputSchema: {
        project: PROJECT,
        start: DAY.optional().describe("Default: the first day Search Console data is stored for this client (all stored days)."),
        end: DAY.optional().describe("Default: the last stored day."),
        minImpressions: z.number().int().min(1).max(100000).optional().describe(`Impressions over the range a query needs. Default ${DEFAULT_MIN_IMPRESSIONS}.`),
        city: z.string().optional().describe("Only this city."),
        excludeWords: z.array(z.string().min(1).max(40)).max(40).optional().describe(`Words that drop a query. Left out: the home and office rule (${HOME_OFFICE_WORDS.join(", ")}: kept when the client offers home or office work, else held in homeAndOffice). Pass the words to drop them whatever the client offers; [] keeps every query.`),
        includeOnRoster: z.boolean().optional().describe("false: leave out the candidates already on the roster. Default true (they are flagged)."),
      },
    },
    guarded(async (a) => {
      const p0 = await resolveProject(a.project);
      const client = await gscClientForProject(p0.id);
      if (!client) throw new Error(`${p0.name} has no Search Console history in the lifetime store, so there are no queries to read.`);
      const start = a.start ?? client.stored?.firstDay;
      const end = a.end ?? client.stored?.lastDay;
      if (!start || !end) throw new Error(`${p0.name}'s Search Console has nothing stored yet.`);
      const ctx = await buildLocalContext({ project: p0.id, start, end });
      const { p, clientState, current, queryPageRows, gazetteer, services, curatedPlaces, sitePages, brandTerms } = ctx;
      const { tables } = await readTables(["trackedKeyword", "serpCheck"]);
      const scheduled = new Set((tables.serpCheck || []).filter((c) => c.projectId === p.id && String(c.id).startsWith(SCHEDULED_CHECK_PREFIX)).map((c) => rosterKey(c.keyword)));
      const roster = new Map((tables.trackedKeyword || []).filter((k) => k.projectId === p.id).map((k) => [rosterKey(k.query), { state: keywordState(k, scheduled.has(rosterKey(k.query))), targetPage: k.pageUrl ?? null }]));
      const competitorMatcher = makeBrandMatcher(p.competitorNames || []);
      const brandMatcher = makeBrandMatcher(brandTerms);
      // Home and office work is a service of this client when its services, serviceTerms or industry say so.
      const offersHomeOffice = offersHomeOfficeWork([...services.flatMap((s) => [s.name, ...(s.synonyms ?? [])]), ...(p.serviceTerms ?? []), ...(p.industry ?? [])]);
      const res = cityCandidates({
        queries: current,
        queryPages: queryPageRows,
        sitePages: (sitePages || []).map((s) => ({ url: s.url, kind: s.kind })),
        places: curatedPlaces,
        services,
        enrich: (query) => enrichLocal(query, { curatedPlaces, gazetteer, clientState: clientState || undefined, services, competitorMatcher, brandMatcher }),
        roster,
        minImpressions: a.minImpressions,
        excludeWords: a.excludeWords,
        offersHomeOffice,
      });
      const only = a.city?.trim().toLowerCase();
      let cities = only ? res.cities.filter((c) => c.city.toLowerCase() === only) : res.cities;
      let homeAndOffice = only ? res.homeAndOffice.filter((c) => c.city.toLowerCase() === only) : res.homeAndOffice;
      if (a.includeOnRoster === false) {
        cities = cities.map((c) => ({ ...c, candidates: c.candidates.filter((x) => !x.onRoster) }));
        homeAndOffice = homeAndOffice.map((c) => ({ ...c, candidates: c.candidates.filter((x) => !x.onRoster) }));
      }
      const pathly = (c) => ({ ...c, pages: c.pages.map((pg) => ({ page: pg.url, ...(pg.service ? { service: pg.service } : {}) })) });
      const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
      return json({
        project: projectRef(p),
        range: { start, end, days },
        source: `Search Console, the server's lifetime store: every query with ${res.rules.minImpressions}+ impressions over ${start} → ${end} that names a city the client has a location page for`,
        totals: res.totals,
        rules: { ...res.rules, service: "the query names one of the client's services (a service page, or the niche synonym list)", dropped: res.dropped, droppedExamples: res.droppedSamples },
        cities: cities.map(pathly),
        ...(homeAndOffice.length ? { homeAndOffice, homeAndOfficeFlag: `${HOME_OFFICE_FLAG} Not in \`cities\`: do not file or track these on your own; show them to Kalraj and ask.` } : {}),
        ...(res.unplaced.length ? { unplacedLocationPages: res.unplaced, unplacedNote: "Location pages whose city could not be read from the address (add the city to Client → Local places, or check the page's address)." } : {}),
        ...(current.length >= 50000 ? { warning: "The client has 50,000+ queries: the list read may be cut short." } : {}),
        next: "File the approved ones with add_tracked_keywords (track: false), then qualify_keywords for the live check. A keyword flagged wrongPage is fixed on the page; filing it with the city's page as targetPage is still right.",
      });
    }),
  );

  // ------------------------------------------------------------------------------------------------ positions_table
  server.registerTool(
    "positions_table",
    {
      title: "Positions table: keyword × device from the stored checks",
      description:
        "ONE call instead of one serp_snapshot per keyword. For a list of keywords (default: every tracked keyword), each device: the position of the client in the newest STORED Google check (organic, where the check was read to), the page that ranks, and the map pack (the Businesses box on Google: #2, not in pack, or no pack shown), with the check's date and place. Read-only and free: it never runs a check (qualify_keywords and run_serp_check buy them). Rows are arrays under `columns`, so 200 rows stay small. A keyword with no stored check on a device says so: position \"no check\". 'not in top N' means looked for and not found in the N results read (N = the check's depth), never missing data. Google Maps rank is in list_tracked_keywords (mapsPosition); this is the Google results page. keywords may include keywords that are only filed, or not on the roster at all.",
      inputSchema: {
        project: PROJECT,
        keywords: z.array(z.string().min(1).max(300)).min(1).max(500).optional().describe("Default: every tracked keyword (state tracking). Or name the keywords."),
        devices: z.enum(["desktop", "mobile", "both"]).optional().describe('"both" (default), "desktop" (a computer) or "mobile" (a phone).'),
        state: z.enum(["tracking", "filed", "retired", "all"]).optional().describe("Which roster keywords when keywords is not given. Default tracking."),
        includeSetAside: z.boolean().optional().describe("Also read Google checks that were SET ASIDE (kept but left out of every number: a broken check). Default false: the newest check that still counts answers."),
      },
    },
    guarded(async ({ project, keywords, devices = "both", state = "tracking", includeSetAside = false }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword", "serpCheck"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const rows = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      const scheduled = new Set((tables.serpCheck || []).filter((c) => c.projectId === p.id && String(c.id).startsWith(SCHEDULED_CHECK_PREFIX)).map((c) => rosterKey(c.keyword)));
      const stateOf = (k) => keywordState(k, scheduled.has(rosterKey(k.query)));
      const picked = keywords ? keywords.map((kw) => rows.find((k) => rosterKey(k.query) === rosterKey(kw)) ?? { query: kw.trim(), _notOnRoster: true }) : rows.filter((k) => state === "all" || stateOf(k) === state);
      if (!picked.length) throw new Error(keywords ? "No keywords." : `${p.name} has no ${state === "all" ? "" : `${state} `}keywords. Pass keywords to read specific ones.`);
      const organicRead = await market(`latest?client=${encodeURIComponent(p.id)}&items=100${includeSetAside ? "&includeSetAside=1" : ""}`);
      const organic = organicRead.checks;
      const who = { domain: projectDomain(p), phone: p.business?.telephone ?? null, name: p.business?.gmbName ?? null };
      const out = [];
      let found = 0;
      let notFound = 0;
      let noCheck = 0;
      for (const k of picked) {
        for (const device of devicesOf(devices)) {
          const c = checkOnDevice(organic, { query: k.query, location: k.location }, device);
          if (!c) {
            noCheck++;
            out.push([k.query, device === "mobile" ? "phone" : "computer", "no check", null, null, null, firstPart(k.location)]);
            continue;
          }
          const r = readSerp(c.items, who);
          if (r.position != null) found++;
          else notFound++;
          out.push([k.query, device === "mobile" ? "phone" : "computer", r.position ?? `not in top ${c.depth}`, pathOf(r.page), mapPackWord(r.mapPack), day(c.checkedAt), firstPart(c.location)]);
        }
      }
      return json({
        project: projectRef(p),
        source: "the newest stored Google check of each keyword on each device (nothing was run)",
        summary: `${picked.length} keyword${picked.length === 1 ? "" : "s"}: ${found} found, ${notFound} not found, ${noCheck} with no stored check (rows are keyword × device).`,
        counts: { keywords: picked.length, rows: out.length, found, notFound, noCheck },
        ...asideNote(organicRead.setAsideCount ?? 0, includeSetAside),
        columns: ["keyword", "device", "position", "page", "mapPack", "checked", "place"],
        rows: out,
        ...(keywords && picked.some((k) => k._notOnRoster) ? { notOnRoster: picked.filter((k) => k._notOnRoster).map((k) => k.query) } : {}),
      });
    }),
  );

  // ------------------------------------------------------------------------------------------------ tracking_cost_summary
  server.registerTool(
    "tracking_cost_summary",
    {
      title: "What this client's paid switches cost, in one read",
      description:
        "ONE read instead of the cost split over many calls: every paid switch of the client with its cost over 30 days, and the total. Google rankings, Google Maps rank, More businesses rank, Map grid, Keyword volumes, Report screenshots (the Tracking setup screen's total), Business Profile tracking, the review race and posts-and-photos reads, AI visibility (Core, starred daily, discovery, sentiment as set), AI for each keyword, All shops nearby, and competitor backlink pulls (DataForSEO is dollars; Ahrefs, Semrush and Mangools are units and stay units, never added to the dollars). Each line comes from the function that switch's own screen uses, for the client's settings and tracked keywords as they are now, so it matches the screens (and onboarding_status's monthly costs) to the cent; totalUsd is the sum of the lines as shown (each to the cent), totalExact the same before rounding. A switch that is off has no line. Say the total to the owner before any switch is turned on; read it back after. Read-only and free.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword", "serpCheck"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const rows = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      // The computer checks that also ask for the Google AI Overview (+$0.0006 each): read from the client's stored checks, priced into Google rankings.
      const aiBox = aiBoxKeywords(rows, (tables.serpCheck || []).filter((c) => c.projectId === p.id));
      const notes = [];
      let gbpExtras = null;
      try {
        gbpExtras = (await gbpxRead(`switches?client=${encodeURIComponent(p.id)}`)).switches;
      } catch (e) {
        notes.push(`The Business Profile review race and posts switches could not be read (${String(e?.message || e).slice(0, 120)}): any that is on is missing from the total.`);
      }
      const active = rows.filter((k) => k.status === "active");
      let measured = {};
      try {
        const res = await authedFetch(`/api/ai/settings?client=${encodeURIComponent(p.id)}`);
        const s = await res.json().catch(() => null);
        measured = Object.fromEntries(Object.entries(s?.measured ?? {}).map(([k, v]) => [k, v?.usd]));
      } catch {
        /* no measured prices: Claude and Perplexity are counted as not asked, which is what the scheduler does without them */
      }
      const c = switchCosts({ project: p, keywords: rows, gbpExtras, measured, aiBox });
      const units = c.lines.filter((l) => l.units);
      return json({
        project: projectRef(p),
        source: "the client's settings and tracked keywords as stored now, priced by the screens' own cost functions",
        per: "30 days",
        trackedKeywords: active.length,
        totalUsd: c.totalShown,
        totalExact: c.totalUsd,
        summary: `${p.name}'s paid switches cost $${c.totalShown.toFixed(2)} over 30 days (${c.lines.filter((l) => l.usd > 0).length} switch${c.lines.filter((l) => l.usd > 0).length === 1 ? "" : "es"} on, ${active.length} tracked keywords).${units.length ? ` Also, in units not dollars: ${units.map((l) => `${l.units.amount.toLocaleString("en-US")} ${l.units.unit}`).join(", ")}.` : ""}`,
        switches: c.lines.map((l) => ({ switch: l.label, usd: +l.usd.toFixed(2), exactUsd: l.usd, detail: l.detail, ...(l.units ? { units: l.units } : {}) })),
        ...(notes.length ? { notes } : {}),
        notIncluded: "One-off buttons that run only when pressed (keyword difficulty, keyword gap, top pages, a one-time map grid scan, a check or Check again, a Business Profile backfill) and the monthly report drafts (free).",
      });
    }),
  );
}
