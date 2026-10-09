// Site health and money (docs/MCP-PARITY-PLAN.md §3, §4).
//   site_integrity  READ. The hacked-site alarm of Today's Focus: queries and pages Google sends traffic to on words that have nothing
//                   to do with the business. Free: it reads Search Console data already stored. Fleet mode lists only clients flagged.
//   spend_status    READ. Today's provider spend against the daily ceilings, and which provider keys are set (true/false only).
// site_integrity judges the way src/lib/integrity/check.ts does (same word lists, same thresholds), on the Search Console store
// instead of the browser's snapshot: the app reads IndexedDB, which the MCP cannot.
import { z } from "zod";
import { classifyQuery, familyOf, tokens } from "../../src/lib/integrity/classify.ts";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { excludedQueriesFor, excluderFor, gsc, gscClients, gscStoreAvailable } from "../gscSource.mjs";

// --- thresholds: the same numbers as src/lib/integrity/check.ts ----------------------------------
const CLUSTER_MIN_IMPRESSIONS = 100;
const CLUSTER_MIN_QUERIES = 3;
const CLUSTER_MIN_SHARE = 0.5;
const EVIDENCE_CAP = 12;
const SPAM_MIN_IMPRESSIONS = 25;
const SPAM_MIN_QUERIES = 3;
const FOREIGN_SHARE = 0.25;
const FOREIGN_MIN_IMPRESSIONS = 500;
const FOREIGN_MIN_QUERIES = 20;

const STATES = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut", DE: "delaware", DC: "district of columbia",
  FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa", KS: "kansas", KY: "kentucky", LA: "louisiana",
  ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska",
  NV: "nevada", NH: "new hampshire", NJ: "new jersey", NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota", OH: "ohio",
  OK: "oklahoma", OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota", TN: "tennessee", TX: "texas",
  UT: "utah", VT: "vermont", VA: "virginia", WA: "washington", WV: "west virginia", WI: "wisconsin", WY: "wyoming",
};

const DAY = 86_400_000;
const dayOf = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY);
const fromDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);

/** Everything the record says this business is about, as words (src/lib/integrity/check.ts knownVocabulary, off the vault tables). */
function vocabularyOf(p, services, pages, brands) {
  const out = new Set();
  const add = (s) => {
    if (s) for (const t of tokens(s)) out.add(t);
  };
  add(p.name);
  add(p.client);
  const f = p.business;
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
    for (const t of s.tiers ?? []) {
      add(t.name);
      add(t.notes);
    }
    add(s.notes);
  }
  const referenced = new Set();
  for (const s of services) for (const b of s.brands ?? []) referenced.add(String(b).toLowerCase());
  for (const b of brands) if (referenced.has(String(b.name).toLowerCase())) add(b.name);
  // The places the client writes about: its curated cities and its Local grid's places, and the state.
  for (const c of p.cities ?? []) add(c);
  for (const pl of p.localPlaces ?? []) {
    add(pl.name);
    add(pl.region);
  }
  const region = String(f?.addressRegion ?? "").trim();
  add(STATES[region.toUpperCase()] ?? region);
  // The site's own paths (a path that names a spam vertical teaches nothing, not even its other words).
  for (const pg of pages) {
    try {
      const pt = tokens(decodeURIComponent(new URL(pg.url).pathname).replace(/[-_/]+/g, " "));
      if (pt.some((t) => familyOf(t))) continue;
      for (const t of pt) out.add(t);
    } catch {
      /* a URL that cannot be parsed teaches nothing */
    }
  }
  return out;
}

