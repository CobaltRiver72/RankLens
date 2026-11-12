// The Market overview (docs/MARKET-PLAN.md), read-only: how much of each market the client owns, in the five places a customer finds a shop.
//   market_overview   READ. A client's markets (one intent in one area, e.g. "ppf in Naples") × Google results, map pack, map grid, AI answers
//                     and Google's AI Overview; coverage (what is measured, what switching on costs); who owns what; why the client is losing;
//                     the ranked next moves; the timelines. The same shape as the app's Market page and LinkMap's /api/v1 read.
//   competitor_map    READ. Competitors by service: each competitor's footprint over service × place (Google results, map pack, grid, AI questions,
//                     AI keyword, AI Overview), where it beats the client, its chips and the threat that sorts the list, why it wins.
//   recommend_competitors  READ. Per service (or all): the businesses that KEEP showing up across the service's keywords in Google, the 3-pack, Maps,
//                     the map grid and AI answers, scored and cut at a natural break (3 to 12), each with its reasons. The owner chooses; nothing is chosen here.
//   market_share      READ. Share of market from the stored monthly snapshots: per market the five places, an overall share, the change since last month, who leads.
//   market_fleet      READ. One row per client: markets won / lost per service, and what changed this week. The morning check.
// Nothing here spends and nothing writes: a "not measured" cell says what switching it on would cost, and the tool that does it.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { market } from "./competitors.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

const RECOMMEND_PLACES = ["google", "pack", "maps", "grid", "ai"];
const SECTIONS = ["coverage", "markets", "competitors", "causes", "moves", "timeline"];

const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "yyyy-mm");

