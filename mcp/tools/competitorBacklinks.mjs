// Competitors' backlinks against the client's (docs/COMPETITOR-PLAN.md, Phase 2). All READ-ONLY.
//   competitor_backlinks   per competitor: referring domains, links, dofollow share, imports; and one competitor's
//                          top referring domains.
//   link_gap               sites linking to N+ competitors and not to the client (the outreach / paid-PR shortlist).
//   anchor_compare         the client's anchor mix against each competitor's, by the same rules as anchor_report.
// Competitors' links are imported in the app (Backlinks → Import → "Whose links are these?") into the server's
// market store; they are never mixed into the client's own backlinks.
import { z } from "zod";
import { json } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteOf, tokenFields } from "../paidConfirm.mjs";
import { readTables } from "../vaultWrite.mjs";
import { SPAM_REASON_LABEL, competitorSpamReasons } from "../../src/lib/spam/engine.ts";
import { rankingPageOf, whatItTakes } from "../../src/lib/market/whatItTakes.ts";
import { competitorClassifier } from "../../src/lib/market/competitorAnchors.ts";
import { positionOf } from "../../src/lib/rank/competitors.ts";
import { mapsPositionOf } from "../../src/lib/market/competitorsView.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { clientDomainSet, linkGap } from "../../src/lib/market/linkGap.ts";
import { guardPayload } from "../../server/lmGuard.mjs";
import { backlinkGap } from "../../src/lib/market/backlinkGap.ts";
import { internalSide } from "../../src/lib/market/internalLinks.ts";
import { lenientUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { buildClientIndex, gapRowPages, homeUrlOf, pathOfUrl } from "../../src/lib/backlinks/matchPage.ts";

async function market(pathAndQuery) {
  const res = await authedFetch(`/api/market/backlinks/${pathAndQuery}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Market store: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
  return body;
}

/** How long a pull_competitor_backlinks call waits for a background (Mangools) pull before answering "running". */
const MANGOOLS_WAIT_MS = 50_000;
const POLL_MS = 3000;

/** A background pull's state, waiting up to `waitMs` for it to finish: the finished result in the same shape as the other sources', or `running` with progress. */
async function mangoolsJobState(jobId, waitMs = 0) {
  const started = Date.now();
  for (;;) {
    const { job, result } = await market(`pull-status?job=${encodeURIComponent(jobId)}`);
    if (job.state !== "running") return { jobId, state: job.state, ...(result ?? {}), ...(result?.ok ? { next: "See competitor_backlinks, link_gap and anchor_compare." } : {}) };
    if (Date.now() - started >= waitMs) return { jobId, running: true, state: "running", progress: `page ${Math.min(job.pages + 1, job.expectedPages)} of up to ${job.expectedPages}, ${job.rows} links so far`, next: "Call pull_competitor_backlinks again with this jobId to read the result. Nothing more is spent by asking." };
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, waitMs - (Date.now() - started)))));
  }
}

const NO_DATA = "No competitor links imported for this client yet. In RankLens → Backlinks → Import backlinks, drop a competitor's Ahrefs / Semrush / Mangools export and choose \"Whose links are these?\" → the competitor.";

/** "naplesautoarmour.com": its own name in an anchor ("Naples Auto Armour", the domain) counts as branded for it. */
function brandOf(domain) {
  const label = domain.replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]/gi, "").toLowerCase();
  return (text) => {
    const t = String(text ?? "").toLowerCase();
    return t.includes(domain) || (label.length >= 4 && t.replace(/[^a-z0-9]/g, "").includes(label));
  };
}

/**
 * Why each competitor referring domain is spam (lib/spam/engine.ts): the operator's global flags, this client's
 * toxic verdicts and Ahrefs' marks on its own links, plus the competitor data's own signals.
 */
export async function spamReasons(exp, mine, domains) {
  const { tables } = await readTables(["domainFlag"]);
  const flags = new Map((tables.domainFlag || []).map((f) => [String(f.id).toLowerCase(), f.flag]));
  const toxic = (exp.linkVerdicts || []).filter((v) => v.subjectKind === "domain" && v.verdict === "toxic").map((v) => String(v.subjectKey).toLowerCase());
  const ahrefsSpam = [...new Set(mine.links.filter((l) => l.isSpam).map((l) => l.sourceDomainKey))];
  return competitorSpamReasons(domains, { flags, toxic, ahrefsSpam });
}
const spamSummary = (reasons) => {
  const by = {};
  for (const r of reasons.values()) by[SPAM_REASON_LABEL[r]] = (by[SPAM_REASON_LABEL[r]] ?? 0) + 1;
  return { hidden: reasons.size, byReason: by };
};
const INCLUDE_SPAM = z.boolean().optional().describe("Include referring domains judged spam (default false: hidden, as in the app's Compare tab). Marking spam / not spam is the app's (Spam tab, or Compare's link gap).");

/**
 * What it takes for one keyword: the whole computation behind the MCP tool and the /api/v1 read API, one function so
 * both answer the same ("RankLens is the one place that computes links needed"). `h` supplies the project's export
 * (resolveExp) and the app's backlink reading (quarantinedLinks, anchorClassifier).
 * @returns {Promise<object>} the result object (JSON-ready)
 */
export async function computeWhatItTakes(h, project, keyword) {
  const p = await h.resolveExp(project);
  const id = p.project.id;
  const { tables } = await readTables(["trackedKeyword"]);
  const k = (tables.trackedKeyword || []).find((x) => x.projectId === id && rosterKey(x.query) === rosterKey(keyword));
  if (!k) throw new Error(`"${keyword}" is not tracked for ${p.project.name}.`);
  if (!(k.competitors ?? []).length) throw new Error(`No competitors chosen for "${keyword}": suggest_competitors, then set_keyword_competitors.`);
  // A store that can't answer (503 while it starts) is an error, never "no check yet — run a paid check".
  const latestRes = await authedFetch(`/api/market/latest?client=${encodeURIComponent(id)}&items=100`);
  const latestBody = await latestRes.json().catch(() => null);
  if (!latestRes.ok || !latestBody?.ok) throw new Error(`The Google checks could not be read (market store: HTTP ${latestRes.status}${latestBody?.message ? ` — ${latestBody.message}` : ""}). Try again in a minute.`);
  const latest = latestBody.checks ?? [];
  const check = latest.filter((c) => c.keyword === rosterKey(keyword)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
  if (!check) throw new Error(`"${keyword}" has no Google check yet (run_serp_check, or switch its schedule on).`);
  // The map pack's latest check for the keyword, when the client tracks it: its positions count too.
  const mapsRes = await authedFetch(`/api/market/latest?client=${encodeURIComponent(id)}&items=100&kind=maps`);
  const mapsCheck = ((await mapsRes.json().catch(() => null))?.checks ?? []).filter((c) => c.keyword === rosterKey(keyword)).sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null;
  const [mine, cls, { domains }, { competitors: summaries }] = await Promise.all([h.quarantinedLinks(p), h.anchorClassifier(p), market(`domains?client=${encodeURIComponent(id)}&limit=20000`), market(`summary?client=${encodeURIComponent(id)}`)]);
  const reasons = await spamReasons(p, mine, domains);
  const withData = new Set(summaries.map((s) => s.competitor));
  const rankingUrl = (d) => rankingPageOf(check.items, d);
  const competitors = [];
  for (const d of k.competitors.map((c) => c.domain)) {
    const raw = withData.has(d) ? (await market(`links?client=${encodeURIComponent(id)}&competitor=${encodeURIComponent(d)}`)).links : [];
    competitors.push({ domain: d, position: positionOf(check.items, d), mapsPosition: mapsCheck ? mapsPositionOf(mapsCheck.items, d) : null, page: rankingUrl(d), hasLinkData: withData.has(d), classify: competitorClassifier(d, cls.classify), links: raw.filter((l) => !reasons.has(l.sourceDomain)).map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow, firstSeen: l.firstSeen, dr: l.dr })) });
  }
  const own = projectDomain(p.project) ?? "";
  const clientLinks = mine.links.filter((l) => !l.quarantined).map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetUrlKey ? `https://${l.targetUrlKey}` : null, anchor: l.anchor, nofollow: l.nofollow, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null }));
  const r = whatItTakes({ keyword: k.query, today: new Date().toISOString().slice(0, 10), mapsChecked: !!mapsCheck, client: { domain: own, position: own ? positionOf(check.items, own) : null, mapsPosition: mapsCheck && own ? mapsPositionOf(mapsCheck.items, own, [p.project.name]) : null, page: k.pageUrl ?? (own ? rankingUrl(own) : null), hasLinkData: true, classify: cls.classify, links: clientLinks }, competitors });
  return { project: p.project.name, keyword: k.query, check: { checkedAt: new Date(check.checkedAt).toISOString(), location: check.location, device: check.device }, ...(mapsCheck ? { mapCheck: { checkedAt: new Date(mapsCheck.checkedAt).toISOString() } } : { mapCheck: null }), ...r };
}

const enc = encodeURIComponent;

/** The stored data the gap reads, through the market routes (the MCP's way). Nothing here spends. */
export function httpMarketData(id) {
  const checks = async (extra = "") => {
    const res = await authedFetch(`/api/market/latest?client=${enc(id)}&items=100${extra}`);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) throw new Error(`The Google checks could not be read (market store: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}). Try again in a minute.`);
    return body.checks ?? [];
  };
  return {
    domains: async () => (await market(`domains?client=${enc(id)}&limit=20000`)).domains,
    summaries: async () => (await market(`summary?client=${enc(id)}`)).competitors,
    links: async (competitor) => (await market(`links?client=${enc(id)}&competitor=${enc(competitor)}`)).links,
    checks,
    internal: async (keyword) => (await market(`internal?client=${enc(id)}${keyword ? `&keyword=${enc(keyword)}` : ""}`)).summary ?? null,
  };
}

/** The same reads straight from the market store (the server's way: no request to itself). */
export function storeMarketData(store, id) {
  return {
    domains: async () => store.competitorDomains(id, { limit: 20000 }),
    summaries: async () => store.competitorSummaries(id),
    links: async (competitor) => store.competitorLinks(id, competitor),
    checks: async () => store.latest(id, { items: 100 }),
    internal: async (keyword) => store.internalOf(id, { keyword: keyword || null, limit: 1 })[0] ?? null,
  };
}

const isoDay = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const NEWEST_FIRST = (a, b) => b.checkedAt - a.checkedAt;

/**
 * The competitor backlink gap (docs/COMP-GAP-PLAN.md Part B, contract §14.1): one function behind the MCP's backlink_gap and the
 * /api/v1 `competitors/compare` read, so both answer the same. Reads only what is stored; nothing is pulled or spent.
 *   keyword given:  the client's target page against each chosen competitor's ranking page (src/lib/market/backlinkGap.ts).
 *   keyword absent: the site-level gap against every competitor chosen on an active keyword, and one line per keyword.
 * `h` supplies the project's export (resolveExp) and the app's backlink reading (quarantinedLinks, anchorClassifier); `data` the stored
 * reads (default: the market routes).
 * @returns {Promise<object>} JSON-ready
 */
export async function computeBacklinkGap(h, project, { keyword, data, maxGapSites = 25 } = {}) {
  const p = await h.resolveExp(project);
  const id = p.project.id;
  const d = data ?? httpMarketData(id);
  const { tables } = await readTables(["trackedKeyword", "sitePage"]);
  const tracked = (tables.trackedKeyword || []).filter((x) => x.projectId === id && x.status === "active");
  let chosen;
  if (keyword) {
    const k = (tables.trackedKeyword || []).find((x) => x.projectId === id && rosterKey(x.query) === rosterKey(keyword));
    if (!k) throw new Error(`"${keyword}" is not tracked for ${p.project.name}.`);
    if (!(k.competitors ?? []).length) throw new Error(`No competitors chosen for "${keyword}": suggest_competitors, then set_keyword_competitors.`);
    chosen = [k];
  } else {
    chosen = tracked.filter((x) => (x.competitors ?? []).length);
    if (!chosen.length) throw new Error(`No active keyword of ${p.project.name} has competitors chosen: suggest_competitors, then set_keyword_competitors.`);
  }
  const [mine, cls, domains, summaries, checks] = await Promise.all([h.quarantinedLinks(p), h.anchorClassifier(p), d.domains(), d.summaries(), d.checks()]);
  const reasons = await spamReasons(p, mine, domains);
  const byDomain = new Map(domains.map((x) => [x.domain, x]));
  const summaryOf = new Map(summaries.map((s) => [s.competitor, s]));
  const ours = clientDomainSet(mine.domains);
  const own = projectDomain(p.project) ?? "";

  // A competitor's links as the gap reads them: every stored link with its domain's DataForSEO rank, spam marked; the domains a
  // referring-domains export knows (no URL, anchor or rel) as domain-only rows. Read once per competitor.
  const linkCache = new Map();
  const linksOf = async (dom) => {
    if (linkCache.has(dom)) return linkCache.get(dom);
    const s = summaryOf.get(dom);
    let rows = [];
    if (s) {
      const raw = s.links ? await d.links(dom) : [];
      const seen = new Set(raw.map((l) => l.sourceDomain));
      rows = raw.map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen, dr: l.dr, rank: byDomain.get(l.sourceDomain)?.rank ?? null, pageRank: l.pageRank ?? null, placement: l.placement ?? null, lost: l.lost, spam: reasons.has(l.sourceDomain) }));
      for (const x of domains) if (!seen.has(x.domain) && x.competitors.some((c) => c.domain === dom)) rows.push({ sourceDomain: x.domain, domainOnly: true, dr: x.dr, rank: x.rank ?? null, spam: reasons.has(x.domain) });
    }
    linkCache.set(dom, rows);
    return rows;
  };
  const asOfOf = (dom) => {
    const s = summaryOf.get(dom);
    return { asOf: isoDay(Math.max(0, ...(s?.imports ?? []).map((i) => i.at ?? 0))), source: [...new Set((s?.imports ?? []).map((i) => (i.source === "api" ? i.tool : "import")))].join(", ") || null };
  };
  const clientLinks = mine.links.map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetUrlKey ? `https://${l.targetUrlKey}` : null, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null, lost: l.linkLive === "lost", spam: !!l.quarantined }));
  const clientImported = Math.max(0, ...(p.backlinkImports ?? []).map((i) => i.importedAt ?? 0));
  const kinds = new Map((tables.sitePage || []).filter((s) => s.projectId === id && s.url && s.kind).map((s) => [lenientUrlKey(s.url), s.kind]));

  const sides = async (k, dom, { siteLevel = false } = {}) => {
    const check = siteLevel ? null : checks.filter((c) => c.keyword === rosterKey(k.query)).sort(NEWEST_FIRST)[0] ?? null;
    const competitors = [];
    for (const c of siteLevel ? k : k.competitors.map((x) => x.domain)) {
      const links = await linksOf(c);
      competitors.push({ domain: c, position: check ? positionOf(check.items, c) : null, page: check ? rankingPageOf(check.items, c) : null, hasLinkData: !!summaryOf.get(c), links, classify: competitorClassifier(c, cls.classify), ...asOfOf(c) });
    }
    const page = siteLevel ? null : (k.pageUrl ?? (check && own ? rankingPageOf(check.items, own) : null));
    const client = { domain: own, position: check && own ? positionOf(check.items, own) : null, page, hasLinkData: mine.links.length > 0, links: clientLinks, classify: cls.classify, kinds, asOf: isoDay(clientImported), source: "vault" };
    return { check, client, competitors };
  };
  // LinkMap's newest internal-link post that has this keyword (contract §14.2), on each side, beside the backlink numbers.
  const withInternal = async (g, keywordText) => {
    const post = await d.internal(keywordText);
    const sum = post ? { crawledAt: post.crawledAt, body: post.body } : null;
    const side = (s, who) => (keywordText ? internalSide(sum, keywordText, who, s.page) : null);
    return { ...g, client: { ...g.client, internal: side(g.client, { client: true }) }, competitors: g.competitors.map((c) => ({ ...c, internal: side(c, { domain: c.domain }) })), internalCrawledAt: sum ? new Date(sum.crawledAt).toISOString() : null };
  };

  if (keyword) {
    const k = chosen[0];
    const { check, client, competitors } = await sides(k);
    const g = await withInternal(backlinkGap({ keyword: k.query, client, competitors, ours, maxGapSites }), k.query);
    if (!check) g.notes.unshift(`"${k.query}" has no Google check yet (run_serp_check, or switch its schedule on): no ranking pages, so only whole-site numbers count.`);
    return { project: p.project.name, mode: "keyword", check: check ? { checkedAt: new Date(check.checkedAt).toISOString(), location: check.location, device: check.device } : null, ...g };
  }

  // The whole client: every competitor chosen on an active keyword, measured site-wide, and one line per keyword.
  const union = [...new Set(chosen.flatMap((k) => k.competitors.map((c) => c.domain)))];
  const site = await sides(union, null, { siteLevel: true });
  const whole = await withInternal(backlinkGap({ keyword: "(whole site)", client: site.client, competitors: site.competitors, ours, maxGapSites }), null);
  const keywords = [];
  for (const k of chosen.slice(0, 40)) {
    const { check, client, competitors } = await sides(k);
    const g = backlinkGap({ keyword: k.query, client, competitors, ours, maxGapSites: 0 });
    keywords.push({ keyword: k.query, hasCheck: !!check, page: g.client.page, position: g.client.position, competitors: g.competitors.map((c) => c.domain), basis: g.median.basis, client: { pageLinkingDomains: g.client.pageLinkingDomains, weightPage: g.client.weight.page }, median: { pageLinkingDomains: g.median.pageLinkingDomains, weightPage: g.median.weightPage }, behind: g.behind, notes: g.notes.slice(0, 3) });
  }
  return { project: p.project.name, mode: "client", competitorsChosen: union, ...whole, keywords, ...(chosen.length > 40 ? { keywordsSkipped: chosen.length - 40 } : {}) };
}

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ resolveExp: (q: string) => Promise<any>, quarantinedLinks: (exp: any) => Promise<any>, anchorClassifier: (exp: any) => Promise<any> }} h
 */
