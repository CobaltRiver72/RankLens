// Asking LinkMap for a score, and reading what it said (docs/LINKMAP-API-CONTRACT.md §4, §5). Claude moves no data between the
// apps: LinkMap pulls its jobs from RankLens and posts results back. These tools only queue one job at the user's request and
// read the stored results, the same tables the app shows.
//   request_linkmap_score   WRITE (dryRun first). Queue one score for one record. Refused while the client's "Send to LinkMap"
//                           switch is off; RankLens spends nothing; LinkMap prices and caps its own steps.
//   linkmap_results         READ. The newest result for one record, or for every record of a kind, with what is waiting.
//   linkmap_workspace       READ. What LinkMap's Planning workspace has handed to RankLens (contract §15): the Google checks it asks the owner for
//                           (with the price), the page patches it handed to the web team, and the edited articles waiting for the owner.
import { z } from "zod";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { serpCheckCost } from "../../src/lib/serp/depth.ts";

export async function lm(method, pathAndQuery, body) {
  const res = await authedFetch(`/api/linkmap/${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `LinkMap queue: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}
export const q = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

const job = (j) => j && { id: j.id, kind: j.kind, subject: j.subject, status: j.status, attempts: j.attempts, createdAt: iso(j.createdAt), error: j.error ?? null };
const result = (r) =>
  r && {
    scoredAt: iso(r.scoredAt),
    linkmapVersion: r.linkmapVersion,
    costUsd: r.costUsd,
    // true: the article, anchor or competitors changed since it was scored, so the score is of other content.
    stale: r.stale ?? null,
    // Estimates until "Did it work?" has calibrated them; text already passed RankLens's hard rules.
    payload: r.payload,
    ...(r.withheld?.length ? { withheld: r.withheld.length } : {}),
  };

export function registerLinkmapTools(server) {
  server.registerTool(
    "request_linkmap_score",
    {
      title: "Ask LinkMap to score one record",
      description:
        "Queue ONE job for LinkMap (it runs on the user's Mac, pulls the job from RankLens and posts the result back): `score_placement` for a Link Plan item (stage 'draft' = the planned link as its kit is written, 'live' = the published link), `score_page` for a page (the changes it needs against the top competitor pages; pass the keyword), or `compare_options` for 2–3 vendor / article options for one planned link, or `site_plan` for a set of pages (`pages`) or a path pattern (`pattern`, e.g. /area-we-serve/*/*/) that LinkMap plans to keep, improve, merge or delete with a 301 (read it with linkmap_site_plan). Only for a client whose 'Send to LinkMap' switch is ON (the user's switch, in the app; refused otherwise). Queuing spends nothing: whatever LinkMap pays for it prices and caps itself. Jobs wait while the Mac is off. Read the answer later with linkmap_results. dryRun says whether it would queue.",
      inputSchema: {
        project: PROJECT,
        kind: z.enum(["score_placement", "score_page", "compare_options", "site_plan"]),
        pages: z.array(z.string()).min(1).max(200).optional().describe("site_plan: the pages to plan (addresses on the client's own site)."),
        pattern: z.string().optional().describe('site_plan: or a path pattern like "/area-we-serve/*/*/" (* is one path segment).'),
        reason: z.string().max(500).optional().describe("site_plan: why the owner wants these pages planned."),
        itemId: z.string().optional().describe("The Link Plan item id (score_placement, compare_options)."),
        stage: z.enum(["draft", "live"]).optional().describe("score_placement only; default draft."),
        pageUrl: z.string().optional().describe("score_page: the page's address."),
        keyword: z.string().optional().describe("score_page: the keyword the page should win."),
        options: z
          .array(z.object({ label: z.string(), vendorDomain: z.string().optional(), articleType: z.string().optional(), anchor: z.string().optional(), priceUsd: z.number().optional(), articleText: z.string().optional() }))
          .min(2)
          .max(3)
          .optional()
          .describe("compare_options: the 2–3 options to compare."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, kind, itemId, stage, pageUrl, keyword, options, pages, pattern, reason, dryRun }) => {
      const p = await resolveProject(project);
      const subject =
        kind === "site_plan" ? { ...(pages ? { pages } : {}), ...(pattern ? { pattern } : {}), ...(reason ? { reason } : {}) } : kind === "score_page" ? { pageUrl, ...(keyword ? { keyword } : {}) } : kind === "compare_options" ? { itemId, options } : { itemId, stage: stage ?? "draft" };
      const status = await lm("GET", `queue?client=${q(p.id)}`);
      if (dryRun || !status.on) {
        return json({
          project: projectRef(p),
          dryRun: true,
          queued: false,
          sendToLinkmap: status.on,
          summary: status.on ? `Would queue ${kind} for ${JSON.stringify(subject)}. Nothing is spent by RankLens.` : "Send to LinkMap is off for this client, so nothing can be queued. The user turns it on in the app (Link Plan → LinkMap).",
          subject,
        });
      }
      const out = await lm("POST", `jobs?client=${q(p.id)}`, { kind, subject });
      return json({ project: projectRef(p), queued: out.created, deduped: !out.created, replacedQueued: out.cancelled ?? 0, job: job(out.job), note: "LinkMap picks it up when the user's Mac is on. Read the result with linkmap_results." });
    }),
  );

  server.registerTool(
    "linkmap_results",
    {
      title: "What LinkMap said",
      description:
        "Read-only. LinkMap's stored results for a client: with itemId (score_placement, plus stage) or pageUrl (score_page, plus keyword), that record's newest result, whether a job for it is waiting or running, and a newer failure; without them, the newest result of every record of `kind` (default score_placement) and what is queued. A result is the value (0–1), the factors, ROI, verdict, reasons and suggestions, always an ESTIMATE until 'Did it work?' has calibrated the weights; `upperBound` and `jev.run: false` mean some factors were not judged (Jev not run), so the number is an upper bound and there is no verdict. `stale: true` means the record changed since it was scored (the score is of other content). Suggestions are suggestions: nothing edits a kit, a page or the Link Plan; the user applies them. Text already passed RankLens's hard rules.",
      inputSchema: {
        project: PROJECT,
        kind: z.enum(["score_placement", "score_page", "compare_options"]).optional(),
        itemId: z.string().optional(),
        stage: z.enum(["draft", "live"]).optional(),
        pageUrl: z.string().optional(),
        keyword: z.string().optional(),
      },
    },
    guarded(async ({ project, kind, itemId, stage, pageUrl, keyword }) => {
      const p = await resolveProject(project);
      if (itemId || pageUrl) {
        const k = pageUrl ? "score_page" : (kind ?? "score_placement");
        const out = await lm("GET", `result?client=${q(p.id)}&kind=${k}&subject=${q(pageUrl ?? itemId)}${stage ? `&stage=${stage}` : ""}${keyword ? `&keyword=${q(keyword)}` : ""}`);
        return json({ project: projectRef(p), sendToLinkmap: out.on, kind: k, result: result(out.result), waiting: job(out.pending), failedSince: job(out.failed) });
      }
      const k = kind ?? "score_placement";
      const [res, queue] = await Promise.all([lm("GET", `results?client=${q(p.id)}&kind=${k}`), lm("GET", `queue?client=${q(p.id)}`)]);
      return json({
        project: projectRef(p),
        sendToLinkmap: res.on,
        kind: k,
        counts: queue.counts,
        results: res.results.map((r) => ({ subject: r.subjectKey.split("|").slice(2).join("|"), ...result(r) })),
        waiting: res.pending.map((x) => ({ subject: x.subjectKey.split("|").slice(2).join("|"), status: x.status })),
      });
    }),
  );
  server.registerTool(
    "linkmap_workspace",
    {
      title: "What LinkMap's Planning workspace has handed over",
      description:
        "Read-only. `what: requests` (default): the Google checks LinkMap asks the owner for (a search, its place, why, the page it is for), with the total price at the depth LinkMap reads (the top 10) and the ones already run or declined. The owner runs them in SERP Explorer (\"LinkMap asks for these checks\"), or you run them with run_serp_check (keywords: the searches, location, depth 10) after showing the estimate and getting the owner's yes: LinkMap can't start a paid check, and neither can this tool. `what: patches`: the page patches LinkMap handed to the web team (page, summary, what changed, content and link scores before and after, the keyword, the Planning version, the layer), newest first; each is also a dated event on the client's timeline (client_timeline, source patch) that change_outcome / \"Did it work?\" reads; pass `page` for one page's. `what: revisions`: the edited backlink articles LinkMap wrote back, waiting for the owner to use or dismiss (pass `itemId` for one Link Plan item's, with the text); the owner's article is never overwritten. Text already passed RankLens's hard rules.",
      inputSchema: {
        project: PROJECT,
        what: z.enum(["requests", "patches", "revisions"]).optional().describe("Default requests."),
        page: z.string().optional().describe("patches: one page's address."),
        itemId: z.string().optional().describe("revisions: one Link Plan item's, with the text of each."),
      },
    },
    guarded(async ({ project, what = "requests", page, itemId }) => {
      const p = await resolveProject(project);
      if (what === "patches") {
        const out = await lm("GET", `patches?client=${q(p.id)}${page ? `&page=${q(page)}` : ""}`);
        return json({ project: projectRef(p), total: out.patches.length, patches: out.patches, note: "Each patch is a change on its page on the day it was handed over; read what happened after with change_outcome or client_timeline. Correlation, not proof." });
      }
      if (what === "revisions") {
        const out = await lm("GET", `revisions?client=${q(p.id)}${itemId ? `&item=${q(itemId)}` : ""}`);
        return json({ project: projectRef(p), total: out.revisions.length, revisions: out.revisions, note: "The owner uses or dismisses a revision in the Link Plan's kit; the kit's own article is never overwritten." });
      }
      const out = await lm("GET", `serp-requests?client=${q(p.id)}`);
      const per = serpCheckCost(10);
      return json({
        project: projectRef(p),
        sendToLinkmap: out.on,
        open: out.open.length,
        estimate: { checks: out.open.length, depth: 10, perCheckUsd: per, totalUsd: +(out.open.length * per).toFixed(4), queue: "standard", note: "DataForSEO's standard queue; live mode costs more." },
        requests: out.open.map((r) => ({ query: r.query, location: r.location, device: r.device, why: r.why, page: r.page, askedAt: r.askedAt })),
        recent: out.recent.map((r) => ({ query: r.query, location: r.location, device: r.device, state: r.state, decidedAt: r.decidedAt })),
        note: out.open.length ? "Nothing has been spent. The owner runs these in SERP Explorer, or run_serp_check with confirm: true after the owner says yes to the price." : "No open requests.",
      });
    }),
  );
}