/** A page URL as a comparable key: host without www, path without a trailing slash, no query or fragment. */
function urlKey(u) {
  try {
    const x = new URL(u);
    return `${x.hostname.toLowerCase().replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** The cheap gate: queries only (src/lib/integrity/check.ts scanQueriesForSpam). */
function gateOf(queries, vocab) {
  const hits = [];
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
  const cluster = foreignQueries >= FOREIGN_MIN_QUERIES && foreignImpressions >= FOREIGN_MIN_IMPRESSIONS && totalImpressions > 0 && foreignImpressions / totalImpressions >= FOREIGN_SHARE;
  return { hits, impressions, foreignQueries, foreignImpressions, totalImpressions, queriesSeen: queries.length, alarm: named || cluster, unnamedCluster: !named && cluster };
}

/** Which pages serve it (src/lib/integrity/check.ts checkSiteIntegrity, page-level part). */
function flaggedPages(rows, vocab, listed) {
  const byPage = new Map();
  for (const r of rows) {
    if (!r.page) continue;
    let acc = byPage.get(r.page);
    if (!acc) {
      acc = { page: r.page, impressions: 0, clicks: 0, foreignImpressions: 0, foreignQueries: 0, familyImpressions: 0, evidence: [] };
      byPage.set(r.page, acc);
    }
    acc.impressions += r.impressions;
    acc.clicks += r.clicks;
    const { foreign, family } = classifyQuery(r.query, vocab);
    if (!foreign) continue;
    acc.foreignImpressions += r.impressions;
    acc.foreignQueries += 1;
    if (family) acc.familyImpressions += r.impressions;
    acc.evidence.push({ query: r.query, impressions: r.impressions, clicks: r.clicks, family });
  }
  const out = [];
  for (const acc of byPage.values()) {
    const share = acc.impressions > 0 ? acc.foreignImpressions / acc.impressions : 0;
    const named = acc.familyImpressions > 0;
    const cluster = acc.foreignImpressions >= CLUSTER_MIN_IMPRESSIONS && acc.foreignQueries >= CLUSTER_MIN_QUERIES && share >= CLUSTER_MIN_SHARE;
    if (!named && !cluster) continue;
    const key = urlKey(acc.page);
    const inSitemap = listed && key ? listed.has(key) : undefined;
    acc.evidence.sort((a, b) => Number(!!b.family) - Number(!!a.family) || b.impressions - a.impressions);
    out.push({
      page: acc.page,
      severity: named ? "alarm" : "warning",
      why: named
        ? `Ranking for ${acc.evidence.find((e) => e.family)?.family} terms that appear in no service, city or brand on this client's record${inSitemap === false ? ", on a page this site's own sitemap does not list" : ""}.`
        : `${Math.round(share * 100)}% of this page's impressions arrive on ${acc.foreignQueries} queries unrelated to anything this business sells.`,
      impressions: acc.impressions,
      clicks: acc.clicks,
      foreignImpressions: acc.foreignImpressions,
      sharePct: Math.round(share * 100),
      ...(inSitemap === undefined ? {} : { inSitemap }),
      queries: acc.evidence.slice(0, EVIDENCE_CAP),
      queriesTotal: acc.evidence.length,
    });
  }
  out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "alarm" ? -1 : 1) || b.foreignImpressions - a.foreignImpressions);
  return out;
}