export function registerCompetitorBacklinkTools(server, h) {
  server.registerTool(
    "what_it_takes",
    {
      title: "What it takes to outrank (one keyword)",
      description:
        "Read-only. For one tracked keyword: the client's target page against the chosen competitors that rank ABOVE it in the latest Google check (real links only, spam left out): referring domains to the ranking page and the whole site, strong ones (DR 40+), dofollow, new linking sites a month, anchors by referring domain. Then how many more linking sites the page needs (the median of up to 3 competitors above, minus yours), at what pace (their pace, 2–8 a month), the anchor plan within the Link Plan's exact-match rule (≤20% of the page's referring domains from 5 of them; below that one a month), keyword anchors that worked for them, the sites to ask first (linking to their ranking pages, not to the client), and a month-by-month plan. When the client has map pack checks (set_maps_schedule), map positions count too: each site shows its organic AND map pack position, competitors above you in the map pack join the comparison (one with no organic ranking page adds a note, not page numbers), and the result says where you are in the map pack and who is above. Indicative: links are one input. To act: create_link_plan_item for the plan rows the user agrees (the app's 'Add to Link Plan' does it in one click).",
      inputSchema: { project: z.string(), keyword: z.string() },
    },
    async ({ project, keyword }) => json(await computeWhatItTakes(h, project, keyword)),
  );

  server.registerTool(
    "backlink_gap",
    {
      title: "Competitor backlink gap",
      description:
        "Read-only, nothing is pulled or spent. For one tracked keyword (`keyword`): the client's target page against each chosen competitor's ranking page, counted by referring domain, from the stored links, spam and lost links left out: linking domains (site and page), strong ones (DR 40+ or DataForSEO rank 400+), dofollow share, the anchor mix (one anchor per linking domain; RankLens's classes plus method 8.6's four), the page spread (pages with links by kind: home / service / city / blog / other, the 10 most-linked pages), and the weight (External Authority v0, `weightVersion: \"ea-v0\"`, an ESTIMATE: best link × (1 + log10 links) per domain, both sides at confirmation 0.7, with the inputs that built it). Then the median of the competitors, how far the client is behind it, and `gapSites`: the sites linking to the competitors' pages and not to the client, ranked by weight (with their share of the missing weight). `pageRank` and `placement` are shown beside the weight, not in it; null = not judged. LinkMap's internal-link summary (contract §14.2) rides along as `internal` on each side when it has been sent. Without `keyword`: the site-level gap against every competitor chosen on an active keyword, plus one line per keyword. Patterns, not proof: links are one input. To act: create_link_plan_item for sites the user picks.",
      inputSchema: { project: z.string(), keyword: z.string().optional().describe("A tracked keyword with competitors chosen. Omit for the whole client."), maxGapSites: z.number().int().min(0).max(200).optional().describe("How many gap sites to list (default 25).") },
    },
    async ({ project, keyword, maxGapSites }) => json(guardPayload(await computeBacklinkGap(h, project, { keyword, maxGapSites })).payload),
  );

  server.registerTool(
    "pull_competitor_backlinks",
    {
      title: "Pull a competitor's backlinks from an API",
      description:
        "Fetch one competitor's backlinks into RankLens from DataForSEO, Ahrefs, Semrush or Mangools (up to 20,000 rows, paged), stored apart from the client's own links and used by competitor_backlinks, link_gap and anchor_compare. SPENDS: without confirm: true it returns only the estimate (DataForSEO about $0.024 + $0.000036 a row; Ahrefs units per row, at least 50; Semrush 40 units a line; Mangools no dollars: rows from the plan's monthly Backlink rows, 500 a request, with how many are left this month) and which APIs this server has keys for. perDomain: one link per referring domain (DataForSEO/Ahrefs/Mangools) or Semrush's referring-domains report — a wider, cheaper view. Every pull goes through the server's daily spend ceiling. Agree the pull with the user first. The estimate carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is pulled. Mangools is slow by design (one request every 11 seconds, about 15 seconds for 1,000 rows) so it runs in the background on the server: this call waits up to about 50 seconds and returns the finished result, or `running: true` with a `jobId` — call again with `jobId` (no confirm needed) to read its progress and result.",
      inputSchema: {
        project: z.string(),
        competitor: z.string().describe("The competitor's domain, e.g. naplesautoarmour.com"),
        source: z.enum(["dataforseo", "ahrefs", "semrush", "mangools"]),
        perDomain: z.boolean().optional(),
        limit: z.number().int().min(1).max(20000).optional().describe("Rows to fetch (default 1000, up to 20,000: DataForSEO pages 1,000 a request, Ahrefs pages past its per-request plan cap by date; Semrush is 40 units a row, so fewer is cheaper; Mangools pages 500 a request and draws those rows from the plan's monthly Backlink rows)."),
        confirm: z.boolean().optional().describe("Must be true to actually pull (it spends)."),
        confirmToken: CONFIRM_TOKEN,
        jobId: z.string().optional().describe("A Mangools pull's jobId from an earlier call that said `running`: reads its progress and, when finished, its result. Spends nothing."),
      },
    },
    async ({ project, competitor, source, perDomain = false, limit = 1000, confirm, confirmToken, jobId }) => {
      const p = await h.resolveExp(project);
      if (jobId) return json({ project: p.project.name, ...(await mangoolsJobState(jobId)) });
      const pullWith = async (go) => {
        const qs = new URLSearchParams({ client: p.project.id, competitor, source, limit: String(limit), ...(perDomain ? { perDomain: "1" } : {}), ...(go ? { confirm: "1" } : {}) });
        const r = await authedFetch(`/api/market/backlinks/pull?${qs}`, { method: "POST", ...(go && confirmToken ? { headers: confirmHeaders(confirmToken) } : {}) });
        return { res: r, body: await r.json().catch(() => null) };
      };
      // The estimate (and, from the MCP, the server's quote) is the dry run; confirm: true without the token gets it first and spends nothing.
      let { res, body } = await pullWith(!!confirm && !!confirmToken);
      if (!body) throw new Error(`Pull: HTTP ${res.status}`);
      const quoteFirst = !!confirm && !confirmToken && !!quoteOf(body);
      // Nothing was quoted (a price of nothing): there is no token to wait for, and the confirmed call goes on.
      if (confirm && !confirmToken && !quoteOf(body)) ({ res, body } = await pullWith(true));
      if (!body) throw new Error(`Pull: HTTP ${res.status}`);
      if (!confirm || quoteFirst) return json({ project: p.project.name, dryRun: true, ...tokenFields(body), summary: `Would pull up to ${body.estimate?.rows} rows of ${competitor}'s backlinks from ${source}: ${body.estimate?.label}. Nothing was called — pass confirm: true and the confirmToken to pull.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}`, estimate: body.estimate, keysOnServer: body.sources, ...(body.pulledToday ? { pulledToday: body.pulledToday, blocked: `${body.pulledToday.message} A pull with confirm: true is refused until then.` } : {}), ...(body.pullRunning ? { pullRunning: true } : {}) });
      if (body.jobId) {
        // Mangools: a background job. Wait for it a while, so a normal 1,000-row pull answers in one call.
        const state = await mangoolsJobState(body.jobId, MANGOOLS_WAIT_MS);
        return json({ project: p.project.name, ...state, ...(body.alreadyRunning ? { note: "A pull of this competitor from Mangools was already running; this is that one." } : {}) });
      }
      if (!res.ok && !body.stopped) throw new Error(body.message || `Pull: HTTP ${res.status}`);
      return json({ project: p.project.name, ...body, ...(body.ok ? { next: "See competitor_backlinks, link_gap and anchor_compare." } : {}) });
    },
  );

  server.registerTool(
    "competitor_backlinks",
    {
      title: "Competitors' backlinks",
      description:
        "Read-only. Per competitor of a client (from imported Ahrefs / Semrush / Mangools exports in the market store): referring domains, links, dofollow share, which exports and when. With `competitor`, also that competitor's referring domains (most-linked, strongest first) with DR, anchors and target pages. The client's own numbers for comparison come from the reconciled backlinks (same as refdomain_summary). mode \"links\" lists the links themselves instead (competitor left out = all competitors combined), each link counted once across Ahrefs / Semrush / Mangools / DataForSEO with the tools that found it, its first and last seen, DR, traffic, rank, spam reason and whether the client has a link from that site; mode \"sites\" groups them by linking site. Both take the filters tool, followed, minDr, maxDr, target, newDays, lost, notToClient (the link gap), sort and a cursor to page; spam is hidden unless includeSpam is true (the answer says how many are hidden).",
      inputSchema: {
        project: z.string(),
        competitor: z.string().optional().describe('One competitor\'s domain. In mode "links" / "sites" it may be left out: every competitor of the client, combined.'),
        limit: z.number().int().min(1).max(1000).optional(),
        includeSpam: INCLUDE_SPAM,
        mode: z.enum(["summary", "links", "sites"]).optional().describe('"summary" (default): the totals per competitor. "links": the links themselves, each counted once across tools. "sites": the same grouped by linking site.'),
        tool: z.enum(["ahrefs", "semrush", "mangools", "dataforseo"]).optional().describe("links / sites: only links this tool found."),
        followed: z.boolean().optional().describe("links / sites: true = dofollow only, false = nofollow only (links with no rel are left out either way)."),
        minDr: z.number().min(0).max(100).optional(),
        maxDr: z.number().min(0).max(100).optional(),
        target: z.string().optional().describe("links / sites: the competitor page the link points to contains this text."),
        newDays: z.number().int().min(1).max(3650).optional().describe("links / sites: first seen in the last N days."),
        lost: z.boolean().optional().describe("links / sites: true = only lost links, false = no lost links."),
        notToClient: z.boolean().optional().describe("links / sites: only sites the client has no link from (the link gap)."),
        sort: z.enum(["dr", "firstSeen", "lastSeen", "anchor", "links"]).optional(),
        cursor: z.string().optional().describe("links / sites: the nextCursor of the previous page."),
      },
    },
    async ({ project, competitor, limit = 50, includeSpam = false, mode = "summary", tool, followed, minDr, maxDr, target, newDays, lost, notToClient, sort, cursor }) => {
      const p = await h.resolveExp(project);
      const id = p.project.id;
      if (mode !== "summary") {
        const qs = new URLSearchParams({ client: id, merge: "1", view: mode, limit: String(limit) });
        const set = (k, v) => v !== undefined && v !== "" && qs.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
        set("competitor", competitor);
        if (includeSpam) qs.set("includeSpam", "1");
        for (const [k, v] of Object.entries({ tool, followed, minDr, maxDr, target, newDays, lost, sort, cursor })) set(k, v);
        if (notToClient) qs.set("notToClient", "1");
        const body = await market(`links?${qs}`);
        return json({
          project: p.project.name,
          mode,
          competitor: body.competitor,
          competitors: body.competitors,
          total: body.total,
          shown: body.items.length,
          nextCursor: body.nextCursor,
          spam: includeSpam ? { included: true, inList: body.spamInList } : { hidden: body.hiddenSpam, note: "Pass includeSpam: true to list them with their reason." },
          items: body.items,
          ...(body.warnings ? { warnings: body.warnings } : {}),
          ...(body.competitors.some((c) => c.hasData) ? {} : { note: NO_DATA }),
        });
      }
      const [{ competitors: raw }, mine, { domains: all }] = await Promise.all([market(`summary?client=${encodeURIComponent(id)}`), h.quarantinedLinks(p), market(`domains?client=${encodeURIComponent(id)}&limit=20000`)]);
      const reasons = await spamReasons(p, mine, all);
      const keep = (d) => includeSpam || !reasons.has(d.domain);
      // Each competitor's numbers counted from its referring domains, without spam unless asked for.
      const competitors = raw.map((c) => {
        const rows = all.filter(keep).map((d) => d.competitors.find((x) => x.domain === c.competitor)).filter(Boolean);
        const links = rows.reduce((n, x) => n + x.links, 0);
        const followed = rows.reduce((n, x) => n + x.dofollow, 0);
        // A referring-domains export only reports counts: links yes, dofollow unknown.
        return { ...c, referringDomains: rows.length, links, dofollowShare: c.links && links ? +(followed / links).toFixed(3) : null, ...(includeSpam ? {} : { spamDomainsHidden: all.filter((d) => reasons.has(d.domain) && d.competitors.some((x) => x.domain === c.competitor)).length }) };
      });
      const clean = mine.links.filter((l) => !l.quarantined);
      const withRel = clean.filter((l) => l.nofollow !== undefined);
      const quarantinedDomains = new Set(mine.links.filter((l) => l.quarantined).map((l) => l.sourceDomainKey));
      const out = {
        project: p.project.name,
        client: { referringDomains: mine.domains.filter((d) => !quarantinedDomains.has(d.domainKey)).length, links: clean.length, dofollowShare: withRel.length ? +(withRel.filter((l) => !l.nofollow).length / withRel.length).toFixed(3) : null },
        spam: includeSpam ? { included: true } : spamSummary(reasons),
        competitors,
        ...(competitors.length ? {} : { note: NO_DATA }),
      };
      if (competitor) {
        const { domains } = await market(`domains?client=${encodeURIComponent(id)}&competitor=${encodeURIComponent(competitor)}&limit=${limit}`);
        out.referringDomains = domains.filter(keep).map((d) => {
          const c = d.competitors[0] ?? {};
          return { domain: d.domain, dr: d.dr, firstSeen: d.firstSeen, links: c.links ?? 0, dofollow: c.dofollow ?? 0, anchors: c.anchors ?? [], targets: c.targets ?? [] };
        });
      }
      return json(out);
    },
  );

  server.registerTool(
    "competitor_spam",
    {
      title: "Competitors' spam linking sites",
      description:
        "Read-only. The sites that link to a client's competitors and are judged spam, with the reason for each (the API's spam flag, a template network, an SEO-sales anchor, a throwaway or site-checker name, or the owner's own spam mark; the owner's Not spam mark keeps a site out). Per site: the reason, how many competitors it links to and how many links each, its best DR, the tools that found it. Plus how many spam sites each competitor has and a count by reason. `competitor` limits it to one; left out, every competitor of the client combined. Each link counted once across Ahrefs / Semrush / Mangools / DataForSEO. Marking a site spam or not spam is the owner's, in the app (Backlinks → Competitors → Spam).",
      inputSchema: { project: z.string(), competitor: z.string().optional(), limit: z.number().int().min(1).max(1000).optional(), cursor: z.string().optional().describe("The nextCursor of the previous page.") },
    },
    async ({ project, competitor, limit = 100, cursor }) => {
      const p = await h.resolveExp(project);
      const qs = new URLSearchParams({ client: p.project.id, merge: "1", view: "sites", spamOnly: "1", sort: "links", limit: String(limit) });
      if (competitor) qs.set("competitor", competitor);
      if (cursor) qs.set("cursor", cursor);
      const body = await market(`links?${qs}`);
      return json({
        project: p.project.name,
        competitor: body.competitor,
        competitors: body.competitors,
        total: body.total,
        shown: body.items.length,
        nextCursor: body.nextCursor,
        spamSitesByCompetitor: body.spamSitesByCompetitor,
        byReason: Object.fromEntries(Object.entries(body.spamSitesByReason ?? {}).map(([r, n]) => [SPAM_REASON_LABEL[r] ?? r, n])),
        sites: body.items.map((d) => ({ domain: d.sourceDomain, reason: d.spam.reason, why: d.spam.label, competitorsLinked: d.competitorsLinked, competitors: d.competitors, links: d.links, dr: d.bestDr, firstSeen: d.firstSeen, tools: d.tools.map((t) => t.tool), clientHasLink: d.clientHasLink })),
        ...(body.warnings ? { warnings: body.warnings } : {}),
        ...(body.competitors.some((c) => c.hasData) ? {} : { note: NO_DATA }),
      });
    },
  );

  server.registerTool(
    "link_gap",
    {
      title: "Link gap vs competitors",
      description:
        "Read-only. Sites that link to at least `min` (default 2) of a client's competitors and NOT to the client — the outreach and paid-PR shortlist. Most competitors first, then DR. Each with which competitors it links to, how many links, the anchors used and the pages it links to. Per site: `competitorPages` (each page of a competitor's site it links to, with its links and anchors and `clientMatch`: the client's own page that matches it by service and city, or the home page with home: true when none does), `competitorPagesUnknown` (a competitor whose links are a referring-domains report: no page is known, none is guessed) and `clientMatch` (the page a Plan a link aims at). The client's referring domains are its reconciled backlinks (spam-quarantined ones count as linking, so they are not suggested). To act on one: create_link_plan_item with the site as the vendor.",
      inputSchema: { project: z.string(), min: z.number().int().min(1).max(10).optional(), limit: z.number().int().min(1).max(1000).optional(), includeSpam: INCLUDE_SPAM },
    },
    async ({ project, min = 2, limit = 100, includeSpam = false }) => {
      const p = await h.resolveExp(project);
      const id = p.project.id;
      const [{ domains }, { competitors }, mine, { tables }] = await Promise.all([market(`domains?client=${encodeURIComponent(id)}&limit=20000`), market(`summary?client=${encodeURIComponent(id)}`), h.quarantinedLinks(p), readTables(["servicePage", "sitePage", "trackedKeyword"])]);
      if (!competitors.length) return json({ project: p.project.name, gap: [], note: NO_DATA });
      const ours = clientDomainSet(mine.domains);
      const reasons = await spamReasons(p, mine, domains);
      const all = linkGap(domains, ours, { min });
      const gap = includeSpam ? all : all.filter((d) => !reasons.has(d.domain));
      // The client's own pages (Services, the site inventory, the tracked keywords' target pages) to match each competitor page to one of them.
      const mine_ = (t) => (tables[t] || []).filter((x) => x.projectId === id);
      const pageIndex = buildClientIndex({ home: homeUrlOf(p.project.client, projectDomain(p.project) ?? undefined), sitePages: mine_("sitePage"), services: mine_("servicePage"), keywords: mine_("trackedKeyword") });
      const matchOf = (m) => ({ url: m.url, path: m.path, home: m.home, by: m.by, ...(m.service ? { service: m.service } : {}), ...(m.city ? { city: m.city } : {}), reason: m.reason });
      return json({
        project: p.project.name,
        competitorsImported: competitors.map((c) => c.competitor),
        min,
        total: gap.length,
        spam: includeSpam ? { included: true } : spamSummary(new Map([...reasons].filter(([d]) => all.some((x) => x.domain === d)))),
        gap: gap.slice(0, limit).map((d) => {
          const rp = gapRowPages(d.competitors, pageIndex);
          return {
            domain: d.domain,
            dr: d.dr,
            ...(d.rank != null ? { dataforseoRank: d.rank } : {}),
            firstSeen: d.firstSeen,
            linksTo: d.competitors.map(({ pages, ...c }) => c),
            // Where on each competitor's site this site links (most links first, at most 5 a competitor) and the client's page that matches each; a
            // referring-domains report has no target page, so its competitor is listed in competitorPagesUnknown, never guessed.
            competitorPages: rp.pages.map((x) => ({ competitor: x.competitor, url: x.url, path: pathOfUrl(x.url), links: x.links, anchors: x.anchors, clientMatch: matchOf(x.match) })),
            ...(rp.more ? { competitorPagesMore: rp.more } : {}),
            ...(rp.unknown.length ? { competitorPagesUnknown: rp.unknown } : {}),
            // The page Plan a link aims at: the first competitor page that matched one of the client's pages, else the home page (home: true).
            clientMatch: matchOf(rp.plan.match),
            ...(reasons.has(d.domain) ? { spam: SPAM_REASON_LABEL[reasons.get(d.domain)] } : {}),
          };
        }),
        ...(min > competitors.length ? { note: `Only ${competitors.length} competitor(s) imported: lower min or import more.` } : gap.length === 0 && min > 1 ? { note: `No site links to ${min} of the ${competitors.length} competitors and not to the client. Try min: 1 for sites that link to any one of them.` } : {}),
      });
    },
  );

  server.registerTool(
    "anchor_compare",
    {
      title: "Anchor mix: client vs competitors",
      description:
        "Read-only. The client's anchor mix (share of links that are branded / naked URL / exact / partial / generic / empty / other) against each competitor's, classified the same way as anchor_report: exact and partial use the CLIENT's keywords (so they mean 'an anchor for a search the client wants'); 'branded' is each site's own name. Competitors with only a referring-domains export have no anchors. Plus each competitor's top anchors.",
      inputSchema: { project: z.string(), top: z.number().int().min(1).max(50).optional(), includeSpam: INCLUDE_SPAM },
    },
    async ({ project, top = 10, includeSpam = false }) => {
      const p = await h.resolveExp(project);
      const id = p.project.id;
      const [{ competitors }, mine, cls, { domains: all }] = await Promise.all([market(`summary?client=${encodeURIComponent(id)}`), h.quarantinedLinks(p), h.anchorClassifier(p), market(`domains?client=${encodeURIComponent(id)}&limit=20000`)]);
      const reasons = includeSpam ? new Map() : await spamReasons(p, mine, all);
      const { A, classify } = cls;
      const pctOf = (counts, total) => Object.fromEntries(A.ANCHOR_TYPES.map(({ type }) => [type, total ? +((counts[type] / total) * 100).toFixed(1) : 0]));
      const zero = () => Object.fromEntries(A.ANCHOR_TYPES.map(({ type }) => [type, 0]));
      const ourLinks = mine.links.filter((l) => !l.quarantined);
      const ourCounts = zero();
      for (const l of ourLinks) ourCounts[classify(l.anchor)]++;
      const rows = [];
      for (const c of competitors) {
        if (!c.links) {
          rows.push({ competitor: c.competitor, links: 0, note: "Only a referring-domains export: no anchors." });
          continue;
        }
        const links = (await market(`links?client=${encodeURIComponent(id)}&competitor=${encodeURIComponent(c.competitor)}`)).links.filter((l) => !reasons.has(l.sourceDomain));
        const theirs = A.makeAnchorClassifier({ isBranded: brandOf(c.competitor), keywords: [] });
        const counts = zero();
        const byAnchor = new Map();
        for (const l of links) {
          const t0 = theirs(l.anchor);
          const t = t0 === "other" ? classify(l.anchor) : t0;
          counts[t === "branded" && t0 !== "branded" ? "other" : t]++;
          const k = A.anchorKey(l.anchor) || "(no text)";
          byAnchor.set(k, (byAnchor.get(k) ?? 0) + 1);
        }
        rows.push({ competitor: c.competitor, links: links.length, mixPct: pctOf(counts, links.length), topAnchors: [...byAnchor.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([anchor, n]) => ({ anchor, links: n })) });
      }
      return json({
        project: p.project.name,
        client: { links: ourLinks.length, mixPct: pctOf(ourCounts, ourLinks.length) },
        competitors: rows,
        ...(competitors.length ? {} : { note: NO_DATA }),
      });
    },
  );
}
