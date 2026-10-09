// ---------------------------------------------------------------------------
// The issue register: the problems found on a client's site, kept.
//
// Separate from the work plan on purpose. An audit finds forty things; a month
// has room to fix eight. When findings went straight into the plan, the other
// thirty-two lived only in whichever chat or file the audit was written to,
// and the next audit found them again as if for the first time. Here a finding
// is recorded once (a dedupe key makes re-recording it a no-op), carries its
// evidence, and is re-verified rather than re-discovered. Work items point at
// the issues they fix, and an issue lists the work items raised for it.
//
// Pure: types and builders only, no database. The app and the MCP server
// (which loads this file directly through Node's type stripping) share it, so
// an issue made by Claude and one made in the app are the same shape.
// ---------------------------------------------------------------------------

import type { Provenance } from "../provenance.ts";

export const ISSUE_CATEGORIES = [
  "technical",
  "on-page",
  "content",
  "duplication",
  "internal-links",
  "schema",
  "links",
  "gbp",
  "speed",
  "entity",
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const ISSUE_SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export const ISSUE_SOURCES = ["linkmap", "ahrefs", "semrush", "gsc", "infranodus", "live-check", "manual"] as const;
export type IssueSource = (typeof ISSUE_SOURCES)[number];

/**
 * open        — found, not yet confirmed on the live site
 * verified    — confirmed on the live site (see verifiedHow)
 * in-progress — someone is fixing it
 * fixed       — the fix is live (verify again to confirm)
 * wontfix     — decided against; kept so the next audit does not raise it again
 */
export const ISSUE_STATUSES = ["open", "verified", "in-progress", "fixed", "wontfix"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/** Statuses that still need something done. */
export const OPEN_ISSUE_STATUSES: readonly IssueStatus[] = ["open", "verified", "in-progress"];

export const CATEGORY_LABEL: Record<IssueCategory, string> = {
  technical: "Technical",
  "on-page": "On-page",
  content: "Content",
  duplication: "Duplication",
  "internal-links": "Internal links",
  schema: "Schema",
  links: "Links",
  gbp: "Google Business",
  speed: "Speed",
  entity: "Entity",
};

export const SEVERITY_LABEL: Record<IssueSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const STATUS_LABEL: Record<IssueStatus, string> = {
  open: "Open",
  verified: "Verified",
  "in-progress": "In progress",
  fixed: "Fixed",
  wontfix: "Won't fix",
};

export const SOURCE_LABEL: Record<IssueSource, string> = {
  linkmap: "LinkMap",
  ahrefs: "Ahrefs",
  semrush: "Semrush",
  gsc: "Search Console",
  infranodus: "InfraNodus",
  "live-check": "Live check",
  manual: "Manual",
};

export interface Issue extends Provenance {
  id: string;
  projectId: string;
  title: string;
  category: IssueCategory;
  severity: IssueSeverity;
  /** The page it is on, when it is about one page. */
  url?: string;
  /** Anything else it is about (a keyword, a domain, "sitewide"). */
  subject?: string;
  /** Where the evidence lives: a vault file path or a URL. The text itself is `evidence` (Provenance). */
  evidencePath?: string;
  sourceTool: IssueSource;
  status: IssueStatus;
  /** yyyy-mm-dd — when it was first recorded. Never moves. */
  firstSeen: string;
  /** When it was last checked against the live site, and how. */
  lastVerifiedAt?: number;
  verifiedHow?: string;
  /** Work items raised to fix it. The work item does not point back; this list is the link. */
  linkedWorkItemIds: string[];
  notes?: string;
  /**
   * The plain line a client reads about this issue: what was wrong and why it mattered, with no tool's name. Never the title (titles are
   * written for the person running the audit). Without one the report uses a generic line for the category (clientLineOf in month.ts).
   */
  clientLine?: string;
  /** yyyy-mm-dd — the day the status last changed. Set by the app and the MCP when they change a status (statusDates). */
  statusChangedOn?: string;
  /** yyyy-mm-dd — the first day it became fixed. Kept when it is reopened: the reopening is in the history. */
  fixedOn?: string;
  /** yyyy-mm-dd — the day it was set aside (won't fix). Cleared when it is taken out of won't fix. */
  setAsideOn?: string;
  // --- issues LinkMap's crawl found (docs/LINKMAP-API-CONTRACT.md §12; src/lib/issues/findings.ts): one issue per rule per client ---
  /** The LinkMap rule's id (e.g. "missing-meta"). Set only on issues that came from a crawl. */
  rule?: string;
  /** How many pages the rule found in the newest crawl. */
  count?: number;
  /** yyyy-mm-dd — the crawl day it was last seen. */
  lastSeenOn?: string;
  lastSnapshotId?: string;
  /** The severity LinkMap last sent ("notice" is shown as low and left out of client reports). The owner's own severity is kept while it differs from this. */
  lmSeverity?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * The date fields a status change sets, to spread over the issue: `{ ...issue, status, ...statusDates(issue, status, today) }`.
 * Nothing when the status did not change. `fixedOn` is set the first time it becomes fixed and never moves; `setAsideOn` is the day it
 * became won't fix, and goes when it leaves it. The history (server/historyStore.mjs) holds every change either way.
 */
export function statusDates(prev: Pick<Issue, "status" | "fixedOn" | "setAsideOn">, status: IssueStatus, today: string): Partial<Pick<Issue, "statusChangedOn" | "fixedOn" | "setAsideOn">> {
  if (prev.status === status) return {};
  return {
    statusChangedOn: today,
    ...(status === "fixed" && !prev.fixedOn ? { fixedOn: today } : {}),
    ...(status === "wontfix" ? { setAsideOn: today } : prev.setAsideOn ? { setAsideOn: undefined } : {}),
  };
}

/** The severity order used for sorting and rollups, worst first. */
export const SEVERITY_RANK: Record<IssueSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * An issue's id. With a dedupe key it is deterministic, so recording the same
 * finding twice — two sessions, or one re-run — lands on the same row.
 */
export function issueId(projectId: string, dedupeKey: string | undefined, random: () => string): string {
  return dedupeKey ? `iss|${projectId}|${dedupeKey}` : `iss|${random()}`;
}

export interface NewIssueInput extends Provenance {
  projectId: string;
  title: string;
  category: IssueCategory;
  severity: IssueSeverity;
  url?: string;
  subject?: string;
  evidencePath?: string;
  sourceTool?: IssueSource;
  status?: IssueStatus;
  firstSeen?: string;
  notes?: string;
  clientLine?: string;
}

export function buildIssue(input: NewIssueInput, ctx: { now: number; today: string; random: () => string }): Issue {
  const title = input.title.trim();
  if (!title) throw new Error("an issue needs a title");
  return {
    id: issueId(input.projectId, input.dedupeKey, ctx.random),
    projectId: input.projectId,
    title,
    category: input.category,
    severity: input.severity,
    url: input.url?.trim() || undefined,
    subject: input.subject?.trim() || undefined,
    evidence: input.evidence?.trim() || undefined,
    evidencePath: input.evidencePath?.trim() || undefined,
    sourceTool: input.sourceTool ?? "manual",
    status: input.status ?? "open",
    firstSeen: input.firstSeen || ctx.today,
    linkedWorkItemIds: [],
    notes: input.notes?.trim() || undefined,
    clientLine: input.clientLine?.trim() || undefined,
    ...(input.status === "fixed" || input.status === "wontfix" ? statusDates({ status: "open" }, input.status, ctx.today) : {}),
    dedupeKey: input.dedupeKey || undefined,
    createdBy: input.createdBy,
    updatedBy: input.createdBy,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
}

export interface IssueSummary {
  total: number;
  open: number;
  bySeverity: Record<IssueSeverity, number>;
  byCategory: Partial<Record<IssueCategory, number>>;
  byStatus: Record<IssueStatus, number>;
}

/** Counts for a set of issues. `bySeverity` and `byCategory` count open issues only; `byStatus` counts all. */
export function summarizeIssues(issues: readonly Issue[]): IssueSummary {
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  const byStatus = { open: 0, verified: 0, "in-progress": 0, fixed: 0, wontfix: 0 };
  const byCategory: Partial<Record<IssueCategory, number>> = {};
  let open = 0;
  for (const i of issues) {
    byStatus[i.status] = (byStatus[i.status] ?? 0) + 1;
    if (!OPEN_ISSUE_STATUSES.includes(i.status)) continue;
    open++;
    bySeverity[i.severity] = (bySeverity[i.severity] ?? 0) + 1;
    byCategory[i.category] = (byCategory[i.category] ?? 0) + 1;
  }
  return { total: issues.length, open, bySeverity, byCategory, byStatus };
}
