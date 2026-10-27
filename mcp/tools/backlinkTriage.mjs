// Backlink triage (docs/MCP-PARITY-PLAN.md §6): the work of deciding which links and sites are good, from Claude.
//
//   set_domain_flag / undo_domain_flag / list_domain_flags   the GLOBAL spam / not-spam mark on a referring domain (every client)
//   set_link_verdict / list_link_verdicts                    what you found on one client's link or site (that client only)
//   backlink_overview                                        tool overlap, bucket counts, "changes since the previous import"
//   injected_domains                                         sites that link to pages the client's site doesn't have (Compare tab)
//   + the filters and sorts list_backlinks / refdomain_summary take (exported here, registered in server.mjs)
//
// The mark is global, so it is the one write here that needs a decision: a dry run first, `confirm: true` to apply, the result
// lists every client the domain is in, `evidence` is required, and undo_domain_flag puts the previous mark back. Nothing is ever
// deleted (the vault's patch route cannot delete): the undo of a first mark writes flag "none", which every reader treats as no
// mark. Nothing here is a disavow, and nothing writes one.
import { z } from "zod";
import { SPAM_REASON_LABEL } from "../../src/lib/spam/engine.ts";
import { projectDomain, normalizeDomain } from "../../src/lib/projectDomain.ts";
import { canonicalUrlKey, lenientUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { injectedDomains } from "../../src/lib/backlinks/injected.ts";
import { loadFromVault } from "../vaultSource.mjs";
import { domainLookup, ensureBacklinkRows } from "../linkRows.mjs";
import { gsc, gscStoreAvailable, resolveGscClient } from "../gscSource.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, guarded, json, paginate, projectRef, writeReport } from "../toolkit.mjs";

// --- verdict names ------------------------------------------------------------------

/** What the plan and the app call each verdict → the stored value. */
const VERDICT_STORE = {
  alive: "alive",
  unclaimed: "unclaimed",
  removed: "link-removed",
  "link-removed": "link-removed",
  404: "page-gone",
  "page-gone": "page-gone",
  dead: "site-dead",
  "site-dead": "site-dead",
  toxic: "toxic",
};
const VERDICT_INPUT = z.enum(["alive", "unclaimed", "removed", "404", "dead", "toxic", "link-removed", "page-gone", "site-dead"]);
const VERDICT_MEANING = {
  alive: "checked, the link is there and fine",
  unclaimed: "a directory listing still to be claimed",
  "link-removed": "the page loads but the link is gone",
  "page-gone": "that URL is a 404",
  "site-dead": "the whole website is gone",
  toxic: "live, but not wanted: the site is quarantined as spam for THIS client",
};
const VERDICT_FILTER = z.enum(["not-reviewed", "reviewed", "alive", "unclaimed", "removed", "404", "dead", "toxic", "link-removed", "page-gone", "site-dead"]);
const TOOLS = ["gsc", "ahrefs", "semrush", "mangools", "dataforseo"];
const TOOL_ENUM = z.enum(["gsc", "ahrefs", "semrush", "mangools", "dataforseo"]);
const DAYRE = /^\d{4}-\d{2}-\d{2}$/;
const DAYSTR = z.string().regex(DAYRE, "yyyy-mm-dd");

// --- the filters list_backlinks and refdomain_summary share ----------------------------

const range = (what) => ({
  [`min${what}`]: z.number().optional(),
  [`max${what}`]: z.number().optional(),
});

/** Extra, optional filters on list_backlinks (all combine with AND). */
export const LINK_FILTER_SHAPE = {
  ...range("Dr"),
  ...range("Ur"),
  ...range("Traffic"),
  anchorContains: z.string().optional().describe("The anchor text contains this (case-insensitive)."),
  referringDomain: z.string().optional().describe("The linking site's domain contains this (case-insensitive), e.g. 'blogspot'."),
  live: z.enum(["live", "lost", "unknown"]).optional().describe("Link status: lost = every covering tool reports it gone; unknown = no crawler has it."),
  reportedLostBy: TOOL_ENUM.optional().describe("At least this tool reports the link gone (a wider set than live=lost). gsc never reports losses."),
  lostBefore: DAYSTR.optional().describe("Reported lost by some tool AND last seen on or before this day (links lost by then)."),
  firstSeenFrom: DAYSTR.optional(),
  firstSeenTo: DAYSTR.optional(),
  lastSeenFrom: DAYSTR.optional(),
  lastSeenTo: DAYSTR.optional(),
  verdict: VERDICT_FILTER.optional().describe("Your verdict on the link (or on its site, inherited). not-reviewed = nothing yet; reviewed = any."),
  indexation: z.enum(["indexed", "not-indexed", "noindex", "unverified"]).optional().describe("Verified indexation of the REFERRING page. unverified = never checked (not evidence about Google)."),
  spamFlag: z.enum(["flagged", "not-flagged", "not-assessed"]).optional().describe("Ahrefs' own 'Is spam' flag on the link (their opinion, not yours)."),
  sort: z.enum(["confidence", "dr", "ur", "traffic", "first_seen", "last_seen", "domain"]).optional().describe("Default confidence (most-confirmed first, then DR)."),
  order: z.enum(["asc", "desc"]).optional().describe("Default desc (asc for domain)."),
};

/** Extra, optional filters on refdomain_summary. */
export const DOMAIN_FILTER_SHAPE = {
  ...range("Dr"),
  ...range("Traffic"),
  ...range("Links"),
  tool: TOOL_ENUM.optional().describe("Present in that tool."),
  referringDomain: z.string().optional().describe("The domain contains this (case-insensitive)."),
  verdict: VERDICT_FILTER.optional().describe("Your verdict on the site. not-reviewed = nothing yet; reviewed = any."),
  firstSeenFrom: DAYSTR.optional(),
  firstSeenTo: DAYSTR.optional(),
  lastSeenFrom: DAYSTR.optional(),
  lastSeenTo: DAYSTR.optional(),
  sort: z.enum(["dr", "traffic", "links", "first_seen", "last_seen", "domain"]).optional().describe("Default dr."),
  order: z.enum(["asc", "desc"]).optional().describe("Default desc (asc for domain)."),
};

const day = (v) => (v ? String(v).slice(0, 10) : null);
const inRange = (v, lo, hi) => (lo === undefined || (v != null && v >= lo)) && (hi === undefined || (v != null && v <= hi));
const numIn = (v, lo, hi) => (lo === undefined || (v != null && v >= lo)) && (hi === undefined || (v != null && v <= hi));
const contains = (hay, needle) => String(hay ?? "").toLowerCase().includes(String(needle).toLowerCase());

function verdictMatches(want, have) {
  if (!want) return true;
  if (want === "not-reviewed") return !have;
  if (want === "reviewed") return !!have;
  return have === VERDICT_STORE[want];
}

export const indexationOf = (l) => (l.pageNoindex === true ? "noindex" : l.pageIndexed === true ? "indexed" : l.pageIndexed === false ? "not-indexed" : "unverified");
const spamFlagOf = (l) => (l.isSpam === true ? "flagged" : l.isSpam === false ? "not-flagged" : "not-assessed");
const toolFlags = (x) => ({ gsc: x.gsc !== undefined ? x.gsc !== "none" : !!x.inGsc, ahrefs: !!x.inAhrefs, semrush: !!x.inSemrush, mangools: !!x.inMangools, dataforseo: !!x.inDataforseo });

/** Apply the shared link filters. @returns {object[]} */
export function filterLinks(links, a) {
  let out = links;
  const f = (pred) => (out = out.filter(pred));
  if (a.minDr !== undefined || a.maxDr !== undefined) f((l) => numIn(l.domainRating, a.minDr, a.maxDr));
  if (a.minUr !== undefined || a.maxUr !== undefined) f((l) => numIn(l.urlRating, a.minUr, a.maxUr));
  if (a.minTraffic !== undefined || a.maxTraffic !== undefined) f((l) => numIn(l.domainTraffic, a.minTraffic, a.maxTraffic));
  if (a.anchorContains) f((l) => contains(l.anchor, a.anchorContains));
  if (a.referringDomain) f((l) => contains(l.sourceDomainKey, a.referringDomain));
  if (a.live) f((l) => l.linkLive === a.live);
  if (a.reportedLostBy) f((l) => (l.lostBy ?? []).includes(a.reportedLostBy));
  if (a.lostBefore) f((l) => (l.lostBy ?? []).length > 0 && day(l.lastSeen) != null && day(l.lastSeen) <= a.lostBefore);
  if (a.firstSeenFrom || a.firstSeenTo) f((l) => inRange(day(l.firstSeen), a.firstSeenFrom, a.firstSeenTo));
  if (a.lastSeenFrom || a.lastSeenTo) f((l) => inRange(day(l.lastSeen), a.lastSeenFrom, a.lastSeenTo));
  if (a.verdict) f((l) => verdictMatches(a.verdict, l.verdict));
  if (a.indexation) f((l) => indexationOf(l) === a.indexation);
  if (a.spamFlag) f((l) => spamFlagOf(l) === a.spamFlag);
  return out;
}

const cmpNum = (get, dir) => (x, y) => {
  const a = get(x);
  const b = get(y);
  if (a == null && b == null) return 0;
  if (a == null) return 1; // a missing value sorts last either way
  if (b == null) return -1;
  return dir * (a - b);
};
const cmpStr = (get, dir) => (x, y) => {
  const a = get(x);
  const b = get(y);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return dir * String(a).localeCompare(String(b));
};

/** Sort links by the chosen field; the default (confidence) is the tool's long-standing order. */
export function sortLinks(links, { sort = "confidence", order } = {}) {
  const dir = (order ?? (sort === "domain" ? "asc" : "desc")) === "asc" ? 1 : -1;
  if (sort === "confidence") {
    const rank = { confirmed: 0, "gsc-only": 1, "crawler-indexed": 2, "crawler-unverified": 3, "crawler-not-indexed": 4 };
    return [...links].sort((a, b) => (rank[a.bucket] - rank[b.bucket] || (b.domainRating ?? -1) - (a.domainRating ?? -1)) * (order === "asc" ? -1 : 1));
  }
  const by = {
    dr: cmpNum((l) => l.domainRating, dir),
    ur: cmpNum((l) => l.urlRating, dir),
    traffic: cmpNum((l) => l.domainTraffic, dir),
    first_seen: cmpStr((l) => day(l.firstSeen), dir),
    last_seen: cmpStr((l) => day(l.lastSeen), dir),
    domain: cmpStr((l) => l.sourceDomainKey, dir),
  }[sort];
  return [...links].sort(by);
}

/** Apply the shared referring-domain filters. */
export function filterDomains(domains, a) {
  let out = domains;
  const f = (pred) => (out = out.filter(pred));
  if (a.minDr !== undefined || a.maxDr !== undefined) f((d) => numIn(d.bestDomainRating, a.minDr, a.maxDr));
  if (a.minTraffic !== undefined || a.maxTraffic !== undefined) f((d) => numIn(d.domainTraffic, a.minTraffic, a.maxTraffic));
  if (a.minLinks !== undefined || a.maxLinks !== undefined) f((d) => numIn(d.linkCount, a.minLinks, a.maxLinks));
  if (a.tool) f((d) => toolFlags(d)[a.tool]);
  if (a.referringDomain) f((d) => contains(d.domainKey, a.referringDomain) || contains(d.regDomain, a.referringDomain));
  if (a.verdict) f((d) => verdictMatches(a.verdict, d.verdict));
  if (a.firstSeenFrom || a.firstSeenTo) f((d) => inRange(day(d.firstSeen), a.firstSeenFrom, a.firstSeenTo));
  if (a.lastSeenFrom || a.lastSeenTo) f((d) => inRange(day(d.lastSeen), a.lastSeenFrom, a.lastSeenTo));
  return out;
}

export function sortDomains(domains, { sort = "dr", order } = {}) {
  const dir = (order ?? (sort === "domain" ? "asc" : "desc")) === "asc" ? 1 : -1;
  const by = {
    dr: (x, y) => cmpNum((d) => d.bestDomainRating, dir)(x, y) || y.linkCount - x.linkCount,
    traffic: cmpNum((d) => d.domainTraffic, dir),
    links: cmpNum((d) => d.linkCount, dir),
    first_seen: cmpStr((d) => day(d.firstSeen), dir),
    last_seen: cmpStr((d) => day(d.lastSeen), dir),
    domain: cmpStr((d) => d.domainKey, dir),
  }[sort];
  return [...domains].sort(by);
}

/** Which of the optional filters a call used, for the answer. */
export function usedFilters(a, shape) {
  return Object.fromEntries(Object.keys(shape).filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
}

// --- finding a domain's key and the clients it is in -----------------------------------

/** Every sourceDomainKey in the backlink rows → { projectId → { links:Set, rows } } for the wanted keys, and all keys seen. */
async function scanDomains(exps, wanted, { single = false } = {}) {
  // The rows live in the backlink store, not the export: one client's are read when asked (single); across every client the store is asked
  // which clients a site is in, without reading any rows. Exports that carry their rows (a file, a dev vault) are scanned as before.
  if (single) await Promise.all(exps.map((e) => ensureBacklinkRows(e)));
  if (!exps.some((e) => !e.__rowEntry && (e.backlinkRows ?? []).length) && !single) {
    const candidates = wanted ? [...wanted] : [];
    const lookup = candidates.length ? await domainLookup(candidates) : { present: new Set(), clients: new Map(), noStore: false };
    const byKey = new Map();
    for (const [d, list] of lookup.clients) byKey.set(d, new Map(list.map((c) => [c.projectId, { links: { size: c.links }, rows: c.rows }])));
    // `known` answers one name at a time from the store (a Set of every domain in 338,000 rows is not carried around).
    const known = { has: async (k) => (await domainLookup([k])).present.has(k) };
    return { known, byKey };
  }
  const known = new Set();
  const byKey = new Map(); // key → Map(projectId → { links:Set<string>, rows:number })
  for (const e of exps) {
    for (const r of e.backlinkRows ?? []) {
      const k = r.sourceDomainKey;
      if (!k) continue;
      known.add(k);
      if (!wanted?.has(k)) continue;
      let per = byKey.get(k);
      if (!per) byKey.set(k, (per = new Map()));
      let c = per.get(e.project.id);
      if (!c) per.set(e.project.id, (c = { links: new Set(), rows: 0 }));
      c.rows++;
      if (r.sourceUrlKey) c.links.add(r.sourceUrlKey);
    }
  }
  return { known, byKey };
}

let tldtsGetDomain; // undefined = not tried, null = not available
async function registrable(host) {
  if (tldtsGetDomain === undefined) {
    tldtsGetDomain = await import("tldts").then((m) => m.getDomain).catch(() => null);
  }
  return tldtsGetDomain ? tldtsGetDomain(host, { allowPrivateDomains: true }) : null;
}

/**
 * The domain key the app uses for a site: a key already in the backlink data when the name matches one, else the registrable
 * domain. "www.blog.example.com" and "https://example.com/page" both come out as the key the rows carry.
 */
async function domainKeyFor(input, known) {
  const host = normalizeDomain(String(input).trim());
  if (!host) throw new Error(`"${input}" is not a web address (give a domain like example.com).`);
  if (await known.has(host)) return host;
  const parts = host.split(".");
  for (let i = 1; i < parts.length - 1; i++) {
    const tail = parts.slice(i).join(".");
    if (await known.has(tail)) return tail;
  }
  return (await registrable(host)) ?? host;
}

// --- the tools --------------------------------------------------------------------------

const asIso = (ms) => (ms ? new Date(ms).toISOString() : null);

const showFlag = (f) =>
  f
    ? { flag: f.flag, setAt: asIso(f.setAt), setBy: f.updatedBy === CLAUDE ? "claude" : "operator", note: f.note ?? null, evidence: f.evidence ?? null }
    : null;

/** A mark Claude can still undo: it wrote it, and kept what was there before. */
const undoable = (f) => !!f && f.updatedBy === CLAUDE && Object.hasOwn(f, "previous");

/** The mark row for a domain. `previous` is what was there before (null: nothing), kept so undo_domain_flag can put it back. */
function markRow(key, flag, cur, { evidence, now }) {
  const live = cur && (cur.flag === "spam" || cur.flag === "clean") ? cur : null;
  const { previous: _drop, ...before } = live ?? {};
  return {
    id: key,
    flag,
    note: evidence.slice(0, 500),
    evidence,
    setAt: now,
    createdBy: cur?.createdBy ?? CLAUDE,
    updatedBy: CLAUDE,
    updatedAt: now,
    previous: live ? before : null,
  };
}

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ resolveExp: (q: string) => Promise<any>, quarantinedLinks: (exp: any) => Promise<any> }} h
 */
