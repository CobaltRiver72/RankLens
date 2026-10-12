// The SERP change log and the Competitors view, for Claude (handoff items C and D).
//   market_competitors   READ. Organic competitors and map pack competitors, separately, and the ones in both
//                        (the main competitors), with positions per keyword.
//   serp_changes         READ. The change log by day: who entered/left, moved, our own moves, SERP features, and the
//                        dominant page type changing (directories → blogs), with each note, reviewed state and action.
//   competitor_timeline  READ. "Who moved when": a row per competitor, a column per date, positions in the cells.
//   review_serp_change   WRITE (dryRun first). A note, "reviewed" and "action taken" on a change or a day.
import { z } from "zod";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { buildCompetitorView } from "../../src/lib/market/competitorsView.ts";
import { buildTimeline } from "../../src/lib/serp/timeline.ts";
import { readTables } from "../vaultWrite.mjs";
import { DAY, DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const slim = (r, n) => ({
  name: r.name,
  domain: r.domain,
  where: r.where,
  bestOrganic: r.bestOrganic,
  bestMaps: r.bestMaps,
  keywordCount: r.keywords.length,
  keywords: r.keywords.slice(0, n).map((k) => ({ keyword: k.keyword, organic: k.organic, maps: k.maps })),
  ...(r.directory ? { directory: true } : {}),
  ...(r.matchedBy === "name" ? { matchedBy: "name" } : {}),
  ...(r.rating != null ? { rating: r.rating, reviews: r.votes } : {}),
});

export function registerSerpChangeTools(server) {
  server.registerTool(
    "market_competitors",
    {
      title: "Organic competitors, map pack competitors, and the ones in both",
      description:
        "Read-only, from the latest stored check of each keyword: who is in Google's organic top 10, who is in the map pack's top 10 (needs the client's map pack checks switched on: set_maps_schedule), shown SEPARATELY, and the businesses in BOTH, which are the client's main competitors (track and beat them). Each with its positions per keyword. A map listing with no website is matched to an organic domain only when its name is a confident match; otherwise it stays map-only. The client's own organic and map positions are included.",
      inputSchema: { project: PROJECT, limit: z.number().int().min(1).max(50).optional().describe("Rows per list (default 15)."), keywordsPerRow: z.number().int().min(1).max(40).optional() },
    },
    guarded(async ({ project, limit = 15, keywordsPerRow = 8 }) => {
      const p = await resolveProject(project);
      const q = encodeURIComponent(p.id);
      const [org, maps] = await Promise.all([market(`latest?client=${q}&items=20`), market(`latest?client=${q}&items=20&kind=maps`)]);
      const view = buildCompetitorView({ organic: org.checks, maps: maps.checks, ownDomain: projectDomain(p), ownNames: [p.name] });
      return json({
        project: projectRef(p),
        mapPackTracked: view.hasMaps,
        ...(view.hasMaps ? {} : { note: "No map pack checks are stored for this client: switch them on with set_maps_schedule (about $0.0006 a check). Only organic competitors are listed." }),
        you: view.own,
        mainCompetitors: view.both.slice(0, limit).map((r) => slim(r, keywordsPerRow)),
        organicOnly: view.organicOnly.slice(0, limit).map((r) => slim(r, keywordsPerRow)),
        mapOnly: view.mapsOnly.slice(0, limit).map((r) => slim(r, keywordsPerRow)),
        counts: { both: view.both.length, organicOnly: view.organicOnly.length, mapOnly: view.mapsOnly.length },
      });
    }),
  );

  server.registerTool(
    "serp_changes",
    {
      title: "The SERP change log: what changed, and when",
      description:
        "Read-only. The dated changes the stored daily checks show, newest day first: who entered or left the organic top 10 and the map pack top 10, moves of 3+ places, the client's own moves, SERP features appearing or going (AI overview, local pack, People also ask, videos), and the most important one: the DOMINANT PAGE TYPE of the top 10 changing (directories → blog/news articles ...) or no longer matching the client's target page (page-type-change / page-type-mismatch: it means change the page layout or type). A day many keywords changed on is marked probableUpdate (looks like a Google update). Each change carries the user's note, reviewed state and what was done (review_serp_change). Changes are counted from the project's start date when one is set. Suspect checks never take part.",
      inputSchema: {
        project: PROJECT,
        from: DAY.optional(),
        to: DAY.optional(),
        keyword: z.string().optional(),
        onlyImportant: z.boolean().optional().describe("Only the important kinds (page type, the client's own moves)."),
        unreviewed: z.boolean().optional().describe("Only changes nobody has marked reviewed."),
      },
    },
    guarded(async ({ project, from, to, keyword, onlyImportant, unreviewed }) => {
      const p = await resolveProject(project);
      const start = from ?? (p.startedAt ? new Date(p.startedAt).toISOString().slice(0, 10) : null);
      // The period goes to the server: it answers the newest 5,000 changes at most, so filtering afterwards lost an older period.
      const range = `${start ? `&from=${Date.parse(`${start}T00:00:00Z`)}` : ""}${to ? `&to=${Date.parse(`${to}T23:59:59.999Z`)}` : ""}`;
      const body = await market(`changes?client=${encodeURIComponent(p.id)}${range}${keyword ? `&keyword=${encodeURIComponent(rosterKey(keyword))}` : ""}`);
      const days = [];
      for (const d of body.days) {
        if ((start && d.day < start) || (to && d.day > to)) continue;
        const events = d.events.filter((e) => (!onlyImportant || e.severity === "high") && (!unreviewed || !e.review?.reviewedAt));
        if (!events.length) continue;
        days.push({
          day: d.day,
          id: d.id,
          probableUpdate: d.probableUpdate,
          keywordsChanged: d.keywordsChanged,
          keywordsChecked: d.keywordsChecked,
          ...(d.review ? { review: { note: d.review.note, reviewed: !!d.review.reviewedAt, action: d.review.action, annotationId: d.review.annotationId } } : {}),
          changes: events.map((e) => ({ id: e.id, keyword: e.keyword, kind: e.kind, severity: e.severity, summary: e.summary, ...(e.who ? { who: e.who } : {}), ...(e.review ? { review: { note: e.review.note, reviewed: !!e.review.reviewedAt, action: e.review.action } } : {}) })),
        });
      }
      return json({
        project: projectRef(p),
        countingFrom: start ?? (body.firstCheckAt ? iso(body.firstCheckAt).slice(0, 10) : null),
        projectStartSet: !!p.startedAt,
        ...(body.events >= 5000 ? { truncated: true, truncatedNote: "Only the newest 5,000 changes in the period: narrow from/to or keyword for the rest." } : {}),
        days,
        ...(days.length ? {} : { note: "No changes in this period. The first daily check is the baseline; changes appear from the second." }),
      });
    }),
  );

  server.registerTool(
    "competitor_timeline",
    {
      title: "Who moved when",
      description:
        "Read-only: a row per competitor (the client's own row first), a column per date, the position in each cell, from the stored checks. kind 'organic' (Google's top 10) or 'maps' (the map pack's top 10), separately. With a keyword: that keyword; without: each competitor's best position across keywords. null = outside the top 10 that day.",
      inputSchema: { project: PROJECT, kind: z.enum(["organic", "maps"]).optional(), keyword: z.string().optional(), days: z.number().int().min(1).max(365).optional().describe("Default 30.") },
    },
    guarded(async ({ project, kind = "organic", keyword, days = 30 }) => {
      const p = await resolveProject(project);
      const { checks } = await market(`checks?client=${encodeURIComponent(p.id)}&kind=${kind}&days=${days}&items=20${keyword ? `&keyword=${encodeURIComponent(rosterKey(keyword))}` : ""}`);
      const tl = buildTimeline(checks, { kind, ownDomain: projectDomain(p), ownNames: [p.name], keyword: keyword ? rosterKey(keyword) : null, chosen: p.competitorDomains ?? [] });
      return json({
        project: projectRef(p),
        kind,
        keyword: keyword ?? "all keywords (best position)",
        dates: tl.dates,
        rows: tl.rows.map((r) => ({ name: r.own ? "You" : r.name, domain: r.domain, positions: r.cells, moves: r.moves, ...(r.chosen ? { chosen: true } : {}) })),
        ...(tl.dates.length ? {} : { note: kind === "maps" ? "No map pack checks stored: set_maps_schedule." : "No checks stored in this period." }),
      });
    }),
  );

  server.registerTool(
    "review_serp_change",
    {
      title: "Note, review and record what was done about a SERP change",
      description:
        "Write the user's review of one change (an id from serp_changes) or a whole day (the day's id, 'day|<project id>|<yyyy-mm-dd>'): a note, reviewed true/false, and the action taken (e.g. 'changed the page to a blog layout'). Only the fields given change. Use when the user tells you what they decided or did; never invent a note or an action. It writes to the server's market store (not the vault); dryRun shows what would be saved.",
      inputSchema: {
        project: PROJECT,
        id: z.string().min(3).max(300),
        note: z.string().max(4000).optional(),
        reviewed: z.boolean().optional(),
        action: z.string().max(2000).optional(),
        annotationId: z.string().max(200).optional().describe("Link the change to a timeline annotation (an id from list_annotations / add_annotation), e.g. the algorithm-update you logged for it."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, id, note, reviewed, action, annotationId, dryRun }) => {
      const p = await resolveProject(project);
      if (note === undefined && reviewed === undefined && action === undefined && annotationId === undefined) throw new Error("Give a note, reviewed, an action, or an annotationId.");
      if (annotationId !== undefined) {
        const { tables } = await readTables(["annotation"]);
        if (!(tables.annotation || []).some((a) => a.id === annotationId && a.projectId === p.id)) throw new Error(`No annotation ${annotationId} on ${p.name}.`);
      }
      if (dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, id, would: { ...(note !== undefined ? { note } : {}), ...(reviewed !== undefined ? { reviewed } : {}), ...(action !== undefined ? { action } : {}), ...(annotationId !== undefined ? { annotationId } : {}) } });
      const out = await market(`changes/note?client=${encodeURIComponent(p.id)}&id=${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, reviewed, action, annotationId, by: "claude" }) });
      const r = out.review;
      return json({ project: projectRef(p), wrote: true, id, review: { note: r.note, reviewed: !!r.reviewedAt, action: r.action, annotationId: r.annotationId } });
    }),
  );
}
