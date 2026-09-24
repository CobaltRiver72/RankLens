// ---------------------------------------------------------------------------
// Is this client's site still serving what the client thinks it serves?
//
// Written because one of these sites was not. A WordPress install was
// compromised and two of its ordinary pages — the contact page and the about
// page — were quietly rewritten to serve gambling spam to search engines. The
// pages still looked correct to anyone who opened them in a browser. They had
// been dropped from the site's own sitemap, so nothing that reads a sitemap
// could see them. Between them they had taken over seventy thousand search
// impressions before anybody noticed, and nobody noticed by looking: it turned
// up by accident, months in, while crawling the site for something else.
//
// THE EVIDENCE WAS ALREADY IN THIS APP THE WHOLE TIME. Search Console had been
// reporting, for months, that those two pages were ranking for words like
// "arwahtoto" — words that appear nowhere on the site, in no service, in no
// city and in no brand the record knows about. Nothing looked. That is the gap
// this closes, and it is why the check is DERIVED rather than crawled: it costs
// no fetch, no API call and no key, it works on data already imported, and it
// can answer for every client at once, retroactively, for as far back as the
// snapshots go.
//
// The rule it applies is narrow on purpose. Not "this query looks odd" — a
// small business ranks for all kinds of odd things, and a detector that cries
// wolf on 35 ordinary sites will be switched off within a week and will not be
// watching on the day it matters. The rule is: GOOGLE IS SENDING THIS PAGE
// TRAFFIC FOR WORDS THAT HAVE NOTHING TO DO WITH THIS BUSINESS. Both halves are
// required. "casino window tinting" is a real query for a real shop near a real
// casino; "arwahtoto" is not a query about anything this industry sells.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { keysForUrl } from "@/lib/backlinks/canonical";
import { placesForProject } from "@/lib/schema/places";
import { classifyQuery, familyOf, tokens } from "@/lib/integrity/classify";

/** One query that should not be bringing this page traffic. */
export interface IntegrityEvidence {
  query: string;
  impressions: number;
  clicks: number;
  /** The spam vertical this query names, when it names one. */
  family?: string;
}

export interface FlaggedPage {
  /** The page URL exactly as Search Console reported it. */
  page: string;
  /** Whether the site's own sitemap lists this page. Undefined when no crawl
   *  has run, because "not in the inventory" and "there is no inventory" are
   *  different answers and only one of them is a finding. */
  inSitemap?: boolean;
  impressions: number;
  clicks: number;
  /** Impressions arriving on words unrelated to this business. */
  foreignImpressions: number;
  /** foreignImpressions / impressions, 0..1. */
  share: number;
  /** Worst first, capped — the operator needs to recognise the pattern, not
   *  read four hundred spam queries. */
  evidence: IntegrityEvidence[];
  evidenceTotal: number;
  severity: "alarm" | "warning";
  /** Said in words, because a code is not an explanation. */
  why: string;
}

/**
 * How much this check could actually see.
 *
 * NOT a detail. The keyword-by-page table is only fetched when the GSC sync is
 * set to "querypage". That IS the default in the connect dialog, so most
 * snapshots have it — but it is a dropdown the operator can change, and a CSV
 * import brings whatever the export happened to contain. Without that table
 * the check can still say WHICH WORDS the site ranks for and not which page is
 * serving them, and a clean result on half the evidence must never look like a
 * clean result on all of it. Same absent-beats-invented rule the generator runs
 * on: a check that cannot see is required to say so.
 */
export type IntegrityCoverage =
  /** queryPageRow present: findings are attributed to a page. */
  | "page-level"
  /** Only queryRow: the words are visible, the page serving them is not. */
  | "site-level"
  /** No query data at all in this snapshot. */
  | "none";

export interface IntegrityReport {
  coverage: IntegrityCoverage;
  /** Pages this run could examine: distinct pages in the keyword-by-page table
   *  at page-level coverage, and the page table's row count otherwise. */
  pagesChecked: number;
  /** Whether a sitemap crawl has ever run for this project. */
  haveInventory: boolean;
  /** How many distinct terms the check knew to be legitimate. Reported because
   *  a check run against a nearly-empty client record is mostly guessing, and
   *  the operator should be told that rather than trusting a clean result. */
  vocabulary: number;
  flagged: FlaggedPage[];
  /** Queries that name a spam vertical and mean nothing to this business, when
   *  there is no keyword-by-page data to attribute them to a page. The alarm
   *  still fires; it just cannot point at the door. */
  siteQueries: IntegrityEvidence[];
  /** Pages Search Console has traffic for that the sitemap does not list. On
   *  its own this is ordinary — archives, tag pages, attachments — so it is
   *  reported as context, not as a finding. It became a finding on the one site
   *  where it coincided with the spam. */
  unlisted: { page: string; impressions: number; clicks: number }[];
}

