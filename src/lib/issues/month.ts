// ---------------------------------------------------------------------------
// "Site issues this month" (docs/ISSUES-HISTORY-PLAN.md §2, §3): what was found, what was fixed, what is still open and what was set aside in
// a month, built from the issue register and its history, in the words a client reads.
//
// The client report never shows an issue's title, a tool's name or an internal note: each issue is told as one plain line (its own
// `clientLine`, else a standard line for its category), through the hard-rule guard (no agency name, no "disavow"). "How it was checked" is
// "checked on the live site" or "marked fixed", never the method. "What Google did after" is read with the rules "Did it work?" uses
// (src/lib/work/results.ts): an issue with a fixed day is treated as work done that day on its page, keyword or the whole site.
//
// Pure. The monthly report (src/lib/report/monthly.ts), the frozen snapshot part (snapshot.ts) and the MCP load it.
// ---------------------------------------------------------------------------

import { CATEGORY_LABEL, OPEN_ISSUE_STATUSES, SEVERITY_RANK, type Issue, type IssueCategory, type IssueSeverity } from "./model.ts";
import { dayOfMs, fixedDay, setAsideDay, statusOn, type IssueEvent } from "./history.ts";
import { VERDICT_TEXT, type WorkLike, type WorkVerdict } from "../work/results.ts";
import { pageLabel, safeLine } from "../report/evidence.ts";

const OPEN = OPEN_ISSUE_STATUSES as readonly string[];
const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
const DAY = 86_400_000;

/** The first and last day of a yyyy-mm month. */
export function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}
export const monthLabelOf = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

// --- the plain line a client reads ---------------------------------------------------------------------------------------------------

const where = (url?: string) => (url ? ` on your ${pageLabel(url) === "home" ? "home page" : `${pageLabel(url)} page`}` : "");

const CATEGORY_LINE: Record<IssueCategory, (w: string) => string> = {
  technical: (w) => `A technical problem${w} that could stop Google from reading it properly.`,
  "on-page": (w) => `A title, heading or description problem${w} that made it harder to see what the page is about.`,
  content: (w) => `Thin or unclear content${w}.`,
  duplication: (w) => `Duplicate content${w} that could split Google's attention between two pages.`,
  "internal-links": (w) => `Missing or broken links between your own pages${w}.`,
  schema: (w) => `Missing or incorrect structured data${w}, which helps Google show the business properly.`,
  links: () => "A problem with the links pointing to the site that could weaken its standing with Google.",
  gbp: () => "A problem on the Google Business Profile that affects how the business shows on the map.",
  speed: (w) => `A slow-loading page${w} that could frustrate visitors and rank worse.`,
  entity: () => "Missing or inconsistent business details that help Google recognise the business.",
};

/** A tool's name in a client line is a reason to use the standard line instead. (RankLens itself is named in reports, so it is not here.) */
const TOOL_RE = /\b(link\s?map|ahrefs|semrush|infranodus|mangools|dataforseo|serper|screaming\s?frog|claude)\b/i;

/** The standard line for an issue's category and page. */
// An issue recorded before a category was renamed, or by an older app, can carry one this table doesn't know: it gets the plain
// fallback line, never a crash (PM review 2026-10-09: an unknown category made building the monthly report fail).
const FALLBACK_LINE = (w: string) => `A problem on the website${w} that was found and recorded for fixing.`;
export const genericLine = (i: Pick<Issue, "category" | "url">) => (CATEGORY_LINE[i.category] ?? FALLBACK_LINE)(where(i.url));

/** What a client reads about an issue: its own line when it has a clean one, else the standard line. Never the title. */
export function clientLineOf(i: Pick<Issue, "category" | "url" | "clientLine">): string {
  const generic = genericLine(i);
  const own = i.clientLine?.trim();
  return safeLine(own && !TOOL_RE.test(own) ? own : generic, generic);
}

/** How it was checked, in a client's words: no method, no tool. */
export function checkedText(i: Pick<Issue, "lastVerifiedAt" | "verifiedHow">): string {
  return i.lastVerifiedAt && i.verifiedHow ? `checked on the live site, ${dayOfMs(i.lastVerifiedAt)}` : "marked fixed";
}

// --- the month ------------------------------------------------------------------------------------------------------------------------

export interface IssueRef {
  id: string;
  line: string;
  severity: IssueSeverity;
  category: IssueCategory;
  categoryLabel: string;
  foundOn: string;
  fixedOn?: string;
  checked?: string;
}

export interface IssueAfterLine {
  id: string;
  line: string;
  fixedOn: string;
  /** About how many days after the fix the reading was made (28, 56 or 90). */
  after: number;
  verdict: WorkVerdict;
  verdictText: string;
  note: string;
}

