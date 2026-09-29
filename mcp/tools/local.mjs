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
        "Competitor-business-name and branded queries are excluded from demand entirely. To act on a flagged cell, use " +
        'create_issue with dedupeKey "local:<place>|<service>|<flag>" (see each cell\'s issueDedupeKey), or create_work_item.',
      inputSchema: {
        project: PROJECT,
        start: DAY.optional(),
        end: DAY.optional().describe("Default: the last 28 days to yesterday."),
        minImpressions: z.number().int().min(0).optional().describe("Demand threshold for the demand-no-page/close-to-page1 flags. Default 15."),
        service: z.string().optional().describe("Filter to one service (by name)."),
        place: z.string().optional().describe("Filter to one place (or \"Implicit local\")."),
        limit: z.number().int().min(1).max(500).optional().describe("Cells to return (default 100), sorted by score desc."),
      },
    },
    guarded(async (a) => {
      return json({ DIAGNOSTIC_MARKER: "HELLO_" + Date.now(), argsReceived: a });
      // eslint-disable-next-line no-unreachable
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

      const servicePages = (extra.tables.servicePage || []).filter((s) => s.projectId === p.id);
      const services = servicePages
        .filter((s) => s.name)
        .map((s) => ({ name: s.name, synonyms: s.synonyms?.length ? s.synonyms : [s.name] }));
      const serviceSynonymWords = new Set(services.flatMap((s) => s.synonyms.flatMap((syn) => syn.toLowerCase().split(/\s+/).filter(Boolean))));
      const { LOCAL_MODIFIER_WORDS } = await import("../../src/lib/local/modifiers.ts");

      const sitePages = (extra.tables.sitePage || []).filter((s) => s.projectId === p.id).map((s) => ({ url: s.url, kind: s.kind }));

      // No address on file (the common case — round-5 report): infer the
      // client's own state from its city-page URLs, else from where its own
      // local demand actually clusters. Never overrides a real address.
      const debug = { addressRegion: p.business?.addressRegion ?? null, sitePagesCount: sitePages.length, sitePageKinds: [...new Set(sitePages.map((s) => s.kind))], currentRowCount: current.length, gazetteerSize: gazetteer.size, servicesCount: services.length };
      if (!clientState) {
        const { inferClientState } = await import("../../src/lib/local/inferState.ts");
        clientState = inferClientState(sitePages, current, gazetteer, serviceSynonymWords, LOCAL_MODIFIER_WORDS) || "";
        debug.inferredClientState = clientState || null;
      }

      // Curated places: the new, richer list when the operator has filled it
      // in (LocalPlacesDialog), the older plain `cities` list, AND every
      // place named by one of the client's own city pages (round-5 rule 6 —
      // a page for a city is real evidence the business serves it, whether
      // or not anyone has ever added that city to a curated list by hand).
      const { deriveServiceAreaPlaces } = await import("../../src/lib/local/ourPages.ts");
      const manualPlaces = (p.localPlaces?.length ? p.localPlaces : (p.cities || []).map((name) => ({ name, region: clientState })))
        .filter((c) => c.name)
        .map((c) => ({ name: c.name, region: (c.region || "").toUpperCase() || undefined }));
      const autoPlaces = deriveServiceAreaPlaces(sitePages, gazetteer, clientState || undefined);
      const seenPlaces = new Set(manualPlaces.map((c) => `${c.name.toLowerCase()}|${(c.region || "").toLowerCase()}`));
      const curatedPlaces = [...manualPlaces, ...autoPlaces.filter((c) => !seenPlaces.has(`${c.name.toLowerCase()}|${c.region.toLowerCase()}`))];

      const { deriveOurPages } = await import("../../src/lib/local/ourPages.ts");
      const ourPages = deriveOurPages(
        sitePages,
        services,
        curatedPlaces.map((c) => ({ name: c.name, region: c.region || "" })),
      );

      const brandTerms = p.brandTerms !== undefined ? p.brandTerms : deriveBrandTerms(p.name, p.client);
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
      const limit = a.limit ?? 100;
      const r1 = (n) => +n.toFixed(1);
      const { localCellIssueKey } = await import("../../src/lib/local/grid.ts");

      const byFlagKind = {};
      for (const c of report.cells) for (const f of c.flags) byFlagKind[f.kind] = (byFlagKind[f.kind] || 0) + 1;

      return json({
        debugInfo: debug,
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
        unmatchedServiceOther: report.unmatchedServiceOther,
        totals: { cellsFlagged: report.cells.filter((c) => c.flags.length > 0).length, byFlagKind },
      });
    }),
  );
}
