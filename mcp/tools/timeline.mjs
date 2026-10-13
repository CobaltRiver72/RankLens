// The client's timeline (docs/DATA-PLAN.md §5.6), read-only:
//   client_timeline   READ. Everything dated on a client — links live or lost, changes the page watch saw (before → after), work done,
//                     the client's own Google Business Profile changes, Google updates, changes logged by hand — oldest first, with
//                     the day the work started; and, with `metric`, the daily series the timeline chart draws beside them.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

async function learn(pathAndQuery) {
  const res = await authedFetch(`/api/learn/${pathAndQuery}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Timeline: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

/**
 * One change's outcome (server/learnData.mjs outcome()) as change_outcome shows it; the LinkMap work-results read (contract §13.1) shows
 * the same, so the two cannot differ.
 */
export const outcomeView = (o) => ({
  day: o.day,
  scope: o.scope,
  readFor: o.subjectKeywords,
  untouchedKeywords: o.controlKeywords,
  results: o.results.map((r) => ({ measure: r.measure, source: r.source, verdict: r.outcome.verdict, note: r.outcome.note, basisDays: r.outcome.basis, windows: r.outcome.windows, control: r.outcome.control, label: r.outcome.label2 })),
  alsoNearThisDay: o.overlaps.map((e) => ({ day: e.day, source: e.source, title: e.title })),
});

export function registerTimelineTools(server) {
  server.registerTool(
    "client_timeline",
    {
      title: "A client's timeline",
      description:
        "Read-only. Everything dated on a client, oldest first: links that went live or were lost, page patches LinkMap handed to the web team, changes the page watch saw on its pages (before → after; seen within a week of being made), work marked done, the client's own Google Business Profile changes, Google updates, and changes logged by hand (with the page and keywords). Also the day the work started. With `metric` (rank = daily Google rank checks, gsc-position, clicks, coverage = map grid share in the top 3, ai = share of AI answers naming the client) and a scope it also returns the daily points the timeline chart draws. Correlation, not proof: an event beside a move is what to look at, not what caused it.",
      inputSchema: {
        project: PROJECT,
        since: DAY.optional(),
        until: DAY.optional(),
        source: z.enum(["logged", "page-watch", "work", "link", "gbp", "google-update", "issue", "patch"]).optional(),
        metric: z.enum(["rank", "gsc-position", "clicks", "coverage", "ai"]).optional(),
        scope: z.enum(["site", "page", "keyword"]).optional().describe("What the series is for (default the whole client)."),
        value: z.string().max(2000).optional().describe("The page address or the keyword, for scope page or keyword."),
      },
    },
    guarded(async ({ project, since, until, source, metric, scope = "site", value }) => {
      const p = await resolveProject(project);
      const range = `${since ? `&from=${since}` : ""}${until ? `&to=${until}` : ""}`;
      const ev = await learn(`events?client=${encodeURIComponent(p.id)}${range}`);
      const events = ev.events.filter((e) => !source || e.source === source).map((e) => ({ id: e.id, day: e.day, source: e.source, kind: e.kind, title: e.title, before: e.before ?? undefined, after: e.after ?? undefined, page: e.url, keywords: e.keywords, detail: e.detail }));
      const out = { project: projectRef(p), startedOn: ev.startedOn, total: events.length, events };
      if (metric) {
        if (scope !== "site" && !value) throw new Error("A page or keyword scope needs a value.");
        const s = await learn(`series?client=${encodeURIComponent(p.id)}&metric=${metric}&kind=${scope}${scope === "site" ? "" : `&value=${encodeURIComponent(value)}`}${range}`);
        out.series = { metric: s.metric, label: s.label, unit: s.unit, betterIs: s.better, source: s.source, note: s.note, points: s.points.map((x) => [x.day, x.value]) };
      }
      return json(out);
    }),
  );

  server.registerTool(
    "change_outcome",
    {
      title: "Did a change move the ranks, the map or AI? (one change)",
      description:
        "Read-only. For one dated change (a page, a keyword, or the whole client) the outcome 28, 56 and 90 days before vs after on: the daily Google rank checks of the page's keywords, the map grid (share of points in the top 3) and AI Visibility (share of answers naming the client). The rank result is judged against tracked keywords nobody changed near that day, so a ranking that rose with the rest did not 'work'. Each window says 'too soon' (the days have not passed) or 'too few readings to tell' rather than a number it cannot support; the other changes around the day are listed beside it, and the label says 'indicative, not proof' when there are any. Correlation, not proof.",
      inputSchema: {
        project: PROJECT,
        day: DAY,
        scope: z.enum(["site", "page", "keyword"]).optional(),
        value: z.string().max(2000).optional().describe("The page address or the keyword."),
        event: z.string().max(500).optional().describe("The change's id from client_timeline: it is then not listed as 'also near this day' (which would make every result 'indicative, not proof')."),
      },
    },
    guarded(async ({ project, day, scope = "site", value, event }) => {
      if (scope !== "site" && !value) throw new Error("A page or keyword scope needs a value.");
      const p = await resolveProject(project);
      const o = await learn(`outcome?client=${encodeURIComponent(p.id)}&kind=${scope}${scope === "site" ? "" : `&value=${encodeURIComponent(value)}`}&day=${day}${event ? `&event=${encodeURIComponent(event)}` : ""}`);
      return json({ project: projectRef(p), ...outcomeView(o) });
    }),
  );

  server.registerTool(
    "what_works",
    {
      title: "What worked (patterns across clients)",
      description:
        "Read-only. What changes rankings and what doesn't, as patterns from the stored daily rank checks: (1) the playbook table — each kind of change (title rewrites, content changes, internal links, schema, Google Business Profile changes, links going live …), how many were measured, how many were followed by a gain beyond keywords nobody touched, and the typical size; (2) the link dose table — pages grouped by links gained in a month (0, 1–2, 3–5, 6+) with the median change in position 30/60/90 days later beside pages that gained none, split by kind of link and anchor type. Fewer than 5 measured (or 5 pages) is 'too few to say', never a number. Patterns, not proof. With a project it reads that client only (and, with `page`, that page's months).",
      inputSchema: { project: PROJECT.optional().describe("Omit for every client."), part: z.enum(["playbook", "links", "both"]).optional(), page: z.string().max(2000).optional().describe("One of the client's pages, for its links month by month.") },
    },
    guarded(async ({ project, part = "both", page }) => {
      const p = project ? await resolveProject(project) : null;
      const id = p ? encodeURIComponent(p.id) : "all";
      const out = { scope: p ? projectRef(p) : "every client" };
      if (part !== "links") {
        const pb = await learn(`playbook?client=${id}`);
        out.playbook = { read: pb.today, changes: pb.changes, rows: pb.rows, note: pb.note };
      }
      if (part !== "playbook") {
        const l = await learn(`links?client=${id}${page && p ? `&page=${encodeURIComponent(page)}` : ""}`);
        out.links = { ...l.table, ...(l.page ? { page: l.page } : {}) };
      }
      return json(out);
    }),
  );
}
