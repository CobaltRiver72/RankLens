// ---------------------------------------------------------------------------
// LinkMap's crawl findings into the issue register (docs/LINKMAP-API-CONTRACT.md §12, docs/ISSUES-HISTORY-PLAN.md §7).
//
// After each usable crawl LinkMap posts one group per rule of its issue engine (every rule, including the ones with no findings). RankLens
// keeps ONE issue per rule per client (id `lm|<client>|<rule>`), so a site with 300 short titles is one issue that shrinks as pages are fixed.
// This file is the pure part: checking the post, and `planFindings`, which says which issue rows to write and what to answer. The rules that
// keep a bad scan from undoing work are here, each with its own test:
//   - fixed ONLY on a complete crawl with at least half the pages of the previous complete crawl;
//   - an issue that was fixed and is found again is REOPENED, with a "found again" event, never silently;
//   - "won't fix" stays won't fix (its count and last-seen still update);
//   - a severity the owner changed is kept (while it differs from the severity LinkMap last sent);
//   - "notice" is shown as low and left out of the client report (src/lib/issues/month.ts isClientIssue);
//   - a crawl older than the newest one taken changes nothing;
//   - text that breaks a hard rule (the agency's name, "disavow") is never stored;
//   - a rule LEFT OUT of a post means "not checked": its issue is left exactly as it is (only count 0 can fix);
//   - `count` is every finding including the ones the owner dismissed in LinkMap: the open number is count - dismissed, and a rule whose
//     findings are all dismissed is still found, never fixed;
//   - a rule id RankLens does not know is ignored and named in `ignored` (the engine grows);
//   - waf-blocked is about LinkMap's access, not the client's fault: it is kept, but left out of what a client reads (like a notice).
//
// Pure: no database, no network. The server (server/findings.mjs) reads and writes.
// ---------------------------------------------------------------------------

import { ruleBrokenBy } from "../placement/guards.ts";
import { buildIssue, statusDates, type Issue, type IssueCategory, type IssueSeverity } from "./model.ts";

export const FINDING_SEVERITIES = ["critical", "high", "medium", "low", "notice"] as const;
export const FINDING_CATEGORIES = ["technical", "indexability", "links", "on-page"] as const;
/** LinkMap's category → the register's. */
export const CATEGORY_OF: Record<(typeof FINDING_CATEGORIES)[number], IssueCategory> = { technical: "technical", indexability: "technical", links: "links", "on-page": "on-page" };

/** LinkMap's issue engine today, 46 rules (contract §12.4). An id not in this list is ignored, not an error: the list grows. */
export const KNOWN_RULES: ReadonlySet<string> = new Set(
  (
    "broken-linked broken waf-blocked orphan nav-only deep noindex-linked canonical-redirect canonical-other missing-title dup-title title-long title-short " +
    "missing-meta dup-meta meta-long missing-h1 multi-h1 thin img-alt no-viewport heading-skip h1-not-first near-dup no-schema mixed-content http-internal-link " +
    "xrobots-noindex meta-refresh no-og-image slow heavy robots-blocked sitemap-noindex sitemap-broken missing-from-sitemap redir-loop redir-broken " +
    "link-to-redirect redir-chain sitemap-redirect anchor-generic anchor-empty own-domain-no-slash no-robots robots-no-sitemap"
  ).split(" "),
);
/** Rules about LinkMap's own access, not a fault of the client's site: kept in the register, never in what a client reads. */
export const NOT_A_CLIENT_FAULT: ReadonlySet<string> = new Set(["waf-blocked"]);

export const MAX_GROUPS = 200;
export const MAX_ITEMS = 200;
/** How many pages the issue's own evidence text lists; the rest (up to 200) are kept beside it, not in the vault. */
export const INLINE_PAGES = 20;
export const TEXT_CAP = 300;
const FIX_CAP = 600;
const URL_CAP = 2000;
const EVIDENCE_CAP = 2000;
/** The crawl may be this far ahead of the server's clock (clock skew), no more. */
const FUTURE_MS = 24 * 3_600_000;

export const findingsIssueId = (clientId: string, rule: string) => `lm|${clientId}|${rule}`;
/** An issue from a rule that is not a fault of the client's site (waf-blocked): never in what a client reads. */
export const isNotClientFault = (i: Pick<Issue, "rule">) => !!i.rule && NOT_A_CLIENT_FAULT.has(i.rule);
export const isFindingIssue = (i: Pick<Issue, "id" | "rule">, clientId: string) => !!i.rule && i.id === findingsIssueId(clientId, i.rule);