async function checkOne(p, c, tables, window) {
  const end = window.end ?? c.stored?.lastDay;
  const start = window.start ?? (end ? fromDay(dayOf(end) - 27) : undefined);
  const ex = excluderFor(c);
  const [res, hidden] = await Promise.all([gsc.queries(c, start, end, { limit: 50000, order: "impressions" }), ex ? excludedQueriesFor(c, start, end) : new Set()]);
  const queries = (res.rows ?? []).filter((r) => !hidden.has(r.query));
  const services = tables.servicePage.filter((s) => s.projectId === p.id);
  const pages = tables.sitePage.filter((s) => s.projectId === p.id);
  const vocab = vocabularyOf(p, services, pages, tables.brand);
  const gate = gateOf(queries, vocab);
  const range = `${res.range.start} → ${res.range.end}`;
  const base = { project: projectRef(p), range, queriesSeen: gate.queriesSeen, vocabularyTerms: vocab.size, impressionsSeen: gate.totalImpressions };
  if (!gate.alarm) return { ...base, flagged: false };
  // Something to explain: find the pages (the larger read, only for a client that raised the alarm).
  let pagesOut = [];
  let coverage = "site-level";
  try {
    const qp = await gsc.queryPages(c, start, end, { limit: 200000 });
    const rows = (qp.rows ?? []).filter((r) => !(ex && ex(r.page)));
    if (rows.length) {
      coverage = "page-level";
      const listed = pages.length ? new Set(pages.map((x) => urlKey(x.url)).filter(Boolean)) : null;
      pagesOut = flaggedPages(rows, vocab, listed);
    }
  } catch {
    /* the alarm stands without the pages */
  }
  const families = [...new Set(gate.hits.map((h) => h.family).filter(Boolean))];
  return {
    ...base,
    flagged: true,
    severity: "alarm",
    headline: gate.unnamedCluster
      ? `Most of this site's traffic is on words it has nothing to do with: ${gate.foreignQueries} queries, ${gate.foreignImpressions} impressions (${Math.round((gate.foreignImpressions / Math.max(1, gate.totalImpressions)) * 100)}% of everything).`
      : `This site is ranking for ${families.join(", ")} terms: ${gate.hits.length} queries, ${gate.impressions} impressions, on words that appear in no service, city or brand on the client's record.`,
    kind: gate.unnamedCluster ? "unknown-vocabulary cluster" : "named spam",
    families,
    spamQueries: gate.hits.slice(0, 15),
    spamImpressions: gate.impressions,
    foreignImpressions: gate.foreignImpressions,
    foreignSharePct: Math.round((gate.foreignImpressions / Math.max(1, gate.totalImpressions)) * 100),
    coverage,
    pages: pagesOut.slice(0, 10),
    pagesFlagged: pagesOut.length,
    meaning: "Not proof by itself. It is what an injected-spam compromise looks like in Search Console: check the pages listed, view their source as Googlebot, and look for pages missing from the sitemap.",
  };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]).catch((e) => ({ error: String(e?.message || e) }));
      }
    }),
  );
  return out;
}

// --- spend ------------------------------------------------------------------------------------

/** Today's spend against the ceilings, and which provider keys exist (booleans only). Used by the run-now tools too. */
export async function spendSnapshot() {
  const [sp, pr] = await Promise.all([authedFetch("/api/spend"), authedFetch("/api/providers")]);
  if (!sp.ok) throw new Error(`/api/spend answered HTTP ${sp.status}.`);
  const s = await sp.json();
  const k = pr.ok ? await pr.json() : {};
  const left = (max, used) => Math.max(0, +(max - used).toFixed(4));
  return {
    day: s.day,
    resets: "midnight UTC",
    dataforseo: { keySet: !!k.dataforseo, usedUsd: +s.dataforseoUsd.toFixed(4), ceilingUsd: s.maxUsd, leftUsd: left(s.maxUsd, s.dataforseoUsd) },
    ahrefs: { keySet: !!k.ahrefs, usedUnits: s.ahrefsUnits, ceilingUnits: s.maxUnits, leftUnits: left(s.maxUnits, s.ahrefsUnits) },
    ai: { usedUsd: +s.aiUsd.toFixed(4), ceilingUsd: s.maxAi, leftUsd: left(s.maxAi, s.aiUsd), note: "AI-visibility runs also count inside the DataForSEO total." },
    serper: { keySet: !!k.serper },
    linkdetective: { keySet: !!k.linkdetective },
    googleSearchConsole: { oauthClientConfigured: !!k.gsc },
  };
}

