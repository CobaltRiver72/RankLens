// The frozen-number reports (docs/DATA-PLAN.md §5.2, §6): a client's baseline, its monthly summaries, "Since we started", "Year in review" and the CEO
// portfolio. Everything here READS what the server stored, or builds a DRAFT (free). Approving (which locks a report) is the owner's click in the Reports
// screen, never a tool's; nothing is ever sent to a client. The start date is the owner's to set in Client → Business.
//   client_baseline            the locked starting point (and the ones it replaced)
//   client_monthly_summaries   the frozen monthly summaries (one month, or all)
//   client_since_report        the stored "Since we started" page
//   client_year_review         the stored "Year in review" page
//   portfolio_report           the internal CEO portfolio (never for a client)
//   build_since_report / build_year_review   a DRAFT now (refused states are reported, nothing is approved)
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { withoutAssets } from "../../src/lib/report/brand/skin.ts";

const q = encodeURIComponent;
const out = async (res) => {
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Reports: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
};
const api = async (method, pathAndQuery, body) => out(await authedFetch(`/api/reports${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }));
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const stateOf = (r) => ({ brand: r.brand ?? null, id: r.id, status: r.status, asOf: r.asOf, builtAt: iso(r.builtAt), builds: r.builds, approvedAt: iso(r.approvedAt), hasPrivateLink: !!r.hasShare || !!r.share });
const DRAFT_NOTE = "A DRAFT: the owner reviews and approves it in the Reports screen. It has not been sent to anyone and never is automatically.";

export function registerReportSnapshotTools(server) {
  server.registerTool(
    "client_baseline",
    {
      title: "A client's locked starting point",
      description:
        "Read-only. The baseline RankLens wrote when the client's start date was saved (Client → Business, the owner's to set; never guess one): Search Console for the 28 days before the start, every keyword's Google and map-pack position, the map grid scan of each keyword, AI Visibility (named in X of Y, brand checks left out, the round's id, a few answers' words), the shop's rating and reviews, links and work done. Every part says its source and the day it really comes from (a start date in the past uses what was stored on or nearest after it), and `gaps` says why a part is missing. It never changes: a new start date writes a new baseline and the old one is kept, marked replaced.",
      inputSchema: { project: PROJECT, includeSnapshot: z.boolean().optional().describe("Include the whole snapshot (default true).") },
    },
    guarded(async ({ project, includeSnapshot = true }) => {
      const p = await resolveProject(project);
      const r = await api("GET", `/baseline?client=${q(p.id)}`);
      if (!r.baseline) return json({ project: projectRef(p), startedOn: r.startedOn, written: false, note: r.startedOn ? "The start date is saved but no starting point is written yet: the server writes it within about 10 minutes of the date being saved (the owner can also press 'Write the starting point now')." : "No start date is set for this client. The owner sets it in Client → Business; RankLens never guesses one." });
      const { snapshot, ...meta } = r.baseline;
      return json({ project: projectRef(p), startedOn: r.startedOn, written: true, baseline: { ...meta, takenAt: iso(meta.takenAt) }, ...(includeSnapshot ? { snapshot } : { gaps: snapshot?.gaps ?? [] }), replacedBaselines: r.history.filter((h) => h.status === "replaced").map((h) => ({ id: h.id, startedOn: h.startedOn, takenAt: iso(h.takenAt) })) });
    }),
  );

  server.registerTool(
    "client_monthly_summaries",
    {
      title: "A client's frozen monthly summaries",
      description:
        "Read-only. The monthly summaries RankLens wrote once for each completed month since the client's start (from the 4th of the month, when Search Console has settled): the same numbers as the baseline, for the month. They are never recomputed, so they do not move when a matching rule changes. A summary marked `backfilled` was written after its month, from what was stored then.",
      inputSchema: { project: PROJECT, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe("One month (yyyy-mm); default: all of them.") },
    },
    guarded(async ({ project, month }) => {
      const p = await resolveProject(project);
      if (month) {
        const { summary } = await api("GET", `/summaries?client=${q(p.id)}&month=${q(month)}`);
        return json({ project: projectRef(p), month, stored: !!summary, ...(summary ? { takenAt: iso(summary.takenAt), snapshot: summary.snapshot } : { note: "No summary is stored for that month." }) });
      }
      const { summaries } = await api("GET", `/summaries?client=${q(p.id)}`);
      return json({ project: projectRef(p), months: summaries.length, summaries: summaries.map((s) => ({ month: s.month, takenAt: iso(s.takenAt), backfilled: !!s.snapshot?.backfilled, snapshot: s.snapshot })) });
    }),
  );

  for (const [tool, kind, what] of [
    ["client_since_report", "since", "\"Since we started\": the locked starting point against today's numbers on one page, every number with its source and day"],
    ["client_year_review", "year", "\"Year in review\": the twelve monthly summaries as trends, the biggest wins and room for next year's plan; it says how many months it covers until a full year is stored"],
  ]) {
    server.registerTool(
      tool,
      {
        title: kind === "since" ? "A client's Since we started report" : "A client's Year in review",
        description: `Read-only. The stored ${what}. Status draft = waiting for the owner's review, approved = locked. Nothing is composed here: if none has been built, it says so (build a draft with build_${kind === "since" ? "since_report" : "year_review"}). Drafts are the owner's to review: do not describe a draft as final, and never send a report anywhere. Approving is the owner's click, never yours.`,
        inputSchema: { project: PROJECT, includeHtml: z.boolean().optional().describe("Include the printable HTML page (default false).") },
      },
      guarded(async ({ project, includeHtml = false }) => {
        const p = await resolveProject(project);
        const { report: r } = await api("GET", `/${kind}?client=${q(p.id)}`);
        if (!r) return json({ project: projectRef(p), stored: false, note: `No ${kind === "since" ? "Since we started report" : "year in review"} has been built for this client yet.` });
        return json({ project: projectRef(p), stored: true, ...stateOf(r), headline: r.report?.headline ?? [], report: r.report, ...(includeHtml ? { html: withoutAssets(r.html) } : {}), note: r.status === "draft" ? DRAFT_NOTE : "Approved and locked. Sending it stays the owner's action." });
      }),
    );
  }

  server.registerTool(
    "portfolio_report",
    {
      title: "The CEO portfolio",
      description:
        "Read-only. Every client's locked starting point against its newest frozen monthly summary, one line each, with totals (clicks gained a month, keywords on page 1, map coverage) and the playbook table across clients. INTERNAL: it is never sent to a client. A client with no start date, starting point or summary is listed with what is missing; the totals count only clients with both sides.",
      inputSchema: { includeHtml: z.boolean().optional().describe("Include the printable HTML page (default false).") },
    },
    guarded(async ({ includeHtml = false }) => {
      const r = await api("GET", "/portfolio");
      return json({ report: r.report, ...(includeHtml ? { html: withoutAssets(r.html) } : {}), note: "Internal. Never send this to a client." });
    }),
  );

  for (const [tool, kind, label] of [
    ["build_since_report", "since", "Since we started"],
    ["build_year_review", "year", "Year in review"],
  ]) {
    server.registerTool(
      tool,
      {
        title: `Build a client's ${label} draft now`,
        description: `Builds (or rebuilds) a client's "${label}" as a DRAFT from the stored baseline${kind === "since" ? " and today's numbers" : " and monthly summaries"}. Costs nothing. Needs the client's baseline (its start date saved). Rebuilding replaces the open draft; if the newest one is approved it stays as it is and a new draft starts. It does NOT approve or send anything: approving is the owner's click in the Reports screen. dryRun says what it would do.`,
        inputSchema: { project: PROJECT, preparedBy: z.string().max(120).optional().describe("Printed as 'prepared by …' (the user's agency name: never added on its own)."), dryRun: DRY_RUN },
      },
      guarded(async ({ project, preparedBy, dryRun }) => {
        const p = await resolveProject(project);
        if (dryRun) {
          const { report: cur } = await api("GET", `/${kind}?client=${q(p.id)}`);
          return json({ project: projectRef(p), dryRun: true, wouldDo: cur?.status === "draft" ? "rebuild the open draft" : "build a new draft", note: "Nothing was built." });
        }
        const { report: r } = await api("POST", `/${kind}/build?client=${q(p.id)}`, { preparedBy });
        return json({ project: projectRef(p), ...stateOf(r), headline: r.report?.headline ?? [], note: DRAFT_NOTE });
      }),
    );
  }
}
