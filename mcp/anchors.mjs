// ---------------------------------------------------------------------------
// Backlinks as the app sees them: reconciled, with the app's spam quarantine
// applied, and classified by anchor type with the app's own classifier.
//
// Shared by anchor_report, anchor_plan_check, list_backlinks and the
// quarantine read, so a count from one never disagrees with another.
//
// The quarantine rule is lib/backlinks/quarantine.ts's, per DOMAIN, in order:
//   1. the operator's global override (domainFlag "clean" beats all; "spam" quarantines)
//   2. their per-client verdict "toxic" on the domain (or on the link)
//   3. Ahrefs' "Is spam" on any link from the domain
// It is src/lib/spam/engine.ts's markReason (that file is pure; lib/backlinks/quarantine.ts imports the browser database), and the unit test in
// test/mcp_write_check.mjs pins it. The stricter rules (template network, SEO-sales anchor, throwaway name) only SUGGEST for your own links:
// `suggestedSpam` on a link, never hidden (src/lib/spam/own.ts).
// ---------------------------------------------------------------------------

import { reconcileBacklinks } from "./engine.mjs";
import { ensureBacklinkRows } from "./linkRows.mjs";
import { gsc, gscStoreAvailable, resolveGscClient } from "./gscSource.mjs";
import { readTables } from "./vaultWrite.mjs";
import { SPAM_REASON_LABEL, markReason } from "../src/lib/spam/engine.ts";
import { ownSpamResult } from "../src/lib/spam/own.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

export const quarantineReason = ({ flag, verdict, spamLinks }) => markReason({ flag, verdict, spamLinks });

/**
 * Reconciled links for an export-shaped project, each marked with
 * `quarantined` and `quarantineReason`.
 * @param {object} exp  export-shaped project (vaultSource splitByProject)
 */