export function registerHealthTools(server) {
  server.registerTool(
    "site_integrity",
    {
      title: "Is a client's site serving spam? (hacked-site check)",
      description:
        "Read-only, free. The alarm on Today's Focus: Google is sending a client's site traffic for words that have nothing to do with the business (gambling, pharma, adult, or a large unexplained cluster), which is what an injected-spam compromise looks like in Search Console. Judged exactly as the app does (same word lists and thresholds) on the last 28 days of stored Search Console data, against the client's record: name, business facts, services, brands, cities and its site pages. With no project: every client with Search Console data, and ONLY the flagged ones are listed, each with the queries that triggered it and the pages serving them (page-level when the keyword-by-page data is stored); clients that could not be checked are listed apart, because silence is not 'clean'. With a project: that client's full result, clean or not. A flag is not proof: check the pages.",
      inputSchema: {
        project: PROJECT.optional().describe("One client (always returns its result); omit to check every client and list only the flagged."),
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Default: 28 days before end."),
        end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Default: the last day with data."),
      },
    },
    guarded(async ({ project, start, end }) => {
      if (!(await gscStoreAvailable())) throw new Error("The Search Console store is not available on the server, so there is nothing to check.");
      const [clients, tables] = await Promise.all([gscClients(), readTables(["project", "servicePage", "sitePage", "brand"]).then((r) => r.tables)]);
      // The client records as saved just now (the cached project list can be 30 s old).
      const projects = tables.project;
      const rowOf = (c) => projects.find((x) => x.id === c.projectId);
      const window = { start, end };
      if (project) {
        const resolved = await resolveProject(project);
        const p = projects.find((x) => x.id === resolved.id) ?? resolved;
        const c = clients.find((x) => x.projectId === p.id);
        if (!c?.gscProperty) throw new Error(`${p.name} has no Search Console property (only the user connects it), so there is no data to check.`);
        if (!c.stored?.daysWithData) throw new Error(`${p.name} has no Search Console data stored yet.`);
        return json({ source: "Search Console store + the client's record", ...(await checkOne(p, c, tables, window)) });
      }
      const live = clients.filter((c) => !rowOf(c)?.trashedAt);
      const checkable = live.filter((c) => c.gscProperty && c.stored?.daysWithData);
      const results = await pool(checkable, 4, (c) => checkOne(rowOf(c) ?? { id: c.projectId, name: c.name }, c, tables, window));
      const flagged = [];
      const failed = [];
      results.forEach((r, i) => {
        if (r.error) failed.push({ project: checkable[i].name, why: r.error });
        else if (r.flagged) flagged.push(r);
      });
      flagged.sort((a, b) => b.spamImpressions + b.foreignImpressions - (a.spamImpressions + a.foreignImpressions));
      const couldNot = [
        ...live.filter((c) => !c.gscProperty).map((c) => ({ project: c.name, why: "no Search Console property (the user connects it)" })),
        ...live.filter((c) => c.gscProperty && !c.stored?.daysWithData).map((c) => ({ project: c.name, why: "no Search Console data stored yet" })),
        ...failed,
      ];
      return json({
        source: "Search Console store + each client's record, read now",
        clientsChecked: checkable.length - failed.length,
        flaggedCount: flagged.length,
        flagged,
        ...(couldNot.length ? { couldNotCheck: couldNot, note: "A client in couldNotCheck is not known to be clean." } : {}),
      });
    }),
  );

  server.registerTool(
    "spend_status",
    {
      title: "Today's provider spend and what is left",
      description:
        "Read-only. What the server's spend guard has counted today (UTC) for DataForSEO (dollars), Ahrefs (units) and AI-visibility runs (dollars, also inside the DataForSEO total), against the daily ceilings, with what is left, and which provider keys are set (true/false only: no key is ever shown). Look here before any paid run: a request is refused once used + its cost goes over a ceiling. Resets at midnight UTC.",
      inputSchema: {},
    },
    guarded(async () => json({ source: "the server's spend guard (/api/spend) and provider settings (/api/providers), read now", ...(await spendSnapshot()) })),
  );
}

