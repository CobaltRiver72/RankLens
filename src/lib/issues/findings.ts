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
//   - text that breaks a hard rule (the agency's name, "disavow") is never stored.
//
// Pure: no database, no network. The server (server/findings.mjs) reads and writes.
// ---------------------------------------------------------------------------

import { ruleBrokenBy } from "../placement/guards.ts";
import { buildIssue, statusDates, type Issue, type IssueCategory, type IssueSeverity } from "./model.ts";

export const FINDING_SEVERITIES = ["critical", "high", "medium", "low", "notice"] as const;
export const FINDING_CATEGORIES = ["technical", "indexability", "links", "on-page"] as const;
/** LinkMap's category → the register's. */
export const CATEGORY_OF: Record<(typeof FINDING_CATEGORIES)[number], IssueCategory> = { technical: "technical", indexability: "technical", links: "links", "on-page": "on-page" };

export const MAX_GROUPS = 200;
export const MAX_ITEMS = 200;
/** How many pages the issue's own evidence text lists; the rest (up to 200) are kept beside it, not in the vault. */
export const INLINE_PAGES = 20;
export const TEXT_CAP = 300;
const EVIDENCE_CAP = 2000;
/** The crawl may be this far ahead of the server's clock (clock skew), no more. */
const FUTURE_MS = 24 * 3_600_000;

export const findingsIssueId = (clientId: string, rule: string) => `lm|${clientId}|${rule}`;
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
  count: number;
  items: FindingItem[];
  dismissed: number;
}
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
 * Check a post. A malformed crawl is a 400; a malformed group is left out and named in `ignored` (the rest of the post stands).
 * Only the first 200 items of a group are kept, with `count` as sent; text is capped at 300 characters; text that breaks a hard rule
 * is dropped (a label that does is a reason to leave the group out).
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
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(rule)) {
      ignored.push({ rule: cap(rule, 100) || "?", reason: "rule must be a short id (letters, digits, - _ . :)" });
      continue;
    }
    if (seen.has(rule)) {
      ignored.push({ rule, reason: "listed twice in this post" });
      continue;
    }
    seen.add(rule);
    if (!(FINDING_CATEGORIES as readonly string[]).includes(g.category as string)) {
      ignored.push({ rule, reason: `category must be one of ${FINDING_CATEGORIES.join(", ")}` });
      continue;
    }
    if (!(FINDING_SEVERITIES as readonly string[]).includes(g.severity as string)) {
      ignored.push({ rule, reason: `severity must be one of ${FINDING_SEVERITIES.join(", ")}` });
      continue;
    }
    const count = nonNegInt(g.count);
    if (count === null) {
      ignored.push({ rule, reason: "count must be a whole number" });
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
    const itemsIn = Array.isArray(g.items) ? (g.items as unknown[]) : [];
    const items: FindingItem[] = [];
    for (const it of itemsIn.slice(0, MAX_ITEMS)) {
      const o = (it ?? {}) as Record<string, unknown>;
      const url = cap(o.url, 500);
      if (!url) continue;
      const detail = cap(o.detail, TEXT_CAP);
      const target = cap(o.target, 500);
      items.push({ url, detail: detail && !ruleBrokenBy(detail) ? detail : null, target: target && !ruleBrokenBy(target) ? target : null });
    }
    const fix = cap(g.fix, 500);
    groups.push({
      rule,
      category: g.category as FindingGroup["category"],
      severity: g.severity as FindingGroup["severity"],
      label,
      fix: fix && !ruleBrokenBy(fix) ? fix : null,
      count,
      items,
      dismissed: nonNegInt(g.dismissed) ?? 0,
    });
  }
  return { crawl, groups, ignored };
}

const severityOf = (s: FindingGroup["severity"]): IssueSeverity => (s === "notice" ? "low" : s);
const pagesText = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

/** The evidence text of an issue: what was found, on which pages (the first few), the fix and the crawl. */
export function evidenceText(g: FindingGroup, crawl: FindingsCrawl): string {
  const shown = g.items.slice(0, INLINE_PAGES);
  const list = shown.map((i) => `${i.url}${i.detail ? ` (${i.detail})` : ""}`).join("; ");
  const more = g.count > shown.length ? `; and ${g.count - shown.length} more` : "";
  const text = [
    `${g.label}: ${pagesText(g.count)} in the crawl of ${crawlDayOf(crawl.crawledAt)} (snapshot ${crawl.snapshotId}, ${crawl.pages} pages${crawl.complete ? "" : ", an incomplete crawl"}).`,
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
    const title = `${g.label}: ${pagesText(g.count)}`;
    if (g.count > 0) {
      const sev = severityOf(g.severity);
      out.pages.set(id, { total: g.count, items: g.items, fix: g.fix });
      if (!cur) {
        const row = buildIssue(
          { projectId: o.projectId, title, category: CATEGORY_OF[g.category], severity: sev, subject: g.rule, evidence: evidenceText(g, crawl), sourceTool: "linkmap", firstSeen: day, createdBy: "linkmap", dedupeKey: `lm:${g.rule}` },
          { now: at, today: day, random: () => id },
        );
        out.rows.push({ ...row, id, rule: g.rule, count: g.count, lastSeenOn: day, lastSnapshotId: crawl.snapshotId, lmSeverity: g.severity });
        out.reply.created++;
        continue;
      }
      // The owner's own severity stays: it follows LinkMap only while it is still what LinkMap last sent.
      const follows = cur.severity === severityOf((cur.lmSeverity ?? cur.severity) as FindingGroup["severity"]);
      const reopen = cur.status === "fixed";
      const next: Issue = {
        ...cur,
        title,
        count: g.count,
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
        out.foundAgain.push({ issueId: id, note: `${pagesText(g.count)} in the crawl of ${day} (snapshot ${crawl.snapshotId})` });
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

/** What LinkMap reads back for each crawl-found issue (contract §12.3). */
export function findingsReadBack(issues: readonly Issue[]): { rule: string; issueId: string; status: Issue["status"]; fixedOn: string | null; setAside: boolean; count: number | null; lastSeenOn: string | null }[] {
  return issues
    .filter((i) => i.rule && i.sourceTool === "linkmap")
    .map((i) => ({ rule: i.rule as string, issueId: i.id, status: i.status, fixedOn: i.fixedOn ?? null, setAside: i.status === "wontfix", count: i.count ?? null, lastSeenOn: i.lastSeenOn ?? null }))
    .sort((a, b) => a.rule.localeCompare(b.rule));
}