export function registerBacklinkTriageTools(server, h) {
  // ---- domain flags (global) ----

  const clientsOf = (found, byProject) =>
    [...(found ?? new Map()).entries()]
      .map(([pid, c]) => ({ project: byProject.get(pid), links: c.links.size, rows: c.rows }))
      .filter((c) => c.project)
      .sort((a, b) => b.links - a.links)
      .map((c) => ({ ...projectRef(c.project), links: c.links, rows: c.rows }));

  server.registerTool(
    "set_domain_flag",
    {
      title: "Mark a referring domain spam or not spam (every client)",
      description:
        "Mark one or more linking sites as SPAM (quarantined: hidden from the clean link lists, anchor mixes and counts, as on the app's Spam tab) or CLEAN (not spam: overrules Ahrefs' flag and a toxic verdict). THE MARK IS GLOBAL: it applies to every client the site links to, and to the competitor spam filters. So it is previewed first: without confirm: true nothing is written and the answer lists, per domain, every client it is in, what is marked now, and warnings (a vendor you bought from; a client's own site is refused). evidence is required. A mark the app set can be changed here too; undo_domain_flag puts the previous state back. Up to 200 domains in one call (use injected_domains for the sites that link to made-up pages). Nothing is deleted or disavowed: this only moves a site between the Domains and Spam tabs.",
      inputSchema: {
        domain: z.string().optional().describe("One domain, any spelling (example.com, https://www.example.com/page)."),
        domains: z.array(z.string()).max(200).optional().describe("Several domains."),
        flag: z.enum(["spam", "clean"]),
        evidence: z.string().min(3).max(2000).describe("Why: what you saw on the site, or the tool/URL that shows it. Required."),
        confirm: z.boolean().optional().describe("true to apply. Without it (or with dryRun) nothing is written."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ domain, domains, flag, evidence, confirm, dryRun }) => {
      const asked = [...new Set([...(domains ?? []), ...(domain ? [domain] : [])].map((d) => String(d).trim()).filter(Boolean))];
      if (!asked.length) throw new Error("Pass domain or domains.");
      const exps = await loadFromVault();
      const { known } = await scanDomains(exps, null);
      const keys = [];
      for (const d of asked) {
        const k = await domainKeyFor(d, known);
        if (!keys.includes(k)) keys.push(k);
      }
      // A client's own site is never a "spam" source.
      const own = new Map(exps.map((e) => [projectDomain(e.project), e.project]).filter(([d]) => d));
      for (const k of keys) {
        const hit = flag === "spam" && [...own.keys()].find((d) => d === k || d.endsWith(`.${k}`) || k.endsWith(`.${d}`));
        if (hit) throw new Error(`${k} is ${own.get(hit).name}'s own site (${hit}): not marked spam.`);
      }
      const { byKey } = await scanDomains(exps, new Set(keys));
      const byProject = new Map(exps.map((e) => [e.project.id, e.project]));
      const apply = confirm === true && !dryRun;
      const now = clock().now;
      const out = await writeTables(
        ["domainFlag", "linkVendor", "linkPlanItem"],
        (t) => {
          const ops = [];
          const result = [];
          for (const k of keys) {
            const cur = (t.domainFlag || []).find((f) => String(f.id).toLowerCase() === k);
            const live = cur && (cur.flag === "spam" || cur.flag === "clean");
            const warnings = [];
            const vendor = (t.linkVendor || []).find((v) => normalizeDomain(v.domain) === k);
            if (vendor && flag === "spam") warnings.push(`${k} is in the Link Marketplace (status ${vendor.status}); marking it spam also warns on the vendor.`);
            const planned = (t.linkPlanItem || []).filter((i) => normalizeDomain(i.vendorDomain) === k && ["ordered", "live", "verified"].includes(i.status));
            if (planned.length && flag === "spam") warnings.push(`${planned.length} bought link${planned.length > 1 ? "s" : ""} from ${k} (ordered, live or verified in the Link Plan).`);
            const same = live && cur.flag === flag;
            if (!same) ops.push({ op: "put", table: "domainFlag", row: markRow(k, flag, cur, { evidence, now }) });
            result.push({ key: k, before: live ? showFlag(cur) : null, same: !!same, warnings });
          }
          return { ops, result };
        },
        { dryRun: !apply },
      );
      if (out.refused?.length) throw new Error(`Not written: ${out.refused.join("; ")} — a deletion record from the app is still held for it. Change it in the app (Domains / Spam tab).`);
      const rows = out.result.map((r) => {
        const clients = clientsOf(byKey.get(r.key), byProject);
        return {
          domain: r.key,
          status: r.same ? `already ${flag}` : r.before ? `${r.before.flag} → ${flag}` : `new ${flag} mark`,
          before: r.before,
          appliesTo: { clientCount: clients.length, clients, alsoUsedBy: "the competitor spam filters (every client)" },
          ...(r.warnings.length ? { warnings: r.warnings } : {}),
        };
      });
      const changing = rows.filter((r) => !r.status.startsWith("already")).length;
      const clientsHit = new Set(rows.flatMap((r) => r.appliesTo.clients.map((c) => c.id))).size;
      const verb = flag === "spam" ? "spam" : "not spam";
      const summary = !changing
        ? `Already marked ${verb}: nothing to change.`
        : apply
          ? `Marked ${changing} domain${changing > 1 ? "s" : ""} ${verb} for every client (${clientsHit} client${clientsHit === 1 ? "" : "s"} have links from ${changing > 1 ? "them" : "it"}).`
          : `Would mark ${changing} domain${changing > 1 ? "s" : ""} ${verb} for EVERY client (${clientsHit} client${clientsHit === 1 ? "" : "s"} have links from ${changing > 1 ? "them" : "it"}). Nothing written: ${dryRun ? "this was a dry run" : "pass confirm: true to apply"}.`;
      return json({
        ...writeReport(summary, out),
        needsConfirm: !apply && changing > 0 && !dryRun,
        flag,
        domains: rows,
        undo: changing && apply ? { tool: "undo_domain_flag", args: { domains: keys, confirm: true } } : undefined,
      });
    }),
  );

  server.registerTool(
    "undo_domain_flag",
    {
      title: "Undo a spam / not-spam mark made through the MCP",
      description:
        "Put a domain back the way it was before set_domain_flag marked it: the previous mark if there was one (including one the app set), otherwise no mark (Ahrefs' flag and your verdicts decide again). Only a mark Claude set and has not been changed since can be undone here; one set in the app is changed in the app (or with set_domain_flag). Global, like the mark: previewed first, confirm: true to apply, the answer lists every client the domain is in. Nothing is deleted.",
      inputSchema: {
        domain: z.string().optional(),
        domains: z.array(z.string()).max(200).optional(),
        confirm: z.boolean().optional().describe("true to apply. Without it (or with dryRun) nothing is written."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ domain, domains, confirm, dryRun }) => {
      const asked = [...new Set([...(domains ?? []), ...(domain ? [domain] : [])].map((d) => String(d).trim()).filter(Boolean))];
      if (!asked.length) throw new Error("Pass domain or domains.");
      const exps = await loadFromVault();
      const { known } = await scanDomains(exps, null);
      const keys = [];
      for (const d of asked) {
        const k = await domainKeyFor(d, known);
        if (!keys.includes(k)) keys.push(k);
      }
      const { byKey } = await scanDomains(exps, new Set(keys));
      const byProject = new Map(exps.map((e) => [e.project.id, e.project]));
      const apply = confirm === true && !dryRun;
      const now = clock().now;
      const out = await writeTables(
        ["domainFlag"],
        (t) => {
          const ops = [];
          const result = [];
          for (const k of keys) {
            const cur = (t.domainFlag || []).find((f) => String(f.id).toLowerCase() === k);
            if (!cur || (cur.flag !== "spam" && cur.flag !== "clean")) {
              result.push({ key: k, status: "nothing to undo: no mark on it", before: null });
              continue;
            }
            if (!undoable(cur)) {
              result.push({ key: k, status: cur.updatedBy === CLAUDE ? "cannot undo: it was marked before undo was recorded" : "cannot undo: the mark was set in the app, not here (change it in the app, or set_domain_flag it)", before: showFlag(cur) });
              continue;
            }
            const prev = cur.previous;
            const row = prev
              ? { ...prev, id: k, updatedAt: now, undoneAt: now }
              : { id: k, flag: "none", note: "undone through the MCP", setAt: now, createdBy: cur.createdBy, updatedBy: "claude-undo", updatedAt: now, undoneAt: now };
            ops.push({ op: "put", table: "domainFlag", row });
            result.push({ key: k, status: prev ? `back to ${prev.flag}` : "mark removed", before: showFlag(cur), after: prev ? showFlag(prev) : null });
          }
          return { ops, result };
        },
        { dryRun: !apply },
      );
      const rows = out.result.map((r) => ({ domain: r.key, status: r.status, before: r.before, after: r.after ?? null, appliesTo: { clients: clientsOf(byKey.get(r.key), byProject) } }));
      const n = out.result.filter((r) => r.status === "mark removed" || r.status.startsWith("back to")).length;
      const clientsHit = new Set(rows.flatMap((r) => r.appliesTo.clients.map((c) => c.id))).size;
      const summary = !n
        ? "Nothing to undo."
        : apply
          ? `Undid ${n} mark${n > 1 ? "s" : ""} (${clientsHit} client${clientsHit === 1 ? "" : "s"} affected).`
          : `Would undo ${n} mark${n > 1 ? "s" : ""} for every client (${clientsHit} client${clientsHit === 1 ? "" : "s"} affected). Nothing written: ${dryRun ? "this was a dry run" : "pass confirm: true to apply"}.`;
      return json({ ...writeReport(summary, out), needsConfirm: !apply && n > 0 && !dryRun, domains: rows });
    }),
  );

  server.registerTool(
    "list_domain_flags",
    {
      title: "List spam / not-spam marks",
      description: "The global marks on referring domains (the Spam tab's overrides): which domain, spam or clean, when, who set it (claude or the operator), the note/evidence, and whether undo_domain_flag can undo it. Paged.",
      inputSchema: {
        flag: z.enum(["spam", "clean"]).optional(),
        setBy: z.enum(["claude", "operator"]).optional(),
        domainContains: z.string().optional(),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async ({ flag, setBy, domainContains, cursor, pageSize }) => {
      const { tables } = await readTables(["domainFlag"]);
      const all = (tables.domainFlag || []).filter((f) => f.flag === "spam" || f.flag === "clean");
      const rows = all
        .filter((f) => !flag || f.flag === flag)
        .filter((f) => !setBy || (setBy === "claude") === (f.updatedBy === CLAUDE))
        .filter((f) => !domainContains || contains(f.id, domainContains))
        .sort((a, b) => (b.setAt ?? 0) - (a.setAt ?? 0))
        .map((f) => ({ domain: f.id, ...showFlag(f), undoable: undoable(f) }));
      return json({ source: "the vault's domainFlag table (global, all clients)", spam: all.filter((f) => f.flag === "spam").length, clean: all.filter((f) => f.flag === "clean").length, ...paginate(rows, cursor, pageSize) });
    }),
  );

  // ---- link verdicts (per client) ----

  const verdictId = (projectId, kind, key) => `${projectId}|${kind}|${key}`;
  const showVerdict = (v) =>
    v ? { verdict: v.verdict, meaning: VERDICT_MEANING[v.verdict] ?? null, checkedAt: asIso(v.checkedAt), note: v.note ?? null, setBy: v.updatedBy === CLAUDE ? "claude" : "operator" } : null;

  server.registerTool(
    "set_link_verdict",
    {
      title: "Set your verdict on a link or a linking site",
      description:
        "Record what you found when you opened a client's link (url) or linking site (domain): alive, unclaimed (a listing still to claim), removed (page loads, link gone), 404 (that URL is gone), dead (whole site gone) or toxic (live but unwanted). Per client, dated, kept beside the crawlers' own flags. A toxic verdict quarantines the site for THIS client only (a global spam mark is set_domain_flag). Re-marking replaces the verdict: the answer shows what it was (`was`), and setting that again restores it. The link or site must be in the client's backlink data. dryRun shows the exact before/after. (Clearing a verdict is the app's 'Clear verdict'.)",
      inputSchema: {
        project: PROJECT,
        domain: z.string().optional().describe("The linking site (a verdict on the whole site)."),
        url: z.string().optional().describe("The linking page's URL (a verdict on that one link)."),
        verdict: VERDICT_INPUT,
        note: z.string().max(1000).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, domain, url, verdict, note, evidence, dryRun }) => {
      if (!!domain === !!url) throw new Error("Pass exactly one of domain (a verdict on the whole site) or url (on one link).");
      const exp = await h.resolveExp(project);
      const p = exp.project;
      await ensureBacklinkRows(exp);
      const rows = exp.backlinkRows ?? [];
      let kind;
      let key;
      if (domain) {
        kind = "domain";
        const { known } = await scanDomains([exp], null, { single: true });
        key = await domainKeyFor(domain, known);
        if (!known.has(key)) throw new Error(`${key} has no links in ${p.name}'s backlink data, so there is nothing to give a verdict on.`);
      } else {
        kind = "link";
        const exact = canonicalUrlKey(url);
        const lenient = lenientUrlKey(url);
        const hit = rows.find((r) => r.sourceUrlKey && r.sourceUrlKey === exact) ?? rows.find((r) => r.sourceUrlLenient && r.sourceUrlLenient === lenient);
        if (!hit) throw new Error(`No link from ${url} in ${p.name}'s backlink data.`);
        key = hit.sourceUrlKey;
      }
      const stored = VERDICT_STORE[verdict];
      const id = verdictId(p.id, kind, key);
      const out = await writeTables(
        ["linkVerdict"],
        (t) => {
          const cur = (t.linkVerdict || []).find((v) => v.id === id);
          const { now } = clock();
          const row = {
            id,
            projectId: p.id,
            subjectKind: kind,
            subjectKey: key,
            verdict: stored,
            checkedAt: now,
            note: note ?? evidence?.slice(0, 500),
            evidence,
            createdBy: cur?.createdBy ?? CLAUDE,
            updatedBy: CLAUDE,
            updatedAt: now,
          };
          return { ops: [{ op: "put", table: "linkVerdict", row }], result: cur };
        },
        { dryRun },
      );
      if (out.refused?.length) throw new Error(`Not written: ${out.refused.join("; ")} — the app cleared this verdict recently (a deletion record is held). Set it in the app.`);
      const ch = out.changes[0];
      const was = out.result ?? null;
      const effect =
        stored === "toxic" && kind === "domain" ? `${key} is now quarantined (spam) for ${p.name} only.` : stored === "toxic" ? `${p.name}'s link from ${key} counts as toxic; the whole site is quarantined for ${p.name}.` : null;
      return json({
        project: projectRef(p),
        ...writeReport(`${dryRun ? "Would set" : "Set"} the verdict on ${kind === "domain" ? key : `the link ${key}`} to ${stored}${was ? ` (was ${was.verdict})` : ""}.`, out),
        subject: { kind, key },
        verdict: showVerdict(ch.after),
        was: showVerdict(was),
        ...(effect ? { effect } : {}),
        ...(was ? { restoreWith: { tool: "set_link_verdict", args: { project: p.id, [kind === "domain" ? "domain" : "url"]: kind === "domain" ? key : url, verdict: was.verdict } } } : {}),
      });
    }),
  );

  server.registerTool(
    "list_link_verdicts",
    {
      title: "List your verdicts on a client's links and sites",
      description: "A client's recorded verdicts (alive / unclaimed / removed / 404 / dead / toxic) on whole sites and single links, newest first, with the note and who set it. For what is NOT reviewed yet, filter list_backlinks or refdomain_summary with verdict: not-reviewed. Paged.",
      inputSchema: { project: PROJECT, verdict: VERDICT_FILTER.optional(), kind: z.enum(["domain", "link"]).optional(), cursor: CURSOR, pageSize: PAGE_SIZE },
    },
    guarded(async ({ project, verdict, kind, cursor, pageSize }) => {
      const exp = await h.resolveExp(project);
      const mine = ((await readTables(["linkVerdict"])).tables.linkVerdict || []).filter((v) => v.projectId === exp.project.id);
      const rows = mine
        .filter((v) => !kind || v.subjectKind === kind)
        .filter((v) => verdict !== "not-reviewed" && verdictMatches(verdict, v.verdict))
        .sort((a, b) => (b.checkedAt ?? 0) - (a.checkedAt ?? 0))
        .map((v) => ({ kind: v.subjectKind, key: v.subjectKey, ...showVerdict(v) }));
      const counts = {};
      for (const v of mine) counts[v.verdict] = (counts[v.verdict] ?? 0) + 1;
      return json({ project: projectRef(exp.project), byVerdict: counts, ...paginate(rows, cursor, pageSize) });
    }),
  );

  // ---- overview ----

  const crawlerBacklinks = new Set(["ahrefs_backlinks", "semrush_backlinks"]);
  const newer = (a, b) => {
    const da = Date.parse(a.asOf);
    const db = Date.parse(b.asOf);
    if (Number.isFinite(da) && Number.isFinite(db) && da !== db) return da > db;
    return (a.importedAt ?? 0) > (b.importedAt ?? 0);
  };

  /** The app's latestImportDiff: the two newest imports of one tool + report + scope, preferring a crawler's backlinks report. */
  function importDiff(exp) {
    const groups = new Map();
    for (const i of exp.backlinkImports ?? []) {
      const k = `${i.tool}|${i.reportType}|${i.targetScope}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    }
    const ok = [...groups.values()].filter((g) => g.length >= 2);
    if (!ok.length) return null;
    ok.sort((a, b) => {
      const ca = crawlerBacklinks.has(a[0].reportType) ? 1 : 0;
      const cb = crawlerBacklinks.has(b[0].reportType) ? 1 : 0;
      if (ca !== cb) return cb - ca;
      const na = [...a].sort((x, y) => (newer(x, y) ? -1 : 1))[0];
      const nb = [...b].sort((x, y) => (newer(x, y) ? -1 : 1))[0];
      return newer(nb, na) ? 1 : -1;
    });
    const [cur, prev] = [...ok[0]].sort((a, b) => (newer(a, b) ? -1 : 1));
    const rowsOf = (imp) => (exp.backlinkRows ?? []).filter((r) => r.importId === imp.id);
    const [pr, cr] = [rowsOf(prev), rowsOf(cur)];
    const keys = (rows, f) => new Set(rows.map(f).filter(Boolean));
    const diff = (a, b) => ({ added: [...b].filter((k) => !a.has(k)), removed: [...a].filter((k) => !b.has(k)) });
    const lk = (r) => r.linkKey ?? r.sourceUrlKey;
    const links = diff(keys(pr, lk), keys(cr, lk));
    const doms = diff(keys(pr, (r) => r.sourceDomainKey), keys(cr, (r) => r.sourceDomainKey));
    const isGsc = cur.tool === "gsc";
    return {
      compared: { tool: cur.tool, reportType: cur.reportType, previous: prev.asOf, latest: cur.asOf },
      linksAdded: links.added.length,
      linksNoLongerInExport: links.removed.length,
      domainsAdded: doms.added.length,
      domainsNoLongerInExport: doms.removed.length,
      newDomainsSample: doms.added.slice(0, 15),
      reportedLostInLatest: cr.filter((r) => r.lost === true).length,
      note: isGsc
        ? "Search Console's link export is a sample that churns: a link missing from the newer export is not a lost link."
        : "Missing from the newer export is NOT proof a link was lost (exports differ by mode, filters and row caps). Only reportedLostInLatest is the tool's own lost flag.",
    };
  }

  server.registerTool(
    "backlink_overview",
    {
      title: "Backlink overview",
      description:
        "The Backlinks overview for one client in one call: totals, classification buckets, which tools found the links and sites (and every combination), dofollow / nofollow / UGC / sponsored, link status (live / lost / unknown) and which tool reports losses, verified indexation, how many links and sites you have reviewed (your verdicts), what is quarantined as spam and why, how many sites only look like spam (looksLikeSpam: suggested by the stricter rules, not hidden, not in the quarantine counts), the imports behind it (tool, report, date, rows), and 'changes since the previous import' (the app's latestImportDiff: new links and sites, and the ones no longer in the newer export, which are NOT counted as lost). Quarantined (spam) domains are left out of the counts unless excludeQuarantined is false.",
      inputSchema: { project: PROJECT, excludeQuarantined: z.boolean().optional().describe("Default true: count only links from domains that are not quarantined (spam).") },
    },
    guarded(async ({ project, excludeQuarantined = true }) => {
      const exp = await h.resolveExp(project);
      const { links: all, domains: allDomains, hasData, gscTruncated, reasonByDomain, suggestedByDomain } = await h.quarantinedLinks(exp);
      const links = excludeQuarantined ? all.filter((l) => !l.quarantined) : all;
      const domains = excludeQuarantined ? allDomains.filter((d) => !reasonByDomain?.has(d.domainKey)) : allDomains;
      const tally = (items, f) => {
        const o = {};
        for (const x of items) for (const k of [f(x)].flat()) if (k != null) o[k] = (o[k] ?? 0) + 1;
        return o;
      };
      const combos = (items) => {
        const o = {};
        for (const x of items) {
          const k = TOOLS.filter((t) => toolFlags(x)[t]).join("+") || "none";
          o[k] = (o[k] ?? 0) + 1;
        }
        return Object.entries(o).sort((a, b) => b[1] - a[1]).map(([tools, n]) => ({ tools: tools.split("+"), count: n }));
      };
      const byTool = (items) => Object.fromEntries(TOOLS.map((t) => [t, items.filter((x) => toolFlags(x)[t]).length]));
      const reasons = {};
      for (const r of reasonByDomain?.values() ?? []) reasons[r] = (reasons[r] ?? 0) + 1;
      const verdictsNow = Object.fromEntries(((await readTables(["linkVerdict"])).tables.linkVerdict || []).filter((v) => v.projectId === exp.project.id).map((v) => [v.id, v]));
      const reviewedLinks = links.filter((l) => l.verdictFrom === "link").length;
      return json({
        project: projectRef(exp.project),
        hasBacklinkData: hasData,
        gscTruncated,
        counted: excludeQuarantined ? "links and sites that are not quarantined" : "everything, quarantined included",
        totals: { links: links.length, referringDomains: domains.length },
        quarantined: { domains: reasonByDomain?.size ?? 0, links: all.length - all.filter((l) => !l.quarantined).length, byReason: reasons, reasonKey: { override: SPAM_REASON_LABEL.override, verdict: SPAM_REASON_LABEL.verdict, ahrefs: SPAM_REASON_LABEL.ahrefs } },
        // "Looks like spam": the stricter rules on your own sites, suggested only. Not hidden and not in `quarantined`: confirm one with set_domain_flag (spam).
        looksLikeSpam: {
          domains: suggestedByDomain?.size ?? 0,
          links: all.filter((l) => l.suggestedSpam).length,
          byReason: Object.fromEntries(Object.entries(tally([...(suggestedByDomain?.values() ?? [])], (r) => r)).map(([r, n]) => [SPAM_REASON_LABEL[r] ?? r, n])),
        },
        buckets: { links: tally(links, (l) => l.bucket), domains: tally(domains, (d) => d.bucket) },
        toolOverlap: { linksFoundBy: byTool(links), domainsFoundBy: byTool(domains), linkCombinations: combos(links), domainCombinations: combos(domains) },
        rel: { dofollow: links.filter((l) => !l.nofollow).length, nofollow: links.filter((l) => l.nofollow).length, ugc: links.filter((l) => l.ugc).length, sponsored: links.filter((l) => l.sponsored).length },
        linkStatus: { ...tally(links, (l) => l.linkLive), reportedLostBy: tally(links, (l) => l.lostBy ?? []) },
        indexation: tally(links, indexationOf),
        ahrefsSpamFlag: tally(links, spamFlagOf),
        reviewed: { linksWithOwnVerdict: reviewedLinks, linksUnderAReviewedSite: links.filter((l) => l.verdictFrom === "domain").length, domainsReviewed: domains.filter((d) => d.verdict).length, domainsNotReviewed: domains.filter((d) => !d.verdict).length, byVerdict: tally(Object.values(verdictsNow), (v) => v.verdict) },
        imports: (exp.backlinkImports ?? [])
          .map((i) => ({ tool: i.tool, report: i.reportType, asOf: i.asOf, rows: i.rowCount ?? (exp.backlinkRows ?? []).filter((r) => r.importId === i.id).length, truncated: i.truncated === true ? true : undefined }))
          .sort((a, b) => String(b.asOf).localeCompare(String(a.asOf))),
        changesSincePreviousImport: await ensureBacklinkRows(exp, { all: true }).then(() => importDiff(exp)),
        source: "this client's imported backlink reports, reconciled as the app does (GSC × Ahrefs × Semrush × Mangools × DataForSEO).",
      });
    }),
  );

  // ---- injected domains ----

  server.registerTool(
    "injected_domains",
    {
      title: "Sites that link to made-up pages",
      description:
        "Linking sites whose links mostly go to pages the client's site doesn't have (spam injected at the client: negative SEO, or the leftovers of an old hack), as the Backlinks → Compare tab finds them. A site is flagged when 70%+ of its links go to pages the site doesn't have (Search Console has never shown them, they are not service or crawled pages) and it sends them to 5+ different such pages, or half its anchors look random. Needs the client's Search Console pages stored. It only suggests: the answer carries the ready set_domain_flag call to mark them all spam (global, previewed first).",
      inputSchema: { project: PROJECT, limit: z.number().int().min(1).max(500).optional().describe("Domains to return (default 100).") },
    },
    guarded(async ({ project, limit = 100 }) => {
      const exp = await h.resolveExp(project);
      const pr = exp.project;
      const { links, hasData } = await h.quarantinedLinks(exp);
      const c = (await gscStoreAvailable()) ? await resolveGscClient(pr.id).catch(() => null) : null;
      let pages = [];
      if (c?.stored?.firstDay) pages = (await gsc.pages(c, c.stored.firstDay, c.stored.lastDay, { limit: 500000 })).rows.map((r) => r.page);
      if (!pages.length) {
        return json({ project: projectRef(pr), hasBacklinkData: hasData, injected: [], note: "No Search Console pages stored for this client, so a made-up page can't be told from a real one. Connect and sync Search Console first." });
      }
      const known = [...pages, ...(exp.servicePages ?? []).map((p) => p.url ?? ""), ...(exp.sitePages ?? []).map((p) => p.url), ...(exp.sitePages ?? []).map((p) => p.urlKey)];
      const found = injectedDomains(links.filter((l) => !l.quarantined), known, { clientDomain: projectDomain(pr) });
      const top = found.slice(0, limit);
      return json({
        project: projectRef(pr),
        hasBacklinkData: hasData,
        count: found.length,
        links: found.reduce((n, d) => n + d.links, 0),
        returned: top.length,
        domains: top,
        basis: `${pages.length} Search Console pages + the client's service and crawled pages; spam already quarantined is not listed.`,
        ...(found.length
          ? { markAllSpam: { tool: "set_domain_flag", args: { domains: found.slice(0, 200).map((d) => d.domain), flag: "spam", evidence: `Links to pages ${pr.name}'s site doesn't have (injected_domains)`, confirm: true }, note: "Global: applies to every client those sites link to. Call without confirm first to see which." } }
          : {}),
      });
    }),
  );
}
