// "Did it work?" for finished work (roadmap §3.5; src/lib/work/results.ts).
//   work_results   for a client's done work items: the page's, keyword's or site's clicks, impressions and
//                  position 28/56/90 days before vs after the done date, judged against what the whole site did
//                  in the same days, with the Google updates, annotations and other work in the window,
//                  and a table of which KINDS of work tend to move things.
// Read-only. Search Console must be connected by the user (Imports); without it nothing is read.
import { z } from "zod";
import { addDays, isoDay } from "../../src/lib/placement/results.ts";
import { allGoogleUpdates } from "../../src/lib/placement/googleUpdates.ts";
import { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { measurable, overlapsAround, seriesRange, workResult, VERDICT_TEXT } from "../../src/lib/work/results.ts";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { pageSeries } from "./placementReport.mjs";

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd");

/**
 * The results for these finished items: one site series for the whole span, each page or keyword read once.
 * @returns {{ raw: object[], results: object[] }}  raw = workResult()s (the report reads its verdicts), results = what the tool shows
 */
export async function computeWorkResults({ client, picked, tables, all, today }) {
  const updates = allGoogleUpdates(tables.googleUpdate || []);
  // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
  const range = usableRange(client, today);
  if (!range.ok) {
    const raw = picked.map((w) => ({ itemId: w.id, kind: w.kind, title: w.title, subject: null, doneOn: w.doneOn, verdict: "incomplete-data", basis: null, windows: [], siteWindows: [], versusSite: [], overlaps: null, label: "no-result", note: range.reason }));
    return { raw, results: picked.map((w) => ({ id: w.id, title: w.title, kind: w.kind, subject: { kind: w.subjectKind, value: w.subjectValue ?? null }, doneOn: w.doneOn, verdict: "incomplete-data", verdictText: VERDICT_TEXT["incomplete-data"], note: range.reason, label: "no-result", windows: [], overlaps: null })) };
  }
  let siteSeries = [];
  if (picked.length) {
    const lo = picked.map((w) => seriesRange(w.doneOn).start).sort()[0];
    const hi = picked.map((w) => seriesRange(w.doneOn).end).sort().pop();
    siteSeries = (await gsc.series(client, lo, hi < today ? hi : today, {})).rows || [];
  }
  const results = [];
  const raw = [];
  for (const w of picked) {
    const { start, end } = seriesRange(w.doneOn);
    const stop = end < today ? end : today;
    let rows = [];
    let source = "site";
    if (w.subjectKind === "page") {
      const s = await pageSeries(client, w.subjectValue, start, stop);
      rows = s.rows;
      source = s.page ? "page" : "page (no stored rows)";
    } else if (w.subjectKind === "keyword") {
      rows = (await gsc.series(client, start, stop, { query: w.subjectValue })).rows || [];
      source = "keyword";
    } else {
      rows = siteSeries.filter((d) => d.date >= start && d.date <= stop);
    }
    const overlaps = overlapsAround({ item: w, start, end: stop, googleUpdates: updates, annotations: tables.annotation || [], workItems: all, pageKey, today });
    const r = workResult(w, { series: rows, siteSeries: siteSeries.filter((d) => d.date >= start && d.date <= stop), today, overlaps, range });
    raw.push(r);
    results.push({
      id: w.id,
      title: w.title,
      kind: w.kind,
      subject: { kind: w.subjectKind, value: w.subjectValue ?? null, read: source },
      doneOn: w.doneOn,
      verdict: r.verdict,
      verdictText: VERDICT_TEXT[r.verdict],
      basisDays: r.basis,
      note: r.note,
      label: r.label,
      windows: r.windows.map((x, i) => ({ days: x.days, ready: x.ready, before: x.before, after: x.after, change: x.change, restOfSiteChange: r.siteWindows[i]?.change ?? null, versusSite: r.versusSite[i] })),
      overlaps: r.overlaps,
    });
  }
  return { raw, results };
}

/** A client's finished work items (done, with a done day), newest first, narrowed by day, kind or one id. */
export function doneWorkItems(all, { since, until, kind, workItemId } = {}) {
  return all
    .filter((w) => w.status === "done" && w.doneOn && (!since || w.doneOn >= since) && (!until || w.doneOn <= until) && (!kind || w.kind === kind) && (!workItemId || w.id === workItemId))
    .sort((a, b) => b.doneOn.localeCompare(a.doneOn));
}

/**
 * The work_results answer for one client: the MCP tool and the LinkMap read (GET /api/v1/clients/:id/work-results, contract §13.1) both
 * return this, so the two cannot differ. `workItemId` narrows it to one finished item.
 * @param {{ id: string, name: string }} p  the project row
 */
export async function workResultsOf(p, { since, until, kind, limit = 40, workItemId } = {}) {
  const client = await gscClientForProject(p.id);
  const { tables } = await readTables(["workItem", "annotation", "googleUpdate"]);
  const all = (tables.workItem || []).filter((w) => w.projectId === p.id);
  const done = doneWorkItems(all, { since, until, kind, workItemId });
  const readable = done.filter((w) => measurable(w).ok);
  const picked = readable.slice(0, limit);
  if (!client) {
    return {
      project: projectRef(p),
      searchConsole: { connected: false, note: "This client isn't connected to Search Console (the user connects it on Imports), so there is no history to compare." },
      doneItems: done.length,
      results: [],
    };
  }
  const today = isoDay(Date.now());
  const { results } = await computeWorkResults({ client, picked, tables, all, today });
  return {
    project: projectRef(p),
    searchConsole: { connected: true },
    doneItems: done.length,
    notMeasurable: done.length - readable.length,
    read: results.length,
    skippedByLimit: Math.max(0, readable.length - picked.length),
    results,
    note: "Correlation, not proof: read each result with the overlaps listed beside it. Verdicts are judged against the whole site's move in the same days. Which kinds of work tend to move things: what_works (the app's What Worked).",
  };
}

export function registerWorkResultsTools(server) {
  server.registerTool(
    "work_results",
    {
      title: "Did it work? (finished work, before and after)",
      description:
        "For a client's finished work items: the page's (or keyword's, or the whole site's) clicks, impressions and average position 28, 56 and 90 days before vs after the day the work was done, from the stored Search Console history, judged against what the WHOLE SITE did in the same days (a page that rose with the site did not 'work'). Beside each result: the Google updates, annotations and other finished work on the same subject in that window, and the label 'indicative, not proof' whenever anything overlaps. A window that isn't settled yet (3-day lag) is 'too soon', never a result; fewer than 30 clicks is 'too few to tell'. Which KINDS of work tend to move things is what_works (the app's What Worked table), not this tool. Read-only; the client must be connected to Search Console (the user does that on Imports).",
      inputSchema: {
        project: PROJECT,
        since: DAY.optional().describe("Only work done on or after this day."),
        until: DAY.optional().describe("Only work done on or before this day."),
        kind: z.string().optional().describe("Only this work kind (a key from list_work_kinds)."),
        limit: z.number().int().min(1).max(100).optional().describe("Most items to read (default 40, newest first): each one reads the store."),
      },
    },
    guarded(async ({ project, since, until, kind, limit = 40 }) => json(await workResultsOf(await resolveProject(project), { since, until, kind, limit }))),
  );
}