export function registerMarketTools(server) {
  server.registerTool("review_check_locations", {
    title: "Set aside checks made from the wrong location",
    description: "Free. dryRun first: audit ALL stored checks against each keyword's own location, including request proof. With dryRun:false, mark mismatches suspect and stop any running job containing a wrong-location entry. Every check and job stays in history. No checks, scans or AI calls are bought. Omit project to audit all clients.",
    inputSchema: { project: PROJECT.optional(), dryRun: z.boolean().default(true) },
  }, guarded(async ({project, dryRun}) => {
    const p = project ? await resolveProject(project) : null;
    const res = await authedFetch(`/api/market/check-locations${p ? `?client=${encodeURIComponent(p.id)}` : ""}`, {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({dryRun})});
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.message || `HTTP ${res.status}`);
    return json(out);
  }));

  server.registerTool(
    "market_share",
    {
      title: "Share of market: what the client holds, month by month",
      description:
        "Read-only, nothing is called or spent. The Market overview frozen once a month (server-side, kept for good, backed up): per market (a service in an area) the client's reading in each place (Google results, map pack, map grid, AI answers, Google's AI Overview: `value` 0..1, `label`, `leader` = who leads there, `youLead`), the market's `share` (0..100: the mean of the measured places; null when fewer than 2 are measured), an `overall` share (markets weighted by searches a month), and what was `notMeasured` (never a zero; with what switching a place on costs). `view` is the same with each change against the month before: `move` is up, down, same or first (no history). It is what the monthly client report's \"Your share of the market\" section sends (client_report: `report.marketShare`). `kind`: final = the month's end, frozen; sofar = the month still running; unavailable = nothing stored to rebuild it from (`note` says why); `backfilled` = rebuilt later from stored data. Default month: the one running. A past month that was never stored says so (`stored: false`): its snapshot is rebuilt from stored data only, by the owner's Run on the Market page.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The month (yyyy-mm); default the month running (read now, \"so far\")."),
        view: z.boolean().optional().describe("Return `view` (each change against the month before) instead of the raw snapshot (default true; false returns the snapshot)."),
      },
    },
    guarded(async ({ project, month, view = true }) => {
      const p = await resolveProject(project);
      const res = await authedFetch(`/api/reports/market-share?client=${encodeURIComponent(p.id)}${month ? `&month=${encodeURIComponent(month)}` : ""}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(`Market share: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
      const out = { project: projectRef(p), month: body.month, stored: body.stored, kind: body.kind, takenAt: body.takenAt ? new Date(body.takenAt).toISOString() : null, months: body.months.map((m) => ({ month: m.month, kind: m.kind })) };
      if (!body.stored) return json({ ...out, note: `No share of market is stored for ${body.month}. The owner can build it from stored data with Run on the Market page; nothing is bought.` });
      return json({ ...out, ...(view ? { view: body.view } : { snapshot: body.snapshot }), ...(body.snapshot?.note ? { note: body.snapshot.note } : {}) });
    }),
  );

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
    "recommend_competitors",
    {
      title: "Recommended competitors per service, with the reasons",
      description:
        "Read-only, nothing is called, spent or chosen. For each of the client's services (and \"All services\"): the businesses that KEEP showing up across the service's tracked keywords, wherever a customer looks: Google's top 10, the 3-pack, Google Maps' top 10, the map grid (top 3 at 20% or more of a scan's points; imported BrightLocal scans count, labelled) and the AI answers. Not a fixed top 5 of one keyword: the count is whatever the scores break at (at least 3, at most 12), and the next few are `alsoSeen`. Each keyword counts by its weight (main ★ x3, money x2, high priority x1.5, times a damped log of its searches when known), each place by its own (Google 1.0, 3-pack 1.0, Maps 0.8, grid 0.8, AI 0.6); a place not measured for the service is left out, never counted as zero. The score also gets a smaller bonus where the business ranks ABOVE the client and a little for holding its place across the last checks. Directories and social sites are left out; national brands with a local page are marked (`national`), not dropped; the client itself is never listed. Every row has `reasons` in plain words (\"In Google's top 10 for 7 of 9 Window Tinting keywords (★ 3 of 3), in the 3-pack on 5, ahead of you on 4, named by AI in 3 of 16 answers\"), its place counts, its `domain` and Google listing `cid` (what set_keyword_competitors and set_keyword_map_competitors take), and whether it is already `chosen` (`seldom`: chosen but no longer recurring, `gone`: in no stored check). `chosenNotRecurring` lists the chosen ones that are not recommended now. The OWNER picks: show these to the user and agree the choice before set_keyword_competitors. `place` keeps only the businesses seen in that place, the most-seen first. suggest_competitors (one keyword's top 10) is unchanged.",
      inputSchema: {
        project: PROJECT,
        service: z.string().max(100).optional().describe("One service (\"Window Tinting\", \"PPF\"; as list_services names it). Omit for every service and \"All services\"."),
        place: z.enum(RECOMMEND_PLACES).optional().describe("Only the businesses seen in this place: google, pack (the 3-pack), maps, grid or ai."),
      },
    },
    guarded(async ({ project, service, place }) => {
      const p = await resolveProject(project);
      const r = await market(`recommend?client=${encodeURIComponent(p.id)}${service ? `&service=${encodeURIComponent(service)}` : ""}`).catch((e) => {
        if (/No service/.test(String(e?.message))) return { missing: String(e.message) };
        throw e;
      });
      if (r.missing) return json({ project: projectRef(p), note: r.missing.replace(/^Market store: HTTP \d+ — /, "") });
      const only = (rows) => {
        if (!place) return rows;
        const share = (x) => (x.places[place]?.of ? x.places[place].seen / x.places[place].of : 0);
        return rows.filter((x) => (x.places[place]?.seen ?? 0) > 0).sort((a, b) => share(b) - share(a) || b.score - a.score);
      };
      const out = r.services.map((s) => ({
        service: s.label,
        keywords: s.keywords,
        mainKeywords: s.main,
        measured: s.measured,
        recommended: only(s.recommended),
        alsoSeen: only(s.alsoSeen),
        chosenNotRecurring: s.chosenNotRecurring,
        cutScore: s.cutScore,
        notes: s.notes,
      }));
      return json({ project: projectRef(p), asOf: r.asOf, ...(place ? { place } : {}), services: out, note: "Recommendations, not choices: the owner decides. Choose with set_keyword_competitors (a business's domain) or set_keyword_map_competitors (its cid)." });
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