export interface FindingItem {
  url: string;
  detail: string | null;
  target: string | null;
}
export interface FindingGroup {
  rule: string;
  category: (typeof FINDING_CATEGORIES)[number];
  severity: (typeof FINDING_SEVERITIES)[number];
  label: string;
  fix: string | null;
  /** Every finding of the rule on the crawl, the dismissed ones included. */
  count: number;
  /** Examples: at most 200, and only the findings that were not dismissed. */
  items: FindingItem[];
  /** How many of `count` the owner dismissed in LinkMap. */
  dismissed: number;
}
/** The number of findings still open: what the issue's count and title say. */
export const openCount = (g: Pick<FindingGroup, "count" | "dismissed">) => Math.max(0, g.count - g.dismissed);
export interface FindingsCrawl {
  snapshotId: string;
  /** Epoch ms. */
  crawledAt: number;
  engine: "quick" | "full" | null;
  pages: number;
  complete: boolean;
}

const bad = (message: string, code = "bad-request", status = 400) => Object.assign(new Error(message), { status, code });
const cap = (v: unknown, n: number): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const nonNegInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/** The UTC day of a crawl. */
export const crawlDayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Check a post (contract §12.1). A malformed body is a 400: no snapshotId, a crawledAt that is not a time or is in the future, a duplicate
 * rule, a bad category or severity, `dismissed` above `count`, more than 200 items in a group. An unknown rule id is not an error: it is
 * ignored and named in `ignored`. Text is capped (label and detail 300, fix 600, url and target 2,000); text that breaks a hard rule is
 * dropped, and a label that does leaves the group out.
 */
export function parseFindings(body: unknown, now: number): { crawl: FindingsCrawl; groups: FindingGroup[]; ignored: { rule: string; reason: string }[] } {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("The body must be an object.");
  const b = body as Record<string, unknown>;
  const c = b.crawl as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object") throw bad("crawl is required.");
  if (typeof c.snapshotId !== "string" || !c.snapshotId || c.snapshotId.length > 200) throw bad("crawl.snapshotId (text) is required.");
  const crawledAt = Date.parse(String(c.crawledAt));
  if (!Number.isFinite(crawledAt)) throw bad("crawl.crawledAt must be a date and time.");
  if (crawledAt > now + FUTURE_MS) throw bad("crawl.crawledAt is in the future.");
  if (c.engine !== undefined && c.engine !== null && c.engine !== "quick" && c.engine !== "full") throw bad('crawl.engine must be "quick" or "full".');
  const pages = nonNegInt(c.pages);
  if (pages === null) throw bad("crawl.pages must be a whole number.");
  if (typeof c.complete !== "boolean") throw bad("crawl.complete must be true or false.");
  if (!Array.isArray(b.groups) || b.groups.length > MAX_GROUPS) throw bad(`groups must be a list of at most ${MAX_GROUPS}.`);
  const crawl: FindingsCrawl = { snapshotId: c.snapshotId, crawledAt, engine: (c.engine as "quick" | "full" | null | undefined) ?? null, pages, complete: c.complete };
  const groups: FindingGroup[] = [];
  const ignored: { rule: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const raw of b.groups as unknown[]) {
    const g = (raw ?? {}) as Record<string, unknown>;
    const rule = typeof g.rule === "string" ? g.rule : "";
    // A malformed group is the caller's mistake: the whole post is refused, so nothing is half-applied (contract §12.1, errors).
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(rule)) throw bad("Every group needs a rule id (letters, digits, - _ . :).");
    if (seen.has(rule)) throw bad(`The rule ${rule} is in the post twice.`);
    seen.add(rule);
    if (!(FINDING_CATEGORIES as readonly string[]).includes(g.category as string)) throw bad(`${rule}: category must be one of ${FINDING_CATEGORIES.join(", ")}.`);
    if (!(FINDING_SEVERITIES as readonly string[]).includes(g.severity as string)) throw bad(`${rule}: severity must be one of ${FINDING_SEVERITIES.join(", ")}.`);
    const count = nonNegInt(g.count);
    if (count === null) throw bad(`${rule}: count must be a whole number.`);
    const dismissed = g.dismissed === undefined ? 0 : nonNegInt(g.dismissed);
    if (dismissed === null) throw bad(`${rule}: dismissed must be a whole number.`);
    if (dismissed > count) throw bad(`${rule}: dismissed (${dismissed}) is above count (${count}).`);
    const itemsIn = g.items === undefined ? [] : g.items;
    if (!Array.isArray(itemsIn) || itemsIn.length > MAX_ITEMS) throw bad(`${rule}: items must be a list of at most ${MAX_ITEMS}.`);
    // Not an error: an id this build does not know (LinkMap's engine grows), and text that breaks a hard rule.
    if (!KNOWN_RULES.has(rule)) {
      ignored.push({ rule, reason: "an unknown rule id: ignored" });
      continue;
    }
    const label = cap(g.label, TEXT_CAP);
    if (!label) {
      ignored.push({ rule, reason: "label is required" });
      continue;
    }
    if (ruleBrokenBy(label)) {
      ignored.push({ rule, reason: "the label breaks a hard rule (the agency's name, or the word disavow)" });
      continue;
    }
    const items: FindingItem[] = [];
    for (const it of itemsIn as unknown[]) {
      const o = (it ?? {}) as Record<string, unknown>;
      const url = cap(o.url, URL_CAP);
      if (!url) continue;
      const detail = cap(o.detail, TEXT_CAP);
      const target = cap(o.target, URL_CAP);
      items.push({ url, detail: detail && !ruleBrokenBy(detail) ? detail : null, target: target && !ruleBrokenBy(target) ? target : null });
    }
    const fix = cap(g.fix, FIX_CAP);
    groups.push({
      rule,
      category: g.category as FindingGroup["category"],
      severity: g.severity as FindingGroup["severity"],
      label,
      fix: fix && !ruleBrokenBy(fix) ? fix : null,
      count,
      items,
      dismissed,
    });
  }
  return { crawl, groups, ignored };
}

