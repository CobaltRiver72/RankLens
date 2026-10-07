// The monthly client report (roadmap §3.6; src/lib/report/monthly.ts).
//   client_report    one client's report for a month: the data, and a self-contained printable HTML page.
//   client_reports   every client's (or the chosen ones') at once, from the same numbers; optionally written to a
//                    local folder as one HTML file each.
// Read-only on RankLens. Nothing is invented: a client with no Search Console says so, a month that isn't settled
// says so, and an "early read" on finished work is labelled indicative. `preparedBy` is whatever the user says (the
// agency's name is never added on its own).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { isoDay } from "../../src/lib/placement/results.ts";
import { measurable } from "../../src/lib/work/results.ts";
import { gatherReport } from "../../src/lib/report/gather.ts";
import { pickForResults } from "../../src/lib/report/workGroups.ts";
import { readLocalInput } from "../../src/lib/report/local.ts";
import { fileLink } from "../filesSource.mjs";
import { market } from "./competitors.mjs";
import { buildReport, isReportableWork, nextMonthOf, prevMonth, renderReportHtml } from "../../src/lib/report/monthly.ts";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { gsc, gscClientForProject, makeEnricher, excluderFor, excludedQueriesFor } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { computeWorkResults } from "./workResults.mjs";

const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm").refine((s) => Number(s.slice(5, 7)) >= 1 && Number(s.slice(5, 7)) <= 12, "a real calendar month is required");
const TABLES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication", "issue", "annotation", "googleUpdate"];
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "client";
const lastMonth = () => prevMonth(isoDay(Date.now()).slice(0, 7));
// Two clients at a time: each report is a handful of Search Console reads on the shared server.
const BATCH_CONCURRENCY = 2;
/** Most finished items given an early "did it work?" read per report (each is a series read). */
const RESULTS_CAP = 10;

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }));
  return results;
}

const MAX_INLINE_PICTURE = 2 * 1024 * 1024;

/**
 * The map grid, Business Profile, AI answers and Google pictures the server holds for one client (whichever exist). The pictures are
 * put INTO the page (a saved report stays whole): a link from the file store is fetched here, a picture that can't be is left out.
 */