export interface IssuesMonth {
  month: string;
  /** The last day of the month: the day "still open" is read as of. */
  asOf: string;
  found: { total: number; bySeverity: Record<IssueSeverity, number>; items: IssueRef[] };
  fixed: { total: number; items: IssueRef[] };
  /** Open at the end of the month, worst first; every severity counted, the high and critical ones listed. */
  stillOpen: { total: number; openHighOrCritical: number; items: IssueRef[] };
  /** A count only: why an issue was set aside is internal. */
  setAside: number;
  /** What Google did after earlier fixes, where it can be read. */
  after: IssueAfterLine[];
}

/** A crawl's "notice" is a low-key observation, and "waf-blocked" is LinkMap being refused by a firewall, not a fault of the site: both are left out of what a client reads and counts. */
export const isClientIssue = (i: Pick<Issue, "lmSeverity"> & Partial<Pick<Issue, "rule">>) => i.lmSeverity !== "notice" && i.rule !== "waf-blocked";

const READ = new Set<WorkVerdict>(["improved", "declined", "flat", "mixed"]);
const inMonth = (d: string | null | undefined, b: { start: string; end: string }) => !!d && d >= b.start && d <= b.end;

const refOf = (i: Issue, fixedOn: string | null): IssueRef => ({
  id: i.id,
  line: clientLineOf(i),
  severity: i.severity,
  category: i.category,
  categoryLabel: CATEGORY_LABEL[i.category],
  foundOn: i.firstSeen,
  ...(fixedOn ? { fixedOn, checked: checkedText(i) } : {}),
});
const worst = (a: IssueRef, b: IssueRef) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.foundOn.localeCompare(b.foundOn) || a.line.localeCompare(b.line);

/**
 * The day an issue was fixed in the month, when it still was fixed at the month's end: the last time it became fixed in the month (a re-fix
 * counts), else null. Reopened before the month ended, it isn't reported as fixed. `fixedOn` keeps only the first fix, so the history decides
 * when there is one; without it, the issue's own dates.
 */
function fixedInMonth(i: Issue, events: readonly IssueEvent[], b: { start: string; end: string }): string | null {
  const mine = events.filter((e) => e.issueId === i.id && (e.kind === "status" || e.kind === "created"));
  const days = mine.length ? mine.filter((e) => e.kind === "status" && e.after === "fixed").map((e) => e.day) : i.fixedOn ? [i.fixedOn] : [];
  const inside = days.filter((d) => inMonth(d, b)).sort();
  if (!inside.length) return null;
  const stillFixed = mine.length ? statusOn(i, events, b.end) === "fixed" : i.status === "fixed" || (!!i.statusChangedOn && i.statusChangedOn > b.end);
  return stillFixed ? inside[inside.length - 1] : null;
}

/**
 * One client's month. `issues` and `events` are that client's; `after` holds the "what Google did after" readings by issue id, when computed
 * (results.ts, through `issueAsWork`). Null when nothing happened to any issue in the month and none is open.
 */
export function buildIssuesMonth(o: { issues: readonly Issue[]; events: readonly IssueEvent[]; month: string; after?: Record<string, { verdict: WorkVerdict; note: string }> }): IssuesMonth | null {
  const b = monthBounds(o.month);
  const issues = o.issues.filter(isClientIssue);
  const bySeverity: Record<IssueSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  const found: IssueRef[] = [];
  const fixed: IssueRef[] = [];
  const open: { issue: Issue; ref: IssueRef }[] = [];
  let setAside = 0;
  const afterLines: IssueAfterLine[] = [];
  const endMs = Date.parse(`${b.end}T00:00:00Z`);
  for (const i of issues) {
    const fx = fixedDay(i, o.events);
    if (inMonth(i.firstSeen, b)) {
      found.push(refOf(i, null));
      bySeverity[i.severity]++;
    }
    const fxMonth = fixedInMonth(i, o.events, b);
    if (fxMonth) fixed.push(refOf(i, fxMonth));
    if (inMonth(setAsideDay(i, o.events), b) && statusOn(i, o.events, b.end) === "wontfix") setAside++;
    const st = statusOn(i, o.events, b.end);
    if (st && OPEN.includes(st)) open.push({ issue: i, ref: refOf(i, null) });
    const r = o.after?.[i.id];
    if (r && READ.has(r.verdict) && fx) {
      const age = Math.round((endMs - Date.parse(`${fx}T00:00:00Z`)) / DAY);
      const win = [28, 56, 90].find((d) => Math.abs(age - d) <= 10);
      if (win) afterLines.push({ id: i.id, line: clientLineOf(i), fixedOn: fx, after: win, verdict: r.verdict, verdictText: VERDICT_TEXT[r.verdict], note: r.note });
    }
  }
  const high = open.filter((x) => x.issue.severity === "high" || x.issue.severity === "critical").map((x) => x.ref).sort(worst);
  if (!found.length && !fixed.length && !open.length && !setAside) return null;
  return {
    month: o.month,
    asOf: b.end,
    found: { total: found.length, bySeverity, items: found.sort(worst) },
    fixed: { total: fixed.length, items: fixed.sort((a, c) => (a.fixedOn as string).localeCompare(c.fixedOn as string) || worst(a, c)) },
    stillOpen: { total: open.length, openHighOrCritical: high.length, items: high },
    setAside,
    after: afterLines.sort((a, c) => a.after - c.after || a.fixedOn.localeCompare(c.fixedOn)).slice(0, 12),
  };
}