const severityOf = (s: FindingGroup["severity"]): IssueSeverity => (s === "notice" ? "low" : s);
const pagesText = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

/** The issue's title: the label with the open count; with every finding dismissed in LinkMap it says so. */
export function titleOf(g: FindingGroup): string {
  const open = openCount(g);
  return open === 0 && g.count > 0 ? `${g.label}: none open (${g.dismissed} dismissed in LinkMap)` : `${g.label}: ${pagesText(open)}`;
}

/** The evidence text of an issue: what was found, on which pages (the first few), the fix and the crawl. */
export function evidenceText(g: FindingGroup, crawl: FindingsCrawl): string {
  const open = openCount(g);
  const shown = g.items.slice(0, INLINE_PAGES);
  const list = shown.map((i) => `${i.url}${i.detail ? ` (${i.detail})` : ""}`).join("; ");
  const more = open > shown.length ? `; and ${open - shown.length} more` : "";
  const text = [
    `${titleOf(g)}${g.dismissed && open ? ` (${g.dismissed} more dismissed in LinkMap)` : ""} in the crawl of ${crawlDayOf(crawl.crawledAt)} (snapshot ${crawl.snapshotId}, ${crawl.pages} pages${crawl.complete ? "" : ", an incomplete crawl"}).`,
    shown.length ? `Pages: ${list}${more}.` : "",
    g.fix ? `Fix: ${g.fix}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return text.slice(0, EVIDENCE_CAP);
}

export interface FindingsPlan {
  /** The issue rows to write (put), new and changed. */
  rows: Issue[];
  /** Per issue id: the affected pages of the newest crawl, up to 200 (kept beside the vault, not in it). */
  pages: Map<string, { total: number; items: FindingItem[]; fix: string | null }>;
  /** Issues reopened by this crawl: each gets a "found again" event. */
  foundAgain: { issueId: string; note: string }[];
  reply: { created: number; updated: number; fixed: number; reopened: number; ignored: { rule: string; reason: string }[] };
}

/**
 * What a crawl does to the register.
 * @param existing the client's issues that came from a crawl (any issue with a `rule`)
 * @param prevCompletePages the page count of the newest COMPLETE crawl taken before this one, or null when there is none
 * @param newestCrawlAt when the newest crawl already taken was made (epoch ms), or null
 */
export function planFindings(o: {
  projectId: string;
  crawl: FindingsCrawl;
  groups: readonly FindingGroup[];
  parsedIgnored?: readonly { rule: string; reason: string }[];
  existing: readonly Issue[];
  prevCompletePages: number | null;
  newestCrawlAt: number | null;
  now: number;
}): FindingsPlan {
  const { crawl } = o;
  const day = crawlDayOf(crawl.crawledAt);
  const out: FindingsPlan = { rows: [], pages: new Map(), foundAgain: [], reply: { created: 0, updated: 0, fixed: 0, reopened: 0, ignored: [...(o.parsedIgnored ?? [])] } };
  if (o.newestCrawlAt !== null && crawl.crawledAt < o.newestCrawlAt) {
    out.reply.ignored.push({ rule: "*", reason: `this crawl (${new Date(crawl.crawledAt).toISOString()}) is older than the newest one already taken (${new Date(o.newestCrawlAt).toISOString()}): nothing was changed` });
    return out;
  }
  const have = new Map<string, Issue>(o.existing.filter((i) => i.rule).map((i): [string, Issue] => [i.id, i]));
  // A crawl may mark things fixed only when it is complete and not much smaller than the last good one.
  const smaller = o.prevCompletePages !== null && crawl.pages * 2 < o.prevCompletePages;
  const fixReason = !crawl.complete ? "the crawl is incomplete: nothing is marked fixed from it" : smaller ? `the crawl has ${crawl.pages} pages, under half of the previous complete crawl's ${o.prevCompletePages}: nothing is marked fixed from it` : null;
  const at = o.now;
  for (const g of o.groups) {
    const id = findingsIssueId(o.projectId, g.rule);
    const cur = have.get(id);
    const title = titleOf(g);
    const open = openCount(g);
    if (g.count > 0) {
      const sev = severityOf(g.severity);
      // Found, but every finding dismissed in LinkMap: nothing for the owner to do, so no new issue; an existing one stays as it is (never fixed).
      if (!cur && open === 0) continue;
      out.pages.set(id, { total: open, items: g.items, fix: g.fix });
      if (!cur) {
        const row = buildIssue(
          { projectId: o.projectId, title, category: CATEGORY_OF[g.category], severity: sev, subject: g.rule, evidence: evidenceText(g, crawl), sourceTool: "linkmap", firstSeen: day, createdBy: "linkmap", dedupeKey: `lm:${g.rule}` },
          { now: at, today: day, random: () => id },
        );
        out.rows.push({ ...row, id, rule: g.rule, count: open, lastSeenOn: day, lastSnapshotId: crawl.snapshotId, lmSeverity: g.severity });
        out.reply.created++;
        continue;
      }
      // The owner's own severity stays: it follows LinkMap only while it is still what LinkMap last sent.
      const follows = cur.severity === severityOf((cur.lmSeverity ?? cur.severity) as FindingGroup["severity"]);
      // Reopened only by findings that are still open: a fixed issue whose findings were all dismissed in LinkMap is not "found again".
      const reopen = cur.status === "fixed" && open > 0;
      const next: Issue = {
        ...cur,
        title,
        count: open,
        evidence: evidenceText(g, crawl),
        lastSeenOn: day,
        lastSnapshotId: crawl.snapshotId,
        lmSeverity: g.severity,
        severity: follows ? sev : cur.severity,
        ...(reopen ? { status: "open" as const, ...statusDates(cur, "open", day) } : {}),
        updatedBy: "linkmap",
        updatedAt: at,
      };
      out.rows.push(next);
      if (reopen) {
        out.reply.reopened++;
        out.foundAgain.push({ issueId: id, note: `${pagesText(open)} in the crawl of ${day} (snapshot ${crawl.snapshotId})` });
      } else out.reply.updated++;
      continue;
    }
    // Nothing found for this rule.
    if (!cur || cur.status === "fixed" || cur.status === "wontfix") continue;
    if (fixReason) {
      out.reply.ignored.push({ rule: g.rule, reason: fixReason });
      continue;
    }
    out.rows.push({
      ...cur,
      title,
      count: 0,
      status: "fixed",
      ...statusDates(cur, "fixed", day),
      lastVerifiedAt: crawl.crawledAt,
      verifiedHow: `LinkMap's crawl ${crawl.snapshotId}: none left`,
      evidence: `Fixed by evidence: LinkMap's crawl of ${day} (snapshot ${crawl.snapshotId}, ${crawl.pages} pages${crawl.complete ? ", complete" : ""}) found no page with this problem. Before: ${cur.count ?? "?"} pages.`,
      lmSeverity: g.severity,
      updatedBy: "linkmap",
      updatedAt: at,
    });
    out.pages.set(id, { total: 0, items: [], fix: g.fix });
    out.reply.fixed++;
  }
  return out;
}

/** What LinkMap reads back for each crawl-found issue (contract §12.3): `{rule, status, fixedOn, wontFix}`, and a few extra keys it ignores. */
export function findingsReadBack(issues: readonly Issue[]): { rule: string; status: Issue["status"]; fixedOn: string | null; wontFix: boolean; issueId: string; count: number | null; lastSeenOn: string | null }[] {
  return issues
    .filter((i) => i.rule && i.sourceTool === "linkmap")
    .map((i) => ({ rule: i.rule as string, status: i.status, fixedOn: i.fixedOn ?? null, wontFix: i.status === "wontfix", issueId: i.id, count: i.count ?? null, lastSeenOn: i.lastSeenOn ?? null }))
    .sort((a, b) => a.rule.localeCompare(b.rule));
}