async function localFor(p) {
  const id = encodeURIComponent(p.id);
  const local = await readLocalInput({
    grid: () => market(`grid/scans?client=${id}`),
    gbp: () => market(`gbp/compare?client=${id}`),
    shots: () => market(`shots?client=${id}`),
  });
  local.shots = (
    await Promise.all(
      (local.shots ?? []).slice(0, 6).map(async (s) => {
        try {
          const res = await fetch((await fileLink(s.sha256)).url);
          const type = res.headers.get("content-type") || "image/png";
          const bytes = Buffer.from(await res.arrayBuffer());
          if (!res.ok || !/^image\//.test(type) || bytes.length > MAX_INLINE_PICTURE) return null;
          return { ...s, dataUri: `data:${type};base64,${bytes.toString("base64")}` };
        } catch {
          return null;
        }
      }),
    )
  ).filter(Boolean);
  return local;
}

/** One client's report from the tables already read. */
async function reportFor(p, { month, today, preparedBy, tables, withResults }) {
  const gscClient = await gscClientForProject(p.id);
  let readers = null;
  let gscNote;
  // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
  const range = usableRange(gscClient, today);
  if (gscClient) {
    const ex = excluderFor(gscClient);
    const enrich = await makeEnricher(gscClient);
    readers = {
      summary: async (s, e) => (await gsc.summary(gscClient, s, e)).summary ?? {},
      pages: async (s, e) => ((await gsc.pages(gscClient, s, e, { limit: 500 })).rows || []).filter((r) => !(ex && ex(r.page))),
      queries: async (s, e) => {
        // A keyword whose every ranking page is excluded is hidden, as in the app (lib/gsc/clientSearchData.ts).
        const hidden = await excludedQueriesFor(gscClient, s, e);
        return ((await gsc.queries(gscClient, s, e, { limit: 1000 })).rows || []).filter((r) => !hidden.has(r.query)).map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position, branded: !!enrich(r).branded }));
      },
    };
  } else {
    gscNote = "This client isn't connected to Search Console (the user connects it on Imports), so the report has no traffic numbers.";
  }
  // "Did it work?" for the month's finished items: a few, read once each.
  let workNotes;
  if (gscClient && withResults && range.ok) {
    const all = (tables.workItem || []).filter((w) => w.projectId === p.id);
    const monthEnd = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
    const picked = pickForResults(all, monthEnd, month, RESULTS_CAP, (w) => measurable(w).ok && isReportableWork(w));
    if (picked.length) {
      const { raw } = await computeWorkResults({ client: gscClient, picked, tables, all, today });
      workNotes = Object.fromEntries(raw.map((r) => [r.itemId, { verdict: r.verdict, note: r.note }]));
    }
  }
  const local = await localFor(p);
  // The tracked keywords at the start of the month against the end, and notable changes in Google's results (the market store; nothing when it isn't there).
  let rankings = null;
  let marketChanges = [];
  try {
    const d = await market(`report-data?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}`);
    rankings = d?.rankings ?? null;
    marketChanges = d?.market ?? [];
  } catch {
    /* no market store: no rankings section */
  }
  // What the AIs said in the month, from the server's AI tracker (nothing when it has no answers for the month: then no section).
  let ai = null;
  try {
    const res = await authedFetch(`/api/ai/report?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) ai = body.part ?? null;
  } catch {
    /* the tracker isn't there: no AI section */
  }
  const input = await gatherReport({ client: { id: p.id, name: p.name, domain: p.domain || undefined }, month, today, preparedBy, readers, gscNote, tables, workNotes, range, ai, local });
  return buildReport(input);
}

export function registerClientReportTools(server) {
  server.registerTool(
    "client_report",
    {
      title: "Monthly client report",
      description:
        "One client's monthly report, built from the same numbers RankLens holds: Search Console for the month against the month before and the same month last year (clicks, impressions, click-through rate, average position), the pages that gained, the keywords that reached page 1, what to watch; the work finished in the month with the operator's own notes and, for the first ten, an early 'did it work?' read labelled indicative; the links (planned, live, verified, lost, spend, cost per verified link) and press release (placements and independent sources) for the month; open issues; where the shop shows on the map (the newest map grid scans against the ones before), its Google Business Profile against the businesses it is compared with, whether AI assistants name it (a sample, said to be one) and pictures of Google's results already taken (each section only if the server holds that data); and next month's plan. Returns the report as data and as one self-contained printable HTML page (`html`). A month that isn't settled yet, a missing previous month and a client without Search Console are said plainly in `notes`; nothing is invented. `preparedBy` is printed only if you pass it (the user's agency name: never added on its own). Read-only.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The report month (default: last month)."),
        preparedBy: z.string().max(120).optional().describe("Printed as 'prepared by …' (e.g. the agency's name). Omitted unless given."),
        withResults: z.boolean().optional().describe("Add an early 'did it work?' read to the month's finished work (default true; reads Search Console)."),
        includeHtml: z.boolean().optional().describe("Include the printable HTML page (default true)."),
      },
    },
    guarded(async ({ project, month, preparedBy, withResults = true, includeHtml = true }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(TABLES);
      const m = month ?? lastMonth();
      const report = await reportFor(p, { month: m, today: isoDay(Date.now()), preparedBy, tables, withResults });
      return json({ project: projectRef(p), report, ...(includeHtml ? { html: renderReportHtml(report) } : {}), next: "Nothing was written. To keep it: save `html` to a file and open it in a browser (print to PDF), or ask for client_reports with outDir." });
    }),
  );

  server.registerTool(
    "client_reports",
    {
      title: "Monthly client reports, all at once",
      description:
        "Builds the monthly report for every client (or the ones named) from the same numbers, in one go: returns one line per client (headline, whether it has Search Console, finished work, links, what's missing), and with `outDir` writes each client's report as a self-contained HTML file (`<client>-<yyyy-mm>.html`; if display names collide, the client id is added) to that LOCAL folder (absolute path; created if needed; existing files with the same name are replaced). Clients without Search Console still get a report (work, links, press, issues, plan) with a note saying why there are no traffic numbers. Read-only on RankLens; the only thing written is the HTML files in `outDir`, and only if you pass it.",
      inputSchema: {
        month: MONTH.optional().describe("The report month (default: last month)."),
        projects: z.array(PROJECT).optional().describe("Only these clients (default: every client)."),
        preparedBy: z.string().max(120).optional().describe("Printed as 'prepared by …'. Omitted unless given."),
        outDir: z.string().max(1000).optional().describe("An absolute local folder to write the HTML files into."),
        withResults: z.boolean().optional().describe("Add early 'did it work?' reads (default false for a batch: it reads Search Console once per finished item)."),
      },
    },
    guarded(async ({ month, projects, preparedBy, outDir, withResults = false }) => {
      if (outDir && !path.isAbsolute(outDir)) throw new Error("outDir must be an absolute path.");
      // Report files go in the user's own folders or a temp folder, never over the system or the app's files.
      if (outDir) {
        const real = path.resolve(outDir);
        const inside = (base) => real === base || real.startsWith(base + path.sep);
        if (!inside(os.homedir()) && !inside(os.tmpdir()) && !inside("/tmp") && !inside("/private/tmp")) throw new Error("outDir must be inside your home folder or a temp folder.");
        if (inside(path.resolve(import.meta.dirname, "../.."))) throw new Error("outDir must not be inside the RankLens app folder.");
      }
      const { tables } = await readTables(TABLES);
      const m = month ?? lastMonth();
      const today = isoDay(Date.now());
      const list = projects?.length ? await Promise.all(projects.map((q) => resolveProject(q))) : (tables.project || []).filter((x) => !x.trashedAt).map((x) => ({ id: x.id, name: x.name, domain: x.domain }));
      if (outDir) await fs.mkdir(outDir, { recursive: true });
      const nameCounts = new Map();
      for (const p of list) nameCounts.set(slug(p.name), (nameCounts.get(slug(p.name)) ?? 0) + 1);
      const rows = await mapLimit(list, BATCH_CONCURRENCY, async (p) => {
        try {
          const report = await reportFor(p, { month: m, today, preparedBy, tables, withResults });
          let file;
          if (outDir) {
            // Several clients may share a business name; keep every report in
            // the batch instead of silently replacing the previous file.
            const sameName = (nameCounts.get(slug(p.name)) ?? 0) > 1;
            file = path.join(outDir, `${slug(p.name)}${sameName ? `-${slug(p.id)}` : ""}-${m}.html`);
            await fs.writeFile(file, renderReportHtml(report), "utf8");
          }
          return { project: { id: p.id, name: p.name }, headline: report.headline, searchConsole: !!report.search, clicks: report.search?.totals.clicks ?? null, clicksVsLastMonth: report.search?.vsPrevious?.clicks ?? null, workFinished: report.work.total, links: report.links ? { live: report.links.live, verified: report.links.verified } : null, press: report.pr?.summary ?? null, openIssues: report.issues.open, notes: report.notes, ...(file ? { file } : {}) };
        } catch (e) {
          return { project: { id: p.id, name: p.name }, error: String(e?.message || e) };
        }
      });
      return json({ month: m, clients: rows.length, written: outDir ? rows.filter((r) => r.file).length : 0, outDir: outDir ?? null, reports: rows, next: nextMonthOf(m) ? "Open any file in a browser and print to PDF; or call client_report for one client to read the full data." : undefined });
    }),
  );
}
