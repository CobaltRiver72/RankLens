// Local grid — place×service demand and rank (round-5 Local rebuild).
//
// Same "shared, pure module, unmodified" discipline as rank.mjs's
// cannibalisation_report: buildLocalGrid() (src/lib/local/grid.ts) is loaded
// directly and does the actual work; this file is assembly — resolve the
// project, fetch GSC rows and the gazetteer over HTTP (gscSource.mjs /
// placesSource.mjs — the hosted deploy's data, not local files), and shape
// the JSON answer.
import { z } from "zod";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { gazetteerFor } from "../placesSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { stateAbbr } from "../../src/lib/geo/usStates.ts";
import { makeBrandMatcher, deriveBrandTerms } from "../../src/lib/engine/enrich.ts";

function defaultRange(start, end) {
  const e = end ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const s = start ?? new Date(Date.parse(`${e}T00:00:00Z`) - 27 * 86_400_000).toISOString().slice(0, 10);
  return { start: s, end: e };
}

/** The range immediately preceding [start, end], same length — for period-over-period demand. */
function previousRange(start, end) {
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  const pEnd = new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const pStart = new Date(Date.parse(`${pEnd}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { start: pStart, end: pEnd };
}

/**
 * Everything both local_grid and keywords_by_city need to turn a client's raw
 * GSC rows into real place×service matches, with zero manual setup: the
 * range, the gazetteer, the client's state (on file or inferred), its
 * services (confirmed ones plus every one auto-derived from its own service
 * pages, niche-pack-enriched), and its curated places (on file plus every one
 * auto-derived from its own location pages). One function so the two tools
 * can never quietly drift onto different rules for the same client (round-6
 * rule: keywords_by_city moves onto local_grid's own engine).
 */
export async function buildLocalContext(a) {
  const p = await resolveProject(a.project);
  const client = await gscClientForProject(p.id);
  if (!client) throw new Error(`${p.name} has no Search Console history in the lifetime store, so there is no local demand to read.`);
  const { start, end } = defaultRange(a.start, a.end);
  const prev = previousRange(start, end);

  let clientState = stateAbbr(p.business?.addressRegion);

  // Every query in range, not the default top-1000-by-clicks page — a
  // truncated query list would silently under-count a cell's demand
  // (and break the acceptance test that Local's totals match an
  // independent sum of the raw query list).
  const [{ rows: current }, { rows: previousRows }, { rows: queryPageRows }, gazetteer, extra] = await Promise.all([
    gsc.queries(client, start, end, { limit: 50000 }),
    gsc.queries(client, prev.start, prev.end, { limit: 50000 }),
    gsc.queryPages(client, start, end),
    gazetteerFor(clientState), // "" (unknown) fetches the whole gazetteer — see placesSource.mjs
    readTables(["servicePage", "sitePage"]),
  ]);

  const sitePages = (extra.tables.sitePage || []).filter((s) => s.projectId === p.id).map((s) => ({ url: s.url, kind: s.kind }));

  // Services: the operator's own confirmed ServicePage rows always win on a
  // name collision; everything else is derived straight from the client's
  // own service pages (round-6 rule: zero manual setup), each enriched with
  // a matching niche pack's full synonym list so a page like
  // "/ceramic-coating/" becomes the service "Ceramic coating" with every
  // real phrasing a searcher uses, not just its own two-word slug.
  const servicePages = (extra.tables.servicePage || []).filter((s) => s.projectId === p.id);
  const manualServices = servicePages
    .filter((s) => s.name)
    .map((s) => ({ name: s.name, synonyms: s.synonyms?.length ? s.synonyms : [s.name] }));
  const { pickNichePack } = await import("../../src/lib/local/nichePacks.ts");
  const { deriveServicesFromPages } = await import("../../src/lib/local/deriveServices.ts");
  const nichePack = pickNichePack(sitePages, current);
  const autoServices = deriveServicesFromPages(sitePages, nichePack);
  const seenServiceNames = new Set(manualServices.map((s) => s.name.toLowerCase()));
  const services = [...manualServices, ...autoServices.filter((s) => !seenServiceNames.has(s.name.toLowerCase()))];
  const serviceSynonymWords = new Set(services.flatMap((s) => s.synonyms.flatMap((syn) => syn.toLowerCase().split(/\s+/).filter(Boolean))));
  const { LOCAL_MODIFIER_WORDS } = await import("../../src/lib/local/modifiers.ts");

  // No address on file (the common case — round-5 report): infer the
  // client's own state from its city-page URLs, else from where its own
  // local demand actually clusters. Never overrides a real address.
  if (!clientState) {
    const { inferClientState } = await import("../../src/lib/local/inferState.ts");
    clientState = inferClientState(sitePages, current, gazetteer, serviceSynonymWords, LOCAL_MODIFIER_WORDS) || "";
  }

  // Curated places: the new, richer list when the operator has filled it in
  // (LocalPlacesDialog), the older plain `cities` list, AND every place named
  // by one of the client's own city pages (round-5 rule 6 — a page for a
  // city is real evidence the business serves it, whether or not anyone has
  // ever added that city to a curated list by hand).
  const { deriveServiceAreaPlaces, deriveOurPages } = await import("../../src/lib/local/ourPages.ts");
  const manualPlaces = (p.localPlaces?.length ? p.localPlaces : (p.cities || []).map((name) => ({ name, region: clientState })))
    .filter((c) => c.name)
    .map((c) => ({ name: c.name, region: (c.region || "").toUpperCase() || undefined }));
  const autoPlaces = deriveServiceAreaPlaces(sitePages, gazetteer, clientState || undefined);
  const seenPlaces = new Set(manualPlaces.map((c) => `${c.name.toLowerCase()}|${(c.region || "").toLowerCase()}`));
  const curatedPlaces = [...manualPlaces, ...autoPlaces.filter((c) => !seenPlaces.has(`${c.name.toLowerCase()}|${c.region.toLowerCase()}`))];

  const ourPages = deriveOurPages(
    sitePages,
    services,
    curatedPlaces.map((c) => ({ name: c.name, region: c.region || "" })),
  );

  const brandTerms = p.brandTerms !== undefined ? p.brandTerms : deriveBrandTerms(p.name, p.client);

  return { p, start, end, prev, clientState, current, previousRows, queryPageRows, gazetteer, services, curatedPlaces, sitePages, ourPages, brandTerms };
}

export function registerLocalTools(server) {
  server.registerTool(
    "local_grid",
    {
      title: "Local grid — place × service demand and rank",
      description:
        "Every place×service cell for a client: demand (impressions/clicks, current vs previous window), impression-weighted " +
        "and best position, the page Google actually shows vs. the page that should win, and flags (demand-no-page, " +
        "page-no-demand, wrong-page, cannibalised, close-to-page1) with a priority score and the numbers behind it. " +
        '"near me"/"nearby"/"close to me"/"open now" queries appear under place "Implicit local", never merged into a ' +
        "named place. A real place (matched against the US Census gazetteer) that isn't on the client's own curated " +
        "list yet still gets a normal cell (marked outsideServiceArea) — it's real, actionable demand, not dropped. " +
        "Competitor-business-name and branded queries are excluded from demand entirely. Services are also zero-setup: " +
        "every real service page the crawl found becomes a service (an operator-confirmed ServicePage always wins on a name " +
        "collision), enriched with a niche synonym pack (auto detailing/tint/PPF, tattoo studio) when the client's own pages " +
        "and queries fit one. If \"Other\" still holds more than 30% of local demand, otherOverflow lists the top individual " +
        "queries that need a service added. To act on a flagged cell, use " +
        'create_issue with dedupeKey "local:<place>|<service>|<flag>" (see each cell\'s issueDedupeKey), or create_work_item.',
      inputSchema: {
        project: PROJECT,
        start: DAY.optional(),
        end: DAY.optional().describe("Default: the last 28 days to yesterday."),
        minImpressions: z.number().int().min(0).optional().describe("Demand threshold for the demand-no-page/close-to-page1 flags. Default 15."),
        service: z.string().optional().describe("Filter to one service (by name)."),
        place: z.string().optional().describe("Filter to one place (or \"Implicit local\")."),
        limit: z.number().int().min(1).max(500).optional().describe("Cells to return (default 100), sorted by score desc."),
        // Added 2026-10-19 (Kalraj: "it should know which cities / location pages we are targeting right now"). local_grid is frozen for
        // LinkMap: an option and fields only; a call without targetOnly answers as before, plus the target fields.
        targetOnly: z.boolean().optional().describe("Only the client's target cities (its place list, Client → Local places) and \"Implicit local\": the cells LinkMap should plan pages and links for. The others are possible new targets."),
      },
    },
    guarded(async (a) => {
      const ctx = await buildLocalContext(a);
      const { p, start, end, prev, current, previousRows, queryPageRows, gazetteer, services, curatedPlaces, ourPages, brandTerms } = ctx;
      let clientState = ctx.clientState;

      const { buildLocalGrid } = await import("../../src/lib/local/grid.ts");
      const report = buildLocalGrid(current, previousRows, queryPageRows, ourPages, {
        curatedPlaces,
        gazetteer,
        clientState: clientState || undefined,
        services,
        competitorMatcher: makeBrandMatcher(p.competitorNames || []),
        brandMatcher: makeBrandMatcher(brandTerms),
        minImpressions: a.minImpressions,
      });

      let cells = report.cells;
      if (a.service) cells = cells.filter((c) => c.service.toLowerCase() === a.service.trim().toLowerCase());
      if (a.place) cells = cells.filter((c) => c.place.toLowerCase() === a.place.trim().toLowerCase());
      if (a.targetOnly) cells = cells.filter((c) => !c.isOutsideServiceArea);
      const limit = a.limit ?? 100;
      const r1 = (n) => +n.toFixed(1);
      const { localCellIssueKey } = await import("../../src/lib/local/grid.ts");

      const byFlagKind = {};
      for (const c of report.cells) for (const f of c.flags) byFlagKind[f.kind] = (byFlagKind[f.kind] || 0) + 1;

      // "Other" must not swallow everything (round-6 rule 5): when it's more
      // than 30% of all local demand, surface it with the individual queries
      // that need a service, rather than leaving it as one opaque bucket.
      const totalLocalImpressions = report.cells.reduce((s, c) => s + c.demand.impressions, 0);
      const otherShare = totalLocalImpressions > 0 ? report.unmatchedServiceOther / totalLocalImpressions : 0;
      const otherOverflow = otherShare > 0.3
        ? { sharePct: r1(otherShare * 100), topUnmappedPhrases: report.topOtherQueries }
        : null;

      return json({
        project: projectRef(p),
        range: { start, end },
        previousRange: prev,
        clientState: clientState || null,
        cellsTotal: report.cells.length,
        cells: cells.slice(0, limit).map((c) => ({
          place: c.place,
          region: c.region ?? null,
          service: c.service,
          isImplicitLocal: c.isImplicitLocal,
          isOutsideServiceArea: c.isOutsideServiceArea,
          // A city the client targets now (on its list), or "Implicit local": plan pages and links for these. false = a possible new target.
          target: !c.isOutsideServiceArea,
          demand: c.demand,
          position: { weighted: r1(c.position.weighted), best: r1(c.position.best) },
          queries: c.queries,
          rankingPage: c.rankingPage ?? null,
          ourPage: c.ourPage ?? null,
          flags: c.flags,
          score: r1(c.score),
          scoreExplain: { demand: r1(c.scoreExplain.demand), positionGap: r1(c.scoreExplain.positionGap), pageFit: c.scoreExplain.pageFit },
          issueDedupeKeys: c.flags.map((f) => localCellIssueKey(c.place, c.service, f.kind)),
        })),
        outsideServiceArea: report.outsideServiceArea,
        // The cities the client targets now (Client → Local places, else its city list), and whether only those were returned.
        targetCities: curatedPlaces.map((c) => (c.region ? `${c.name}, ${c.region}` : c.name)),
        ...(a.targetOnly ? { targetOnly: true, cellsTarget: report.cells.filter((c) => !c.isOutsideServiceArea).length } : {}),
        unmatchedServiceOther: report.unmatchedServiceOther,
        otherOverflow,
        totals: { cellsFlagged: report.cells.filter((c) => c.flags.length > 0).length, byFlagKind },
      });
    }),
  );

  server.registerTool(
    "keywords_by_city",
    {
      title: "Keywords by city",
      description:
        "Local keywords grouped by place, on local_grid's own engine (round-6 rebuild — this used to be an older, end-" +
        "anchored-only matcher that missed a place named anywhere but the end of a query, e.g. \"estero ceramic coating\"). " +
        "A place is a real US Census/curated match, never a guess — there is no more \"unverified\" bucket. Groups: a real " +
        "place (marked \"in service area\"/\"outside service area\"), \"near me\", or a 5-digit ZIP code; a query with no " +
        "geo signal at all is left out entirely. Competitor-business-name and branded queries are excluded from demand, same " +
        "as local_grid. Pass city to see the raw keyword list for one place instead of the grouped summary.",
      inputSchema: {
        project: z.string().optional(),
        city: z.string().optional().describe("Filter to one place (substring match on its name)."),
        start: DAY.optional(),
        end: DAY.optional().describe("Default: the last 28 days to yesterday."),
        // Added 2026-10-19 (frozen for LinkMap: an option and fields only).
        targetOnly: z.boolean().optional().describe("Only the client's target cities (its place list), \"near me\" and ZIP codes: leave out the possible new targets."),
      },
    },
    guarded(async (a) => {
      const ctx = await buildLocalContext(a);
      const { p, start, end, current, gazetteer, services, curatedPlaces, clientState, brandTerms } = ctx;
      const { enrichLocal } = await import("../../src/lib/local/enrichLocal.ts");
      const r1 = (n) => +n.toFixed(1);
      const enrichOpts = {
        curatedPlaces,
        gazetteer,
        clientState: clientState || undefined,
        services,
        competitorMatcher: makeBrandMatcher(p.competitorNames || []),
        brandMatcher: makeBrandMatcher(brandTerms),
      };

      /** This row's geo bucket key, or undefined if it has no geo signal at all (excluded, same as the old tool's `rows.filter(r => r.geo)`). */
      function geoOf(row) {
        const e = enrichLocal(row.query, enrichOpts);
        if (e.competitor || e.branded) return undefined;
        if (e.place) return { geo: e.place.region ? `${e.place.name}, ${e.place.region}` : e.place.name, place: e.outsideServiceArea ? "outside service area" : "in service area" };
        if (e.implicitLocal) return { geo: "near me", place: "near-me" };
        const zip = row.query.match(/\b(\d{5})\b/);
        if (zip) return { geo: zip[1], place: "zip" };
        return undefined;
      }

      if (a.city) {
        const cc = a.city.trim().toLowerCase();
        const keywords = [];
        for (const row of current) {
          const g = geoOf(row);
          if (g && g.geo.toLowerCase().includes(cc) && (!a.targetOnly || g.place !== "outside service area")) keywords.push({ query: row.query, clicks: row.clicks, impressions: row.impressions, position: r1(row.position), target: g.place !== "outside service area" });
        }
        return json({ project: p.name, range: { start, end }, city: a.city, keywords });
      }

      const byGeo = new Map();
      for (const row of current) {
        const g = geoOf(row);
        if (!g) continue;
        const e = byGeo.get(g.geo) ?? { geo: g.geo, place: g.place, keywords: 0, clicks: 0, impressions: 0, examples: [] };
        e.keywords++;
        e.clicks += row.clicks;
        e.impressions += row.impressions;
        if (e.examples.length < 3) e.examples.push(row.query);
        byGeo.set(g.geo, e);
      }
      // A group is a target unless it is a real place outside the client's list (a possible new target).
      const cities = [...byGeo.values()]
        .map((e) => ({ ...e, target: e.place !== "outside service area" }))
        .filter((e) => !a.targetOnly || e.target)
        .sort((a, b) => b.clicks - a.clicks);
      return json({
        project: p.name,
        range: { start, end },
        placeList: { curatedPlaces: curatedPlaces.length, gazetteerSize: gazetteer.size },
        targetCities: curatedPlaces.map((c) => (c.region ? `${c.name}, ${c.region}` : c.name)),
        ...(a.targetOnly ? { targetOnly: true } : {}),
        cities,
      });
    }),
  );
}