export async function linksWithQuarantine(exp) {
  await ensureBacklinkRows(exp); // the rows live in the backlink store, not the vault (mcp/linkRows.mjs)
  const reconciled = reconcileBacklinks(exp);
  const { hasData, gscTruncated } = reconciled;
  const { tables } = await readTables(["domainFlag", "domainMetricsResult", "linkVerdict", "spamReview"]);
  // DR and traffic the app has on file for a domain (a paid Ahrefs check, or a
  // Marketplace import) fill the fields the exports left empty, by the app's
  // own rules (metricsCore.ts: exact host, newest answer, import values never
  // overwritten). Without this, a domain the app shows at DR 55 read "no DR"
  // here, and lists sorted by DR came out in a different order.
  const { fillMetricGaps, indexMetricRows } = await import("../src/lib/metricsCore.ts");
  const cache = indexMetricRows(tables.domainMetricsResult || []);
  // A domain's host in the app is its domain key (reconcile.ts: domainKeys(dk).displayHost).
  const links = fillMetricGaps(
    reconciled.links,
    cache,
    (l) => ({ host: l.sourceDomainKey, dr: l.domainRating, traffic: l.domainTraffic }),
    (l, fill) => ({
      ...l,
      ...(fill.dr ? { domainRating: fill.dr.value, domainRatingFrom: fill.dr.liveAt ? "ahrefs check" : "metrics import" } : {}),
      ...(fill.traffic ? { domainTraffic: fill.traffic.value, domainTrafficFrom: fill.traffic.liveAt ? "ahrefs check" : "metrics import" } : {}),
    }),
  );
  const domains = fillMetricGaps(
    reconciled.domains,
    cache,
    (d) => ({ host: d.domainKey, dr: d.bestDomainRating, traffic: d.domainTraffic }),
    (d, fill) => ({
      ...d,
      ...(fill.dr ? { bestDomainRating: fill.dr.value, domainRatingFrom: fill.dr.liveAt ? "ahrefs check" : "metrics import" } : {}),
      ...(fill.traffic ? { domainTraffic: fill.traffic.value, domainTrafficFrom: fill.traffic.liveAt ? "ahrefs check" : "metrics import" } : {}),
    }),
  );
  // A row the MCP's undo wrote ("none") is no mark at all.
  const flags = new Map((tables.domainFlag || []).filter((f) => f.flag === "spam" || f.flag === "clean").map((f) => [String(f.id).toLowerCase(), f.flag]));
  // Read fresh with the flags, not from the cached snapshot: a verdict set a moment ago must show in the next read.
  const verdicts = new Map((tables.linkVerdict || []).filter((v) => v.projectId === exp.project.id).map((v) => [`${v.subjectKind}|${v.subjectKey}`, v.verdict]));
  const spamByDomain = new Map();
  for (const l of links) if (l.isSpam) spamByDomain.set(l.sourceDomainKey, (spamByDomain.get(l.sourceDomainKey) ?? 0) + 1);
  const reasonByDomain = new Map();
  const marked = links.map((l) => {
    const own = verdicts.get(`link|${l.sourceUrlKey}`);
    const verdict = own ?? verdicts.get(`domain|${l.sourceDomainKey}`);
    const reason = quarantineReason({ flag: flags.get(l.sourceDomainKey), verdict, spamLinks: spamByDomain.get(l.sourceDomainKey) });
    if (reason) reasonByDomain.set(l.sourceDomainKey, reason);
    // The operator's own verdict on the link, else the one on its site (inherited), as the app's All links shows them.
    return { ...l, verdict: verdict ?? null, verdictFrom: verdict ? (own ? "link" : "domain") : null, quarantined: !!reason, quarantineReason: reason };
  });
  // "Looks like spam": the stricter rules on your own sites, suggested only (the link stays in every list). Sites you answered Not spam
  // (spamReview) are never suggested again.
  const dismissed = (tables.spamReview || []).filter((r) => r.status === "dismissed").map((r) => String(r.id).toLowerCase());
  const { suggested } = ownSpamResult(marked, { clientDomain: projectDomain(exp.project) ?? "", flags, dismissed });
  const suggestedByDomain = new Map([...suggested].filter(([dk]) => !reasonByDomain.has(dk)));
  const withSuggestion = marked.map((l) => {
    const r = suggestedByDomain.get(l.sourceDomainKey);
    return r ? { ...l, suggestedSpam: r, suggestedSpamLabel: SPAM_REASON_LABEL[r] } : l;
  });
  const domainsMarked = domains.map((d) => ({
    ...d,
    verdict: verdicts.get(`domain|${d.domainKey}`) ?? null,
    ...(suggestedByDomain.has(d.domainKey) ? { suggestedSpam: suggestedByDomain.get(d.domainKey), suggestedSpamLabel: SPAM_REASON_LABEL[suggestedByDomain.get(d.domainKey)] } : {}),
  }));
  return { links: withSuggestion, domains: domainsMarked, hasData, gscTruncated, reasonByDomain, suggestedByDomain, flags };
}

/**
 * The app's anchor classifier for a client: brand terms, plus its non-branded
 * Search Console keywords (every stored day when the lifetime store has it,
 * else the newest snapshot) and service terms.
 */
export async function anchorClassifier(exp) {
  const A = await import("../src/lib/backlinks/anchors.ts");
  const { makeBrandMatcher, deriveBrandTerms } = await import("../src/lib/engine/enrich.ts");
  const pr = exp.project;
  // As the app's rulesFor: a list the user emptied stays empty; only a client that never had one gets terms from its name.
  const brandTerms = pr.brandTerms !== undefined ? pr.brandTerms : deriveBrandTerms(pr.name, pr.client);
  const isBranded = makeBrandMatcher(brandTerms);
  let queries = [];
  let keywordFrom = "none";
  const c = (await gscStoreAvailable()) ? await resolveGscClient(pr.id).catch(() => null) : null;
  if (c?.stored?.firstDay) {
    queries = (await gsc.queries(c, c.stored.firstDay, c.stored.lastDay, { limit: 50000 })).rows;
    keywordFrom = `lifetime store ${c.stored.firstDay} → ${c.stored.lastDay}`;
  } else if (exp.snapshots?.length) {
    const sortKey = (s) => (s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt || 0);
    const snapId = [...exp.snapshots].sort((a, b) => sortKey(b) - sortKey(a))[0]?.id;
    queries = exp.queryRows.filter((r) => r.snapshotId === snapId);
    keywordFrom = "newest snapshot";
  }
  const keywords = A.keywordsForAnchors(queries, isBranded, pr.serviceTerms ?? []);
  return { A, classify: A.makeAnchorClassifier({ isBranded, keywords, cities: pr.cities ?? [] }), brandTerms, keywordFrom, keywords };
}
