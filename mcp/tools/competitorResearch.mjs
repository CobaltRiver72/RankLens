// Competitor research (docs/COMPETITOR-RESEARCH.md): the stored reads of the Ahrefs and DataForSEO research pulls, and the pulls themselves.
//   competitor_top_pages   READ (or, with pull + confirm, SPENDS). Each chosen competitor's pages that bring it traffic, with the keywords in the gap.
//   authority_history      READ (or, with pull / switchMonthly + confirm, SPENDS). The client against its competitors, month by month: Domain Rating and traffic.
//   broken_backlinks       READ (or, with pull + confirm, SPENDS). Links to the client's pages that now answer 404 or 410, and the live page to redirect each to.
//                          queue: true files them in Backlinks → Action queue as "reclaim" items (dryRun first). Nothing is redirected or deleted.
// keyword_gap (the fourth) is in keywordGap.mjs and shares the pull helper below. Every pull goes through the server's daily spend ceiling;
// without `confirm: true` it is only the price (a dry run: nothing is called, nothing is written).
import { z } from "zod";
import { canonicalUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { buildSeries, change, metricValue } from "../../src/lib/research/authority.ts";
import { reclaimNote } from "../../src/lib/research/broken.ts";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteOf, tokenFields } from "../paidConfirm.mjs";

