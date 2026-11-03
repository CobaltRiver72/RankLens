// keyword_gap (docs/COMPETITOR-RESEARCH.md): the keywords the client's chosen competitors rank for in Google and the client does not, or ranks
// far below them. READ-ONLY over what is stored; a `pull` reads the competitors' keywords from Ahrefs or DataForSEO now (SPENDS: without
// `confirm: true` only the price). It never tracks and never writes the Game Plan: the app's Plan button, or create_game_plan_item once the
// owner picks keywords, adds one.
import { z } from "zod";
import { computeKeywordGap, ownPositions } from "../../src/lib/research/gap.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, CURSOR, PAGE_SIZE, guarded, json, paginate, projectRef, resolveProject } from "../toolkit.mjs";
import { CONFIRM, PULL, researchRead, runPull } from "./competitorResearch.mjs";
import { CONFIRM_TOKEN } from "../paidConfirm.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const enc = encodeURIComponent;

/** The client's own Search Console queries over everything stored (position and impressions). Null when there is none to read. */
async function gscQueries(projectId) {
  const c = await gscClientForProject(projectId).catch(() => null);
  const first = c?.stored?.firstDay;
  const last = c?.stored?.lastDay;
  if (!c || !first || !last) return { rows: [], range: null };
  const res = await gsc.queries(c, first, last, { limit: 50000 });
  return { rows: (res.rows ?? []).map((r) => ({ query: r.query, position: r.position, impressions: r.impressions })), range: `${first} → ${last}` };
}

export function registerKeywordGapTools(server) {
  server.registerTool(
    "keyword_gap",
    {
      title: "Keyword gap against the chosen competitors",
      description:
        "The keywords the client's CHOSEN competitors rank for in Google (top 20) and the client does not, or ranks 10+ places below the best of them. The competitors' keywords are the newest stored read per competitor (Ahrefs organic-keywords or DataForSEO Labs ranked_keywords / domain_intersection: US-wide, never local rank truth) and say when each was read. The client's own position is read for free: Search Console's average position over everything stored, else the latest SERP check, else what Labs said. Each keyword: volume, who ranks and where (with the page and the read's source and date), the client's position and where it came from, the service it fits, `local` ('city' naming one of the client's cities, or 'near me'), and kind (missing | far-below). Local keywords come first, then the ones most competitors share, then volume: pick keywords the way the owner does (docs/memory competitor-picking: a site that ranks for one keyword and not the others is noise). Filters: competitor, service, localOnly, minVolume, all (also the keywords the client already ranks level on). Paged. Read-only. To act: the app's Plan button or create_game_plan_item adds a keyword to the Game Plan; that never tracks it (tracking is the owner's switch). `pull: { source, method?, rows?, competitors? }` reads the competitors' keywords now: it SPENDS (DataForSEO about $0.012 + $0.00012 a row per competitor; Ahrefs about 21 units a row, at least 50 a competitor) and without `confirm: true` it only returns the price and what would be read, calling and writing nothing. Say the price to the owner; Ahrefs or DataForSEO is his pick. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.",
      inputSchema: {
        project: PROJECT,
        competitor: z.string().optional().describe("Only this competitor's keywords (a domain)."),
        service: z.string().optional().describe('Only this service, as the client names it ("Ceramic Coating"); "Other" for none.'),
        localOnly: z.boolean().optional().describe("Only keywords naming a client city or 'near me'."),
        minVolume: z.number().int().min(0).optional().describe("Only keywords searched at least this much a month."),
        all: z.boolean().optional().describe("Include keywords the client already ranks near the competitors on."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
        pull: PULL.optional(),
        confirm: CONFIRM,
        confirmToken: CONFIRM_TOKEN,
      },
    },
    guarded(async ({ project, competitor, service, localOnly, minVolume, all, cursor, pageSize = 100, pull, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      let pulled = null;
      if (pull) pulled = await runPull(p, "gap", pull, confirm, confirmToken);
      if (pulled?.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, spends: false, summary: pulled.summary, plan: pulled.plan, ...pulled.tokens });
      const [r, sc, { tables }] = await Promise.all([researchRead(`gap?client=${enc(p.id)}`), gscQueries(p.id).catch((e) => ({ rows: [], range: null, error: String(e?.message || e) })), readTables(["servicePage"])]);
      const services = (tables.servicePage || []).filter((s) => s.projectId === p.id).map((s) => ({ name: s.name, keywords: s.keywords, mainKeyword: s.mainKeyword, synonyms: s.synonyms, core: s.core }));
      const own = ownPositions({ gsc: sc.rows, checks: (r.ownChecks ?? []).map((c) => ({ keyword: c.keyword, position: c.position, device: c.device, location: c.location })) });
      const g = computeKeywordGap({ rows: r.rows, own, services, cities: r.cities ?? [], filters: { competitor, service, localOnly, minVolume, all } });
      const readsBy = new Map((r.reads ?? []).map((x) => [x.domain, x]));
      const rows = g.rows.map((x) => ({
        keyword: x.keyword,
        volumePerMonth: x.volume,
        cpc: x.cpc,
        service: x.service,
        local: x.local,
        ...(x.place ? { place: x.place } : {}),
        kind: x.kind,
        client: x.own ? { position: x.own.position, from: x.own.source === "gsc" ? "Search Console (average position)" : x.own.source === "check" ? "the latest SERP check" : "Labs' own view of the client" } : { position: null, note: "not ranking (no Search Console position, no check, Labs has none)" },
        placesBehindTheBest: x.behind,
        competitors: x.competitors.map((c) => ({ domain: c.domain, position: c.position, page: c.url, source: c.source, readAt: iso(c.at ?? readsBy.get(c.domain)?.at) })),
      }));
      const page = paginate(rows, cursor, pageSize);
      return json({
        project: projectRef(p),
        ...(pulled ? { pulled: { summary: pulled.summary, ...(pulled.result ? { reads: pulled.result.reads, spent: pulled.result.spent, ...(pulled.result.stopped ? { stopped: pulled.result.stopped } : {}) } : {}), ...(pulled.still ? { still: pulled.still } : {}) } } : {}),
        chosenCompetitors: r.chosen,
        reads: (r.reads ?? []).map((x) => ({ competitor: x.domain, source: x.source, readAt: iso(x.at), keywords: x.rows })),
        clientPositionsFrom: { searchConsole: sc.range ?? "none stored or connected", searchConsoleKeywords: sc.rows.length, latestChecks: (r.ownChecks ?? []).filter((c) => c.position != null).length, ...(sc.error ? { searchConsoleError: sc.error } : {}) },
        keywordsStored: g.total,
        gaps: page.total,
        returned: page.returned,
        nextCursor: page.nextCursor,
        keywords: page.rows,
        ...(r.rows.length ? {} : { note: (r.chosen ?? []).length ? "No competitor keywords are stored yet. Pass pull: { source } for the price (nothing is bought without confirm: true)." : "No competitors are chosen for this client yet: choose them first (choose_competitor, or recommend_competitors for who recurs across the service's keywords)." }),
        next: "Planning a keyword: the app's Plan button, or create_game_plan_item (it never tracks). Tracking is the owner's switch on the service.",
      });
    }),
  );
}