/**
 * Everything this business is legitimately about, in words.
 *
 * Assembled from the record AND from the site's own URLs, because the URLs are
 * free, always present, and describe the site in exactly the vocabulary its
 * queries will use. A client whose record is empty still gets a usable
 * vocabulary out of their own page paths.
 */
async function knownVocabulary(projectId: string): Promise<Set<string>> {
  // placeRef is a GLOBAL table keyed by city+region, shared between clients —
  // a city is a city. placesForProject derives which of them THIS client
  // actually writes about, from its own pages and its curated list.
  const [project, services, places, pages, brands] = await Promise.all([
    db.project.get(projectId),
    db.servicePage.where("projectId").equals(projectId).toArray(),
    placesForProject(projectId),
    db.sitePage.where("projectId").equals(projectId).toArray(),
    db.brand.toArray(),
  ]);

  const out = new Set<string>();
  const add = (s?: string) => {
    if (s) for (const t of tokens(s)) out.add(t);
  };

  add(project?.name);
  add(project?.client);
  const f = project?.business;
  add(f?.gmbName);
  add(f?.legalName);
  add(f?.description);
  add(f?.disambiguatingDescription);
  add(f?.businessKind?.replace(/-/g, " "));
  for (const n of f?.alternateNames ?? []) add(n);
  add(f?.addressLocality);
  add(f?.addressRegion);
  add(f?.streetAddress);

  for (const s of services) {
    add(s.name);
    for (const b of s.brands ?? []) add(b);
    for (const k of s.keywords ?? []) add(k);
    for (const t of s.tiers ?? []) { add(t.name); add(t.notes); }
    add(s.notes);
  }
  // Brands and places are global tables, so they are filtered to what this
  // project actually references rather than letting every brand in the
  // catalogue vouch for every client's queries.
  const referenced = new Set<string>();
  for (const s of services) for (const b of s.brands ?? []) referenced.add(b.toLowerCase());
  for (const b of brands) if (referenced.has(b.name.toLowerCase())) add(b.name);
  for (const city of places.written) add(city);
  add(places.region);

  // The site's own paths. A path like "/services/ceramic-coating-<town>/"
  // teaches this three legitimate words for nothing.
  //
  // But the sitemap can list the injected page itself — WordPress sitemap
  // plugins add injected posts automatically, and a compromised site can have
  // a Sitemap: line added to its robots.txt — and a path like
  // "/slot-gacor-hari-ini/" then taught the check that every word of the spam
  // was this business's own vocabulary, which silenced the alarm completely. A
  // path that names a spam vertical teaches nothing, not even its other words.
  for (const p of pages) {
    try {
      const pathTokens = tokens(decodeURIComponent(new URL(p.url).pathname).replace(/[-_/]+/g, " "));
      if (pathTokens.some((t) => familyOf(t))) continue;
      for (const t of pathTokens) out.add(t);
    } catch {
      /* a URL the inventory could not parse teaches nothing; skip it */
    }
  }

  return out;
}

// --- thresholds --------------------------------------------------------------

/**
 * A page needs this many impressions on unrelated words before the cluster rule
 * fires. One odd query is noise; a page quietly earning a hundred impressions
 * on words the business has never heard of is a page to go and look at.
 */
const CLUSTER_MIN_IMPRESSIONS = 100;
/** …spread over at least this many distinct queries, so a single viral oddity
 *  does not trip it. */
const CLUSTER_MIN_QUERIES = 3;
/** …and accounting for at least this share of everything the page receives. A
 *  legitimate page does not get most of its traffic from words unconnected to
 *  the business it belongs to. */
const CLUSTER_MIN_SHARE = 0.5;
/** How many example queries to carry per page. Enough to recognise the pattern. */
const EVIDENCE_CAP = 12;

// --- the check ---------------------------------------------------------------

/**
 * How much spam traffic it takes before this is worth saying out loud.
 *
 * Not zero. Without a floor a single one-impression query naming a spam word
 * raised the full red "your site is compromised" panel above the KPIs, which
 * is how a detector loses the operator's trust in its first week. A page that
 * has taken fewer than this across a whole snapshot period is either brand
 * new or not really ranking.
 */
const SPAM_MIN_IMPRESSIONS = 25;
/** …or this many distinct spam queries, which is a pattern at any volume. */
const SPAM_MIN_QUERIES = 3;