const enc = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** One call to /api/research; the body is returned with the status (the caller decides what a 4xx means). */
export async function researchCall(pathAndQuery, init) {
  const res = await authedFetch(`/api/research/${pathAndQuery}`, init);
  const body = await res.json().catch(() => null);
  return { res, body };
}
/** A free read: any failure is an error with the server's own words. */
export async function researchRead(pathAndQuery) {
  const { res, body } = await researchCall(pathAndQuery);
  if (!res.ok || !body?.ok) throw new Error(`Research store: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const POLL_MS = () => Number(process.env.RANKLENS_RESEARCH_POLL_MS) || 5000;
const POLL_FOR_MS = () => Number(process.env.RANKLENS_RESEARCH_POLL_FOR_MS) || 6 * 60_000;

export const PULL = z
  .object({
    source: z.enum(["dataforseo", "ahrefs"]).describe("Whose API to read: the owner's pick (the price differs: dollars on DataForSEO, API units on Ahrefs)."),
    method: z.enum(["ranked", "intersection"]).optional().describe("keyword_gap on DataForSEO only: ranked_keywords (default) or domain_intersection."),
    rows: z.number().int().min(1).max(1000).optional().describe("Rows to ask for per site (the default is small and cheap)."),
    competitors: z.array(z.string().min(3).max(120)).max(30).optional().describe("Domains to read (default: the competitors chosen for the client)."),
  })
  .describe("Read this from the API now. Without confirm: true it only returns the price, what would be read and a confirmToken (the server signs the price into it); confirm: true must pass the token back.");
export const CONFIRM = z.boolean().optional().describe("Must be true, together with pull, to spend. Without it a pull is only the price.");

/**
 * The pull of one feature. Without `confirm` this is the server's plan (the price, the sites): nothing is called and nothing is written.
 * With it the server reads (the ceiling decides), and a read still going after 25 s is followed until it is done. From the MCP the dry run carries the
 * server's quote (`tokens`: the confirmToken), the paid call must send it back, and `confirm` without it answers with the quote and reads nothing.
 * @returns {Promise<{ dryRun: boolean, summary: string, plan?: object, result?: object, still?: object }>}
 */
export async function runPull(p, feature, pull, confirm, confirmToken) {
  const qs = new URLSearchParams({ client: p.id, feature, source: pull.source, ...(pull.method ? { method: pull.method } : {}), ...(pull.rows ? { rows: String(pull.rows) } : {}), ...(pull.competitors?.length ? { competitors: pull.competitors.join(",") } : {}) });
  if (!confirm || !confirmToken) {
    const { res, body } = await researchCall(`pull?${qs}`, { method: "POST" });
    if (!res.ok || !body?.ok) throw new Error(`Research: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
    // confirm: true without the token, and nothing quoted (a price of nothing): there is no token to wait for, and the read goes on.
    if (confirm && !quoteOf(body)) return runPull(p, feature, pull, confirm, "none");
    const reading = (body.targets ?? []).filter((t) => t.action === "read").map((t) => t.domain);
    const skipped = (body.targets ?? []).filter((t) => t.action === "skip");
    return {
      dryRun: true,
      summary: `${reading.length ? `Would read ${reading.length} site${reading.length === 1 ? "" : "s"} (${reading.join(", ")}) from ${pull.source}: ${body.estimate?.label}.` : `Nothing to read: ${body.note ?? "no sites."}`}${skipped.length ? ` Skipped: ${skipped.map((s) => `${s.domain} (${s.reason})`).join("; ")}.` : ""} Nothing was called and nothing was spent. Say the price to the owner; pass confirm: true and the confirmToken after his yes.${confirm ? ` ${QUOTE_FIRST_NOTE}` : ""}${body.keyOnServer ? "" : ` Note: this server has no ${pull.source} key yet (Imports → API connections).`}`,
      plan: body,
      tokens: tokenFields(body),
    };
  }
  const first = await researchCall(`pull?${qs}&confirm=1`, { method: "POST", headers: confirmToken === "none" ? {} : confirmHeaders(confirmToken) });
  let { res, body } = first;
  if (res.status === 202 && body?.started) {
    const until = Date.now() + POLL_FOR_MS();
    let job = body.job;
    while (job && !job.done && Date.now() < until) {
      await new Promise((r) => setTimeout(r, POLL_MS()));
      job = (await researchRead(`job?client=${enc(p.id)}&feature=${feature}`)).job;
    }
    if (!job?.done) return { dryRun: false, summary: "The read is still running on the server. Read the stored data again in a few minutes (the same tool without pull); do not start it twice.", still: job ?? null };
    if (job.error) throw new Error(job.error);
    body = job.result;
    res = { ok: body?.ok !== false, status: 200 };
  }
  if (!body) throw new Error(`Research pull: HTTP ${res.status}`);
  if (res.status === 409) throw new Error(body.message || "A read for this client is already running.");
  if (body.ok === false && !body.reads?.length) throw new Error(body.message || body.stopped || `Research pull: HTTP ${res.status}`);
  const done = (body.reads ?? []).filter((r) => r.ok);
  const bits = [];
  if (body.spent?.dataforseoUsd != null) bits.push(`$${Number(body.spent.dataforseoUsd).toFixed(4)} on DataForSEO`);
  if (body.spent?.ahrefsUnits != null) bits.push(`${body.spent.ahrefsUnits} Ahrefs units`);
  return { dryRun: false, summary: `Read ${done.length} site${done.length === 1 ? "" : "s"} from ${pull.source}${bits.length ? `, spent ${bits.join(" and ")}` : ""}${body.stopped ? `. It stopped: ${body.stopped}` : ""}.`, result: body };
}

const lastRead = (reads, domain) => (reads ?? []).filter((r) => r.domain === domain && r.status === "ok").sort((a, b) => b.at - a.at)[0] ?? null;

