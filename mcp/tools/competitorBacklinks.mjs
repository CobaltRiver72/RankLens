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
import { readTables } from "../vaultWrite.mjs";
import { SPAM_REASON_LABEL, buildSpamContext, competitorSpamReason } from "../../src/lib/market/spam.ts";
import { whatItTakes } from "../../src/lib/market/whatItTakes.ts";
import { competitorClassifier } from "../../src/lib/market/competitorAnchors.ts";
import { positionOf } from "../../src/lib/rank/competitors.ts";
import { mapsPositionOf } from "../../src/lib/market/competitorsView.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";

async function market(pathAndQuery) {
  const res = await authedFetch(`/api/market/backlinks/${pathAndQuery}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Market store: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
  return body;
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
 * Why each competitor referring domain is spam (lib/market/spam.ts): the operator's global flags, this client's
 * toxic verdicts and Ahrefs' marks on its own links, plus the competitor data's own signals.
 */
async function spamReasons(exp, mine, domains) {
  const { tables } = await readTables(["domainFlag"]);
  const flags = new Map((tables.domainFlag || []).map((f) => [String(f.id).toLowerCase(), f.flag]));
  const toxic = (exp.linkVerdicts || []).filter((v) => v.subjectKind === "domain" && v.verdict === "toxic").map((v) => String(v.subjectKey).toLowerCase());
  const ahrefsSpam = [...new Set(mine.links.filter((l) => l.isSpam).map((l) => l.sourceDomainKey))];
  const ctx = buildSpamContext(domains, { flags, toxic, ahrefsSpam });
  const out = new Map();
  for (const d of domains) {
    const r = competitorSpamReason(d, ctx);
    if (r) out.set(d.domain, r);
  }
  return out;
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
  const rankingUrl = (d) => {
    const bare = d.replace(/^www\./, "");
    return check.items.filter((i) => i.type === "organic" && i.url && String(i.domain ?? "").replace(/^www\./, "").endsWith(bare)).sort((a, b) => (a.rankGroup ?? 99) - (b.rankGroup ?? 99))[0]?.url ?? null;
  };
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
    "pull_competitor_backlinks",
    {
      title: "Pull a competitor's backlinks from an API",
      description:
        "Fetch one competitor's backlinks into RankLens from DataForSEO, Ahrefs or Semrush (up to 20,000 rows, paged), stored apart from the client's own links and used by competitor_backlinks, link_gap and anchor_compare. SPENDS: without confirm: true it returns only the estimate (DataForSEO about $0.024 + $0.000036 a row; Ahrefs units per row, at least 50; Semrush 40 units a line) and which APIs this server has keys for. perDomain: one link per referring domain (DataForSEO/Ahrefs) or Semrush's referring-domains report — a wider, cheaper view. Every pull goes through the server's daily spend ceiling. Agree the pull with the user first.",
      inputSchema: {
        project: z.string(),
        competitor: z.string().describe("The competitor's domain, e.g. naplesautoarmour.com"),
        source: z.enum(["dataforseo", "ahrefs", "semrush"]),
        perDomain: z.boolean().optional(),
        limit: z.number().int().min(1).max(20000).optional().describe("Rows to fetch (default 1000, up to 20,000: DataForSEO pages 1,000 a request, Ahrefs pages past its per-request plan cap by date; Semrush is 40 units a row, so fewer is cheaper)."),
        confirm: z.boolean().optional().describe("Must be true to actually pull (it spends)."),
      },
    },
    async ({ project, competitor, source, perDomain = false, limit = 1000, confirm }) => {
      const p = await h.resolveExp(project);
      const qs = new URLSearchParams({ client: p.project.id, competitor, source, limit: String(limit), ...(perDomain ? { perDomain: "1" } : {}), ...(confirm ? { confirm: "1" } : {}) });
      const res = await authedFetch(`/api/market/backlinks/pull?${qs}`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!body) throw new Error(`Pull: HTTP ${res.status}`);
      if (!confirm) return json({ project: p.project.name, dryRun: true, summary: `Would pull up to ${body.estimate?.rows} rows of ${competitor}'s backlinks from ${source}: ${body.estimate?.label}. Nothing was called — pass confirm: true to pull.`, estimate: body.estimate, keysOnServer: body.sources });
      if (!res.ok && !body.stopped) throw new Error(body.message || `Pull: HTTP ${res.status}`);
      return json({ project: p.project.name, ...body, ...(body.ok ? { next: "See competitor_backlinks, link_gap and anchor_compare." } : {}) });
    },
  );

  server.registerTool(
    "competitor_backlinks",
    {
      title: "Competitors' backlinks",
      description:
        "Read-only. Per competitor of a client (from imported Ahrefs / Semrush / Mangools exports in the market store): referring domains, links, dofollow share, which exports and when. With `competitor`, also that competitor's referring domains (most-linked, strongest first) with DR, anchors and target pages. The client's own numbers for comparison come from the reconciled backlinks (same as refdomain_summary).",
      inputSchema: { project: z.string(), competitor: z.string().optional(), limit: z.number().int().min(1).max(1000).optional(), includeSpam: INCLUDE_SPAM },
    },
    async ({ project, competitor, limit = 50, includeSpam = false }) => {
      const p = await h.resolveExp(project);
      const id = p.project.id;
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
    "link_gap",
    {
      title: "Link gap vs competitors",
      description:
        "Read-only. Sites that link to at least `min` (default 2) of a client's competitors and NOT to the client — the outreach and paid-PR shortlist. Most competitors first, then DR. Each with which competitors it links to, how many links, the anchors used and the pages it links to. The client's referring domains are its reconciled backlinks (spam-quarantined ones count as linking, so they are not suggested). To act on one: create_link_plan_item with the site as the vendor.",
      inputSchema: { project: z.string(), min: z.number().int().min(1).max(10).optional(), limit: z.number().int().min(1).max(1000).optional(), includeSpam: INCLUDE_SPAM },
    },
    async ({ project, min = 2, limit = 100, includeSpam = false }) => {
      const p = await h.resolveExp(project);
      const id = p.project.id;
      const [{ domains }, { competitors }, mine] = await Promise.all([market(`domains?client=${encodeURIComponent(id)}&limit=20000`), market(`summary?client=${encodeURIComponent(id)}`), h.quarantinedLinks(p)]);
      if (!competitors.length) return json({ project: p.project.name, gap: [], note: NO_DATA });
      const ours = new Set(mine.domains.flatMap((d) => [d.domainKey, d.regDomain].filter(Boolean)));
      const reasons = await spamReasons(p, mine, domains);
      const all = domains.filter((d) => d.competitors.length >= min && !ours.has(d.domain) && !ours.has(d.domain.replace(/^www\./, "")));
      const gap = includeSpam ? all : all.filter((d) => !reasons.has(d.domain));
      return json({
        project: p.project.name,
        competitorsImported: competitors.map((c) => c.competitor),
        min,
        total: gap.length,
        spam: includeSpam ? { included: true } : spamSummary(new Map([...reasons].filter(([d]) => all.some((x) => x.domain === d)))),
        gap: gap.slice(0, limit).map((d) => ({ domain: d.domain, dr: d.dr, ...(d.rank != null ? { dataforseoRank: d.rank } : {}), firstSeen: d.firstSeen, linksTo: d.competitors, ...(reasons.has(d.domain) ? { spam: SPAM_REASON_LABEL[reasons.get(d.domain)] } : {}) })),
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