/** The lines this section adds to a report's "This month in short": only what the month's records back. */
export function issuesHeadline(m: IssuesMonth): string[] {
  const out: string[] = [];
  if (m.fixed.total) out.push(`${m.fixed.total} site issue${m.fixed.total === 1 ? " was" : "s were"} fixed.`);
  return out;
}

// --- "what Google did after": an issue as finished work ----------------------------------------------------------------------------------

/**
 * An issue as the "Did it work?" code reads work: done on its fixed day, on its page when it has one, else on a tracked keyword it names,
 * else on the whole site. Null when it was never fixed.
 */
export function issueAsWork(i: Issue, fixedOn: string | null, trackedKeywords: ReadonlySet<string> = new Set()): (WorkLike & { doneOn: string }) | null {
  if (!isDay(fixedOn)) return null;
  const subject = i.subject?.trim() ?? "";
  const kw = subject && trackedKeywords.has(subject.toLowerCase().replace(/\s+/g, " "));
  return {
    id: i.id,
    projectId: i.projectId,
    kind: "issue",
    title: i.title,
    status: "done",
    subjectKind: i.url ? "page" : kw ? "keyword" : "site",
    ...(i.url ? { subjectValue: i.url } : kw ? { subjectValue: subject } : {}),
    doneOn: fixedOn,
  };
}

/** The most readings a report asks the Search Console store for. */
export const AFTER_CAP = 10;

// --- the section as HTML --------------------------------------------------------------------------------------------------------------------

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** The "Site issues this month" section of the client report. Empty when there is nothing to say. */
export function renderIssuesMonthHtml(m: IssuesMonth | null | undefined, monthLabel: string): string {
  if (!m) return "";
  const kpi = (label: string, value: string, sub = "") => `<div class="kpi"><div class="kl">${esc(label)}</div><div class="kv">${esc(value)}</div>${sub ? `<div class="kc">${esc(sub)}</div>` : ""}</div>`;
  const sev = (["critical", "high", "medium", "low"] as const).filter((s) => m.found.bySeverity[s]).map((s) => `${m.found.bySeverity[s]} ${s}`).join(", ");
  const parts: string[] = [];
  parts.push(`<div class="kpis">${kpi("Found", String(m.found.total), sev)}${kpi("Fixed", String(m.fixed.total))}${kpi("Open at month end", String(m.stillOpen.total), m.stillOpen.openHighOrCritical ? `${m.stillOpen.openHighOrCritical} high priority` : "")}${m.setAside ? kpi("Set aside", String(m.setAside)) : ""}</div>`);
  if (m.fixed.items.length) parts.push(`<h3>Fixed</h3><ul class="work">${m.fixed.items.map((x) => `<li><span class="d">${esc(x.fixedOn)}</span> <strong>${esc(x.line)}</strong> <span class="tag">${esc(x.checked ?? "marked fixed")}</span></li>`).join("")}</ul>`);
  if (m.stillOpen.items.length) parts.push(`<h3>Still open, high priority</h3><ul class="work">${m.stillOpen.items.map((x) => `<li><strong>${esc(x.line)}</strong> <span class="sub">found ${esc(x.foundOn)}</span></li>`).join("")}</ul>`);
  if (m.after.length) {
    parts.push(`<h3>What Google did after earlier fixes</h3><p class="sub">Fixes made about 4, 8 and 13 weeks ago, read against Search Console. Indicative: other things change at the same time.</p><div class="table-wrap"><table><thead><tr><th>Fix</th><th>Done</th><th class="n">Read after</th><th>What the numbers say</th></tr></thead><tbody>${m.after.map((a) => `<tr><td>${esc(a.line)}</td><td class="d">${esc(a.fixedOn)}</td><td class="n">${a.after} days</td><td><strong>${esc(a.verdictText)}</strong><div class="sub">${esc(a.note)}</div></td></tr>`).join("")}</tbody></table></div>`);
  }
  return `<section><h2>Site issues this month</h2><p class="sub">Problems found on the website and what was done about them in ${esc(monthLabel)}. Open issues are as at ${esc(m.asOf)}.</p>${parts.join("")}</section>`;
}