export function registerCompetitorResearchTools(server) {
  // --- competitor_top_pages ----------------------------------------------------------------------------------------------------
  server.registerTool(
    "competitor_top_pages",
    {
      title: "Competitors' top pages",
      description:
        "Each chosen competitor's pages that bring it organic traffic, from the newest stored read (Ahrefs top-pages or DataForSEO Labs relevant_pages): the page, its estimated traffic a month, how many keywords it ranks for, its top keyword and that keyword's position and volume, and `keywordsInGap`: the stored keyword_gap keywords that rank on that very page (read keyword_gap with that competitor for the numbers). Read-only over what is stored: it says when each competitor was read and from which API, and that nothing is stored yet when it has not been. `pull: { source }` reads them now: it SPENDS (DataForSEO about $0.012 + $0.00012 a page; Ahrefs about 21 units a page, at least 50 a site) and without `confirm: true` it only returns the price, writing and calling nothing; say the price to the owner first. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought. Traffic is an estimate, US-wide, not what the competitor's analytics would show.",
      inputSchema: {
        project: PROJECT,
        competitor: z.string().optional().describe("Only this competitor (a domain)."),
        limitPerCompetitor: z.number().int().min(1).max(200).optional().describe("Pages per competitor (default 20, most traffic first)."),
        pull: PULL.optional(),
        confirm: CONFIRM,
        confirmToken: CONFIRM_TOKEN,
      },
    },
    guarded(async ({ project, competitor, limitPerCompetitor = 20, pull, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      let pulled = null;
      if (pull) pulled = await runPull(p, "pages", pull, confirm, confirmToken);
      if (pulled?.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, spends: false, summary: pulled.summary, plan: pulled.plan, ...pulled.tokens });
      const r = await researchRead(`pages?client=${enc(p.id)}`);
      const want = competitor ? competitor.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") : null;
      const byDomain = new Map();
      for (const x of r.pages) {
        if (want && x.domain !== want) continue;
        (byDomain.get(x.domain) ?? byDomain.set(x.domain, []).get(x.domain)).push(x);
      }
      const competitors = [...byDomain].map(([domain, pages]) => {
        const read = lastRead(r.reads, domain);
        return {
          domain,
          readAt: iso(read?.at),
          source: read?.source ?? pages[0]?.source ?? null,
          totalPages: pages.length,
          pages: pages
            .sort((a, b) => (b.traffic ?? -1) - (a.traffic ?? -1))
            .slice(0, limitPerCompetitor)
            .map((x) => ({ url: x.url, trafficPerMonth: x.traffic, keywords: x.keywords, topKeyword: x.topKeyword, topKeywordPosition: x.topPosition, topKeywordVolume: x.topVolume, valuePerMonthUsd: x.value, keywordsInGap: x.keywordsInGap })),
        };
      });
      const unread = (r.chosen ?? []).filter((d) => !byDomain.has(d) && (!want || d === want));
      return json({
        project: projectRef(p),
        ...(pulled ? { pulled: { summary: pulled.summary, ...(pulled.result ? { reads: pulled.result.reads, spent: pulled.result.spent, ...(pulled.result.stopped ? { stopped: pulled.result.stopped } : {}) } : {}), ...(pulled.still ? { still: pulled.still } : {}) } } : {}),
        chosenCompetitors: r.chosen,
        competitors,
        ...(unread.length ? { notReadYet: unread } : {}),
        ...(competitors.length ? {} : { note: "No top pages are stored yet. Pass pull: { source } for the price (nothing is bought without confirm: true)." }),
        next: "keywordsInGap lists the stored keyword_gap keywords on that page: read keyword_gap with competitor set to see their volumes and the client's position.",
      });
    }),
  );

  // --- authority_history -------------------------------------------------------------------------------------------------------
  server.registerTool(
    "authority_history",
    {
      title: "Domain Rating and traffic over time",
      description:
        "The client against its chosen competitors, month by month, from what is stored: Domain Rating (Ahrefs) or DataForSEO's own rank (0-100, a different scale: the two are never mixed in one series), estimated organic traffic a month, referring domains and keywords in Google, with the change over the last 12 months for each site and the date and source of its last read. Every read is stored dated and kept, so the history grows; a site's month is read ONCE and never bought again (a second read in the same month is refused by the server and says so). Read-only over what is stored. `pull: { source }` reads this month now: it SPENDS (Ahrefs about 150 units a site: three requests of at least 50; DataForSEO about $0.15 a site for a 24-month first read, less after) and without `confirm: true` it only returns the price and which sites would be read or skipped. `switchMonthly: { on, source }` is the client's standing monthly read (OFF for every client until the owner switches it on): it reads each site once a month; turning it on SPENDS every month, so without `confirm: true` it only returns the monthly cost. Turning it off needs no confirm. Agree both with the owner first. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.",
      inputSchema: {
        project: PROJECT,
        months: z.number().int().min(1).max(120).optional().describe("Months of history to list per site (default 24, newest last)."),
        pull: z.object({ source: z.enum(["dataforseo", "ahrefs"]) }).optional().describe("Read this month now from this API (the owner's pick). Without confirm: true: only the price."),
        switchMonthly: z.object({ on: z.boolean(), source: z.enum(["dataforseo", "ahrefs"]).optional() }).optional().describe("Switch the monthly read on or off. On needs confirm: true (it spends every month)."),
        confirm: CONFIRM,
        confirmToken: CONFIRM_TOKEN,
      },
    },
    guarded(async ({ project, months = 24, pull, switchMonthly, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      let sw = null;
      if (switchMonthly) {
        const qs = new URLSearchParams({ client: p.id, on: switchMonthly.on ? "1" : "0", ...(switchMonthly.source ? { source: switchMonthly.source } : {}), ...(confirm && confirmToken && switchMonthly.on ? { confirm: "1" } : {}) });
        let { res, body } = await researchCall(`authority/switch?${qs}`, { method: "POST", ...(confirm && confirmToken && switchMonthly.on ? { headers: confirmHeaders(confirmToken) } : {}) });
        // confirm: true without the token: the dry run above is the quote; with nothing quoted (a price of nothing) the switch goes on.
        if (confirm && !confirmToken && switchMonthly.on && body?.dryRun && !quoteOf(body)) ({ res, body } = await researchCall(`authority/switch?${new URLSearchParams({ client: p.id, on: "1", ...(switchMonthly.source ? { source: switchMonthly.source } : {}), confirm: "1" })}`, { method: "POST" }));
        if (!res.ok || !body?.ok) throw new Error(`Research switch: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
        sw = { dryRun: !!body.dryRun, wrote: !!body.wrote, on: body.switch?.on ?? false, source: body.source ?? body.switch?.source ?? null, sites: body.domains ?? null, monthlyCost: body.monthly ?? null, note: body.note ?? (body.wrote ? (switchMonthly.on ? "The monthly read is on." : "The monthly read is off.") : "Nothing changed.") };
        if (body.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, spends: false, summary: `Switching the monthly read on would read ${body.domains} site${body.domains === 1 ? "" : "s"} once a month from ${body.source}: ${body.monthly?.label}. Nothing was changed. Say the monthly cost to the owner; pass confirm: true and the confirmToken after his yes.${confirm ? ` ${QUOTE_FIRST_NOTE}` : ""}`, switch: sw, ...tokenFields(body) });
      }
      let pulled = null;
      if (pull) pulled = await runPull(p, "authority", pull, confirm, confirmToken);
      if (pulled?.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, spends: false, summary: pulled.summary, plan: pulled.plan, ...pulled.tokens, ...(sw ? { switch: sw } : {}) });
      const r = await researchRead(`authority?client=${enc(p.id)}`);
      const series = buildSeries({ client: r.domain ?? "", competitors: r.competitors ?? [], rows: r.rows, prefer: r.switch?.source });
      const sites = series.map((s) => {
        const read = lastRead(r.reads, s.domain);
        const ch = (m) => change(s, m, 12);
        const auth = ch("authority");
        const traffic = ch("traffic");
        const refs = ch("refdomains");
        return {
          domain: s.domain,
          role: s.role,
          source: s.source,
          authorityMeasure: s.authorityLabel,
          lastRead: iso(read?.at),
          latestMonth: s.last?.month ?? null,
          now: s.last ? { authority: metricValue(s.last, "authority"), trafficPerMonth: s.last.orgTraffic ?? null, referringDomains: s.last.refdomains ?? null, keywords: s.last.orgKeywords ?? null } : null,
          changeOver12Months: s.points.length > 1 ? { since: auth.since, authority: auth.delta, trafficPerMonth: traffic.delta, referringDomains: refs.delta } : null,
          history: s.points.slice(-months).map((x) => ({ month: x.month, authority: metricValue(x, "authority"), trafficPerMonth: x.orgTraffic ?? null, referringDomains: x.refdomains ?? null, keywords: x.orgKeywords ?? null })),
        };
      });
      const none = !sites.some((s) => s.history.length);
      return json({
        project: projectRef(p),
        month: r.thisMonth,
        ...(sw ? { switchChange: sw } : {}),
        ...(pulled ? { pulled: { summary: pulled.summary, ...(pulled.result ? { reads: pulled.result.reads, spent: pulled.result.spent, ...(pulled.result.stopped ? { stopped: pulled.result.stopped } : {}) } : {}), ...(pulled.still ? { still: pulled.still } : {}) } } : {}),
        monthlySwitch: { on: !!r.switch?.on, source: r.switch?.source ?? null, since: iso(r.switch?.since), sites: r.switch?.domains ?? null, monthlyCost: r.switch?.monthly ?? null },
        sites,
        ...(none ? { note: "Nothing is stored yet for this client. pull: { source } gives the price of a first read (nothing is bought without confirm: true)." } : {}),
        scaleNote: "Domain Rating (Ahrefs) and DataForSEO rank are different scales; each site shows the one it has. Traffic is an estimate.",
      });
    }),
  );

  // --- broken_backlinks --------------------------------------------------------------------------------------------------------
  server.registerTool(
    "broken_backlinks",
    {
      title: "Links to dead pages (reclaim)",
      description:
        "Links from other sites to the client's pages that now answer 404 or 410, from the newest stored read (Ahrefs broken-backlinks or DataForSEO Backlinks, filtered to broken targets): the linking page, the dead URL, its anchor, the linking site's strength (Ahrefs DR; none on DataForSEO), when it was first seen, and `suggestion`: the live page to redirect it to, chosen from the site inventory (list_site_pages) by the words in the dead URL's slug (`weak: true` means no page shares a word and the home page is offered). Read-only over what is stored. `pull: { source }` reads now: it SPENDS (DataForSEO about $0.024 + $0.000036 a row; Ahrefs about 6 units a row, at least 50) and without `confirm: true` it only returns the price. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought. `queue: true` files the rows in Backlinks → Action queue as 'reclaim' items (to do), with the redirect page and a note; a link already queued is left alone; dryRun first. Nothing is redirected, changed or deleted: a person makes the redirect.",
      inputSchema: {
        project: PROJECT,
        minDr: z.number().min(0).max(100).optional().describe("Only links from sites at least this strong (Ahrefs DR)."),
        limit: z.number().int().min(1).max(500).optional().describe("Rows to list or queue (default 100, strongest first)."),
        pull: PULL.optional(),
        confirm: CONFIRM,
        confirmToken: CONFIRM_TOKEN,
        queue: z.boolean().optional().describe("File the listed rows in the Action queue as reclaim items. Use dryRun: true first."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, minDr, limit = 100, pull, confirm, confirmToken, queue, dryRun }) => {
      const p = await resolveProject(project);
      let pulled = null;
      if (pull) pulled = await runPull(p, "broken", pull, confirm, confirmToken);
      if (pulled?.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, spends: false, summary: pulled.summary, plan: pulled.plan, ...pulled.tokens });
      const r = await researchRead(`broken?client=${enc(p.id)}`);
      const rows = r.rows.filter((x) => minDr == null || (x.dr ?? 0) >= minDr).slice(0, limit);
      const shown = rows.map((x) => ({
        linkingPage: x.urlFrom,
        linkingSite: x.domainFrom,
        deadUrl: x.urlTo,
        status: x.status,
        anchor: x.anchor,
        linkingSiteDr: x.dr,
        firstSeen: x.firstSeen,
        linksToThisDeadUrl: x.sameDead,
        redirectTo: x.suggestion ? { url: x.suggestion.url, kind: x.suggestion.kind, weak: x.suggestion.weak, reason: x.suggestion.reason } : null,
      }));
      let queued = null;
      if (queue) {
        const out = await writeTables(
          ["linkAction"],
          (t) => {
            const { now } = clock();
            const ops = [];
            const result = [];
            const seen = new Set();
            for (const x of rows) {
              const key = canonicalUrlKey(x.urlFrom);
              const target = canonicalUrlKey(x.urlTo);
              if (!key || !target) {
                result.push({ link: x.urlFrom, result: "not a URL we can key: skipped" });
                continue;
              }
              if (seen.has(key)) continue;
              seen.add(key);
              const cur = (t.linkAction || []).find((a) => a.projectId === p.id && a.subjectKind === "link" && a.subjectKey === key);
              if (cur && cur.kind !== "reclaim") {
                result.push({ link: x.urlFrom, result: `already in the queue as ${cur.kind}` });
                continue;
              }
              if (cur && cur.status !== "dismissed") {
                result.push({ link: x.urlFrom, result: `already queued (${cur.status})` });
                continue;
              }
              const note = reclaimNote(x);
              if (cur) {
                ops.push({ op: "put", table: "linkAction", row: { ...cur, status: "todo", targetUrlKey: target, ...(x.suggestion ? { redirectTo: x.suggestion.url } : {}), notes: note, updatedAt: now, updatedBy: CLAUDE } });
                result.push({ link: x.urlFrom, result: "put back in the queue" });
                continue;
              }
              ops.push({
                op: "insert",
                table: "linkAction",
                row: { id: `la|claude|${p.id}|link|${key}`, projectId: p.id, kind: "reclaim", subjectKind: "link", subjectKey: key, subjectUrl: x.urlFrom, targetUrlKey: target, ...(x.suggestion ? { redirectTo: x.suggestion.url } : {}), status: "todo", notes: note, createdAt: now, updatedAt: now, createdBy: CLAUDE, updatedBy: CLAUDE },
              });
              result.push({ link: x.urlFrom, deadUrl: x.urlTo, redirectTo: x.suggestion?.url ?? null, result: "queued" });
            }
            return { ops, result };
          },
          { dryRun },
        );
        const n = out.result.filter((x) => x.result === "queued" || x.result === "put back in the queue").length;
        queued = { ...writeReport(n ? `${dryRun ? "Would queue" : "Queued"} ${n} link${n === 1 ? "" : "s"} as reclaim (to do).` : "Nothing to queue: every one is already in the queue.", out), links: out.result };
      }
      return json({
        project: projectRef(p),
        ...(pulled ? { pulled: { summary: pulled.summary, ...(pulled.result ? { reads: pulled.result.reads, spent: pulled.result.spent, ...(pulled.result.stopped ? { stopped: pulled.result.stopped } : {}) } : {}), ...(pulled.still ? { still: pulled.still } : {}) } } : {}),
        read: r.read ? { at: iso(r.read.at), source: r.read.source, rows: r.read.rows } : null,
        siteInventoryPages: r.pages,
        total: r.rows.length,
        returned: shown.length,
        links: shown,
        ...(queued ? { queue: queued } : {}),
        ...(r.rows.length ? {} : { note: r.read ? "The newest read found no links to dead pages." : "No broken-backlinks read is stored yet. pull: { source } gives the price (nothing is bought without confirm: true)." }),
        ...(r.pages ? {} : { inventoryNote: "The client's site inventory is empty, so no redirect page can be suggested: run_site_inventory first." }),
      });
    }),
  );
}
