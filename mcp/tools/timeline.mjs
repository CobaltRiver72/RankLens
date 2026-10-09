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

export function registerTimelineTools(server) {
  server.registerTool(
    "client_timeline",
    {
      title: "A client's timeline",
      description:
        "Read-only. Everything dated on a client, oldest first: links that went live or were lost, changes the page watch saw on its pages (before → after; seen within a week of being made), work marked done, the client's own Google Business Profile changes, Google updates, and changes logged by hand (with the page and keywords). Also the day the work started. With `metric` (rank = daily Google rank checks, gsc-position, clicks, coverage = map grid share in the top 3, ai = share of AI answers naming the client) and a scope it also returns the daily points the timeline chart draws. Correlation, not proof: an event beside a move is what to look at, not what caused it.",
      inputSchema: {
        project: PROJECT,
        since: DAY.optional(),
        until: DAY.optional(),
        source: z.enum(["logged", "page-watch", "work", "link", "gbp", "google-update"]).optional(),
        metric: z.enum(["rank", "gsc-position", "clicks", "coverage", "ai"]).optional(),
        scope: z.enum(["site", "page", "keyword"]).optional().describe("What the series is for (default the whole client)."),
        value: z.string().max(2000).optional().describe("The page address or the keyword, for scope page or keyword."),
      },
    },
    guarded(async ({ project, since, until, source, metric, scope = "site", value }) => {
      const p = await resolveProject(project);
      const range = `${since ? `&from=${since}` : ""}${until ? `&to=${until}` : ""}`;
      const ev = await learn(`events?client=${encodeURIComponent(p.id)}${range}`);
      const events = ev.events.filter((e) => !source || e.source === source).map((e) => ({ day: e.day, source: e.source, kind: e.kind, title: e.title, before: e.before ?? undefined, after: e.after ?? undefined, page: e.url, keywords: e.keywords, detail: e.detail }));
      const out = { project: projectRef(p), startedOn: ev.startedOn, total: events.length, events };
      if (metric) {
        if (scope !== "site" && !value) throw new Error("A page or keyword scope needs a value.");
        const s = await learn(`series?client=${encodeURIComponent(p.id)}&metric=${metric}&kind=${scope}${scope === "site" ? "" : `&value=${encodeURIComponent(value)}`}${range}`);
        out.series = { metric: s.metric, label: s.label, unit: s.unit, betterIs: s.better, source: s.source, note: s.note, points: s.points.map((x) => [x.day, x.value]) };
      }
      return json(out);
    }),
  );
}
