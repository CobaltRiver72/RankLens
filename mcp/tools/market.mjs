// The Market overview (docs/MARKET-PLAN.md), read-only: how much of each market the client owns, in the five places a customer finds a shop.
//   market_overview   READ. A client's markets (one intent in one area, e.g. "ppf in Naples") × Google results, map pack, map grid, AI answers
//                     and Google's AI Overview; coverage (what is measured, what switching on costs); who owns what; why the client is losing;
//                     the ranked next moves; the timelines. The same shape as the app's Market page and LinkMap's /api/v1 read.
//   competitor_map    READ. Competitors by service: each competitor's footprint over service × place (Google results, map pack, grid, AI questions,
//                     AI keyword, AI Overview), where it beats the client, its chips and the threat that sorts the list, why it wins.
//   market_fleet      READ. One row per client: markets won / lost per service, and what changed this week. The morning check.
// Nothing here spends and nothing writes: a "not measured" cell says what switching it on would cost, and the tool that does it.
import { z } from "zod";
import { market } from "./competitors.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

const SECTIONS = ["coverage", "markets", "competitors", "causes", "moves", "timeline"];

export function registerMarketTools(server) {
  server.registerTool(
    "market_overview",
    {
      title: "Market overview: how much of each market the client owns",
      description:
        "Read-only, nothing is called or spent. A market is one intent in one area (\"ppf in Naples\"); each is read in five places: Google results (position-weighted share of #1's clicks), the map pack (top 3), the map grid (share of points in the top 3), AI answers (named in N of M answers) and Google's AI Overview. Every cell says where its check was made from, how many samples it is made of, and is `off` (\"not measured\") rather than 0 when nothing was read. Also: `coverage` (which places are measured, the cadence, the last reading, what switching one on costs a month and the tool that does it), `competitors` (one row per competitor across the places, `chosen` flagged, chosen ones that rank nowhere), `causes` (why the client is losing: LinkMap's findings, cannibalisation, the AI sources the client isn't on, the backlink gap, the profile gap), `moves` (ranked by gain per cost; `gain.basis` is \"estimate\" until what_works has 5 measured changes of that kind; never a disavow) and `timeline` (per market, the five places over time with every change marked). `sections` trims the answer (default: all but the timeline, which is long). Patterns, not proof.",
      inputSchema: {
        project: PROJECT,
        sections: z.array(z.enum(SECTIONS)).optional().describe("Which parts to return (default: coverage, markets, competitors, causes, moves)."),
        market: z.string().max(200).optional().describe("One market's id (\"ppf|naples\"): only its row, its timeline, and the causes and moves that touch it."),
      },
    },
    guarded(async ({ project, sections, market: only }) => {
      const p = await resolveProject(project);
      const o = await market(`overview?client=${encodeURIComponent(p.id)}`);
      const want = new Set(sections ?? SECTIONS.filter((s) => s !== "timeline"));
      const touches = (x) => !only || (x.markets ?? []).includes(only);
      const out = { project: projectRef(p), asOf: o.asOf, checkedFrom: o.checkedFrom, notes: o.notes };
      if (want.has("coverage")) out.coverage = o.coverage;
      if (want.has("markets")) out.markets = o.markets.filter((m) => !only || m.id === only);
      if (want.has("competitors")) {
        out.competitors = o.competitors;
        out.chosenCheck = o.chosenCheck.filter((c) => !only || c.market === only);
      }
      if (want.has("causes")) out.causes = o.causes.filter(touches);
      if (want.has("moves")) out.moves = o.moves.filter(touches);
      if (want.has("timeline")) out.timeline = only ? { [only]: o.timeline.markets[only] ?? null } : o.timeline.markets;
      if (only && !o.markets.some((m) => m.id === only)) out.note = `No market "${only}": the ids are ${o.markets.map((m) => m.id).join(", ")}.`;
      return json(out);
    }),
  );

  server.registerTool(
    "competitor_map",
    {
      title: "Competitor map: who competes for what, by service",
      description:
        "Read-only, nothing is called or spent. Competitors grouped by SERVICE (Ceramic coating, PPF, Window tinting...): a competitor in all three shows in all three. Each competitor is one entity (its domain, its map listing and its name in AI answers merged) with a footprint over service × place: Google results, map pack, map grid, AI answers to the questions, AI answers to the keyword typed as-is, and Google's AI Overview. A cell says whether it BEATS the client there (an organic or map position above the client's, a bigger share of grid points, a higher rate of AI answers), or says nothing (null) when the client is not measured in that place. `threat` is the number of service × place cells where it beats the client; the list is sorted by it, the biggest first. `tags` are the chips (\"PPF · AI 6/16\", \"Window tinting · Map 35%\", \"Ceramic coating · Google #1\"). `why` says, per service, why it wins: sites linking to it, the pages of its own that rank, its Business Profile (categories, reviews), the sites AI cites it from. `services` lists each service's markets, the client's own best cell per place, and the competitors in it in threat order. `service` narrows to one service, `competitor` to one (name or domain). Patterns, not proof.",
      inputSchema: {
        project: PROJECT,
        service: z.string().max(100).optional().describe("One service (\"PPF\", \"Ceramic coating\"): only its group and the competitors that show in it."),
        competitor: z.string().max(200).optional().describe("One competitor's name or domain."),
        limit: z.number().int().min(1).max(100).optional().describe("The most competitors to return (default 25, the biggest threat first)."),
      },
    },
    guarded(async ({ project, service, competitor, limit }) => {
      const p = await resolveProject(project);
      const r = await market(`competitor-map?client=${encodeURIComponent(p.id)}`);
      const map = r.competitorMap ?? { services: [], competitors: [] };
      const want = service ? service.trim().toLowerCase() : null;
      const who = competitor ? competitor.trim().toLowerCase() : null;
      let competitors = map.competitors;
      if (want) {
        competitors = competitors
          .filter((c) => c.services.some((s) => s.service.toLowerCase() === want))
          .map((c) => ({ ...c, services: c.services.filter((s) => s.service.toLowerCase() === want), tags: c.tags.filter((t) => t.service.toLowerCase() === want) }));
      }
      if (who) competitors = competitors.filter((c) => c.name.toLowerCase().includes(who) || c.domains.some((d) => d.includes(who)));
      const total = competitors.length;
      const out = {
        project: projectRef(p),
        asOf: r.asOf,
        services: map.services.filter((s) => !want || s.service.toLowerCase() === want),
        competitors: competitors.slice(0, limit ?? 25),
        total,
      };
      if (want && !map.services.some((s) => s.service.toLowerCase() === want)) out.note = `No service "${service}": the services are ${map.services.map((s) => s.service).join(", ") || "none yet"}.`;
      return json(out);
    }),
  );

  server.registerTool(
    "market_fleet",
    {
      title: "Market fleet: markets won and lost, per client",
      description:
        "Read-only. One row per client that has tracked keywords: how many markets it has, how many are won / close / lost / not measured, per service, and how many markets became won or stopped being won in the last 7 days. `coverage` counts the five places that are measured, partly measured or off. The morning check across all clients; open one with market_overview.",
      inputSchema: {},
    },
    guarded(async () => {
      const f = await market("fleet");
      return json({ asOf: f.asOf, clients: f.clients });
    }),
  );
}