/**
 * Site-wide share of impressions arriving on words the business does not
 * recognise, past which something is worth looking at even though no word in
 * it matches the seed list.
 *
 * This is the half that catches the NEXT family. The seed list knows about
 * gambling, pharma and adult spam because those are what is being injected
 * today; an injected loan-broker or counterfeit-goods page names none of
 * those words and would otherwise be invisible. A legitimate small business
 * does not get a quarter of its impressions from vocabulary that appears in
 * none of its services, cities, brands, description or page paths.
 */
const FOREIGN_SHARE = 0.25;
const FOREIGN_MIN_IMPRESSIONS = 500;
const FOREIGN_MIN_QUERIES = 20;

export interface SpamGate {
  /** Queries that name a spam vertical and mean nothing to this business. */
  hits: IntegrityEvidence[];
  /** Their impressions. */
  impressions: number;
  /** Everything foreign, named family or not — the next-family signal. */
  foreignQueries: number;
  foreignImpressions: number;
  totalImpressions: number;
  queriesSeen: number;
  /** How many known terms this was judged against. Few terms, weak judgement. */
  vocabulary: number;
  /** Whether any of it clears the floor. The card renders on this alone. */
  alarm: boolean;
  /** Set when the alarm is the unknown-vocabulary signal rather than a named
   *  family, because those two need very different words on screen. */
  unnamedCluster: boolean;
}

/**
 * The cheap gate, safe to run unprompted on every page load.
 *
 * Reads queryRow — one row per query — rather than queryPageRow, which is the
 * largest table in the app and the one a big client's snapshot measures in
 * tens of thousands of rows. It answers "is anything wrong here at all"
 * without being able to say which page is serving it, which is the full
 * check's job and is worth paying for only once there is something to
 * attribute.
 *
 * The distinction is not an optimisation for its own sake. A detector that
 * makes the dashboard slow is a detector that gets removed.
 */
export async function scanQueriesForSpam(projectId: string, snapshotId: string): Promise<SpamGate> {
  const [queries, vocab] = await Promise.all([
    db.queryRow.where("snapshotId").equals(snapshotId).toArray(),
    knownVocabulary(projectId),
  ]);
  const hits: IntegrityEvidence[] = [];
  let impressions = 0;
  let foreignQueries = 0;
  let foreignImpressions = 0;
  let totalImpressions = 0;

  for (const q of queries) {
    totalImpressions += q.impressions;
    const { foreign, family } = classifyQuery(q.query, vocab);
    if (!foreign) continue;
    foreignQueries += 1;
    foreignImpressions += q.impressions;
    if (!family) continue;
    hits.push({ query: q.query, impressions: q.impressions, clicks: q.clicks, family });
    impressions += q.impressions;
  }
  hits.sort((a, b) => b.impressions - a.impressions);

  const named = hits.length >= SPAM_MIN_QUERIES || impressions >= SPAM_MIN_IMPRESSIONS;
  const cluster =
    foreignQueries >= FOREIGN_MIN_QUERIES &&
    foreignImpressions >= FOREIGN_MIN_IMPRESSIONS &&
    totalImpressions > 0 &&
    foreignImpressions / totalImpressions >= FOREIGN_SHARE;

  return {
    hits,
    impressions,
    foreignQueries,
    foreignImpressions,
    totalImpressions,
    queriesSeen: queries.length,
    vocabulary: vocab.size,
    alarm: named || cluster,
    unnamedCluster: !named && cluster,
  };
}

/**
 * Grade one snapshot for signs the site is serving something its owner did not
 * put there.
 *
 * Reads only. Writes nothing, fetches nothing, costs nothing, and is safe to
 * run on every snapshot of every client.
 */
export async function checkSiteIntegrity(
  projectId: string,
  snapshotId: string,
): Promise<IntegrityReport> {
  const [qp, queries, pageRows, inventory, vocab] = await Promise.all([
    db.queryPageRow.where("snapshotId").equals(snapshotId).toArray(),
    db.queryRow.where("snapshotId").equals(snapshotId).toArray(),
    db.pageRow.where("snapshotId").equals(snapshotId).toArray(),
    db.sitePage.where("projectId").equals(projectId).toArray(),
    knownVocabulary(projectId),
  ]);

  const haveInventory = inventory.length > 0;
  const listed = new Set(inventory.map((p) => p.urlKey));
  const coverage: IntegrityCoverage =
    qp.length > 0 ? "page-level" : queries.length > 0 ? "site-level" : "none";

  interface Acc {
    page: string;
    impressions: number;
    clicks: number;
    foreignImpressions: number;
    foreignQueries: number;
    familyImpressions: number;
    evidence: IntegrityEvidence[];
    evidenceTotal: number;
  }
  const byPage = new Map<string, Acc>();

  for (const r of qp) {
    if (!r.page) continue;
    let acc = byPage.get(r.page);
    if (!acc) {
      acc = {
        page: r.page,
        impressions: 0,
        clicks: 0,
        foreignImpressions: 0,
        foreignQueries: 0,
        familyImpressions: 0,
        evidence: [],
        evidenceTotal: 0,
      };
      byPage.set(r.page, acc);
    }
    acc.impressions += r.impressions;
    acc.clicks += r.clicks;

    const { foreign, family } = classifyQuery(r.query, vocab);
    if (!foreign) continue;

    acc.foreignImpressions += r.impressions;
    acc.foreignQueries += 1;
    if (family) acc.familyImpressions += r.impressions;
    acc.evidenceTotal += 1;
    acc.evidence.push({ query: r.query, impressions: r.impressions, clicks: r.clicks, family });
  }

  const flagged: FlaggedPage[] = [];
  for (const acc of byPage.values()) {
    const share = acc.impressions > 0 ? acc.foreignImpressions / acc.impressions : 0;
    const named = acc.familyImpressions > 0;
    const cluster =
      acc.foreignImpressions >= CLUSTER_MIN_IMPRESSIONS &&
      acc.foreignQueries >= CLUSTER_MIN_QUERIES &&
      share >= CLUSTER_MIN_SHARE;
    if (!named && !cluster) continue;

    const urlKey = keysForUrl(acc.page)?.urlKey;
    const inSitemap = haveInventory && urlKey ? listed.has(urlKey) : undefined;

    // Worst first: a named family beats a large unknown cluster, because the
    // first is a diagnosis and the second is only a symptom.
    acc.evidence.sort((a, b) => Number(!!b.family) - Number(!!a.family) || b.impressions - a.impressions);

    flagged.push({
      page: acc.page,
      inSitemap,
      impressions: acc.impressions,
      clicks: acc.clicks,
      foreignImpressions: acc.foreignImpressions,
      share,
      evidence: acc.evidence.slice(0, EVIDENCE_CAP),
      evidenceTotal: acc.evidenceTotal,
      severity: named ? "alarm" : "warning",
      why: named
        ? `Ranking for ${acc.evidence.find((e) => e.family)?.family} terms that appear in no service, city or brand on this client's record${
            inSitemap === false ? ", on a page this site's own sitemap does not list" : ""
          }.`
        : `${Math.round(share * 100)}% of this page's impressions arrive on ${acc.foreignQueries} queries unrelated to anything this business sells.`,
    });
  }

  flagged.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "alarm" ? -1 : 1) ||
      b.foreignImpressions - a.foreignImpressions,
  );

  // Without keyword-by-page data the words are still visible even though the
  // page is not. Only NAMED families are reported here: an unattributed
  // cluster cannot be measured as a share of anything, and reporting every
  // odd query a site ranks for is the noise that gets a check switched off.
  const siteQueries: IntegrityEvidence[] = [];
  if (coverage === "site-level") {
    for (const q of queries) {
      const { foreign, family } = classifyQuery(q.query, vocab);
      if (foreign && family)
        siteQueries.push({ query: q.query, impressions: q.impressions, clicks: q.clicks, family });
    }
    siteQueries.sort((a, b) => b.impressions - a.impressions);
  }

  // Traffic on pages the sitemap never mentions. Context, not a verdict: plenty
  // of legitimate pages are absent from a sitemap. It earns its place because
  // on the site this was written for, the compromised pages were exactly the
  // ones missing. Read from pageRow, which every sync fills, rather than from
  // the keyword-by-page table, which most do not.
  const unlisted: IntegrityReport["unlisted"] = [];
  if (haveInventory) {
    const seen = new Set<string>();
    for (const r of pageRows) {
      if (!r.page || r.impressions <= 0 || seen.has(r.page)) continue;
      const urlKey = keysForUrl(r.page)?.urlKey;
      // A URL this app cannot canonicalise cannot be checked against the
      // inventory, and calling it unlisted would be inventing a finding.
      if (!urlKey || listed.has(urlKey)) continue;
      seen.add(r.page);
      unlisted.push({ page: r.page, impressions: r.impressions, clicks: r.clicks });
    }
    unlisted.sort((a, b) => b.impressions - a.impressions);
  }

  return {
    coverage,
    pagesChecked: coverage === "page-level" ? byPage.size : pageRows.length,
    haveInventory,
    vocabulary: vocab.size,
    flagged,
    siteQueries,
    unlisted,
  };
}
