// ---------------------------------------------------------------------------
// Work items — one model for "what I plan to do", "what I'm doing", and
// crucially "what I DID, on what date, and what happened after".
//
// Why one table rather than a fourth alongside the three that already exist:
// gamePlanItem covers only kind "keyword" | "page", linkAction covers only
// links and domains, annotation is a dated label with no status at all, and
// NOTHING covers on-page work — schema, headings, internal links, entity, GMB.
// Three status vocabularies across two shapes already make "what do I owe this
// client next" unanswerable; adding a fourth silo would make it worse.
//
// The field that earns this table its place is `doneOn` paired with `observed`.
// Task management is commoditised — ClickUp does it better than this ever will.
// What no off-the-shelf tool can do is sit the intervention next to the outcome,
// because only RankLens holds the outcome: rankFact's per-day positions, the GSC
// history, the backlink and SERP records. A dated intervention is what turns
// "rankings improved" into "rankings improved after this specific change", and
// across 18 clients it is the only way to ever learn which interventions
// actually move a local shop.
//
// Deliberately NOT built here: assignees, comments, attachments, dependencies,
// sub-tasks, time tracking. Every one of those is a step toward maintaining a
// worse ClickUp. If work needs to be delegated it should be pushed OUT.
//
// Honesty note carried into the UI: `doneOn` and `observed` are self-entered.
// They are worth keeping for the operator's own learning and they beat memory,
// but they are self-attestation and the app must not present them as proof.
// ---------------------------------------------------------------------------

import type { Provenance } from "../provenance.ts";

/** Broad grouping — what the report deck's on-page/off-page split needs. */
export type WorkArea = "onpage" | "offpage" | "technical" | "content" | "gmb" | "reporting";

export type WorkStatus = "planned" | "doing" | "done" | "dropped";
export type WorkPriority = "low" | "medium" | "high";

/** What the item is about, when it is about something specific. */
export type WorkSubjectKind = "site" | "page" | "keyword" | "domain";

export interface WorkItem extends Provenance {
  packageId?:string;
  packageQuantity?:number;
  packageUnit?:string;
  id: string;
  projectId: string;
  area: WorkArea;
  /** A key from WORK_KINDS — kept as a string so a new kind needs no migration. */
  kind: string;
  title: string;
  subjectKind: WorkSubjectKind;
  /** Empty for "site". A url, a query, or a domain key otherwise. */
  subjectValue?: string;
  status: WorkStatus;
  priority: WorkPriority;
  /**
   * yyyy-mm — which month this is planned for, which is what makes a PLAN
   * rather than a backlog. A backlog is an unordered pile; a plan says when.
   */
  plannedFor?: string;
  /**
   * yyyy-mm-dd, optional: the day it is due, inside `plannedFor`'s month. When set, "overdue" counts from that day, not from the
   * month turning. Cleared by moving the item to another month (unless a day in the new month is given).
   */
  dueOn?: string;
  /** yyyy-mm-dd. Set when status becomes "done" — the dated intervention. */
  doneOn?: string;
  /** Owner-confirmed completion month when the day is unknown. */
  doneMonth?: string;
  /** yyyy-mm-dd: the day the work started. Optional; with `startedMonth` it lets a report say "October to November 2026". */
  startedOn?: string;
  /** yyyy-mm: the month the work started, when the day is not known. */
  startedMonth?: string;
  /** yyyy-mm: which month's client report shows this item. Unset: the month it finished (doneOn's month, or doneMonth). */
  reportMonth?: string;
  /** The press release this item records (one work item per release). */
  prReleaseId?: string;
  deliveredCount?: number;
  /** What changed afterwards, in the operator's own words. Self-reported. */
  observed?: string;
  notes?: string;
  /**
   * Set when the item was created by applying a playbook.
   *
   * Carrying it on the item is what makes the cross-client grid possible — the
   * grid asks "every item for this campaign in this month" across all clients,
   * which is one indexed read rather than 34.
   */
  playbookId?: string;
  /** Which step of that playbook, so a step maps to a grid column. */
  stepKey?: string;
  /**
   * The plain line a client reads in their report ("Combined the Estero page into the Estero one and redirected it …"), written when the
   * item is created and editable by the owner. It passes the hard-rule guard (no agency name, no disavow) before it is stored.
   */
  clientLine?: string;
  /** How the item came to be done: "evidence" (something RankLens or LinkMap saw: see `proof`) or "owner" (a person ticked it). Absent: old items, treated as the owner's. */
  doneBy?: "evidence" | "owner";
  /** What was seen, when the item was marked done by evidence (the date is the day it was seen). */
  proof?: WorkProof;
  /** A check RankLens can run to prove the item done by itself (today: that a redirect works). `lastResult` is the latest try. */
  check?: WorkCheck;
  /** "linkmap" when the item came from a LinkMap suggestion or page change the operator approved (lib/linkmap/decisions.ts). */
  source?: string;
  /** The keyword a LinkMap page change was for. */
  keyword?: string;
  /** Why LinkMap said so. */
  reason?: string;
  /** The competitor pages it pointed at. */
  evidenceUrls?: string[];
  /** Internal commitment metadata. A proposed rule is not an agreed deadline. */
  owner?: string;
  planStatus?: "proposed" | "approved" | "recorded";
  targetService?: string;
  cadence?: string;
  dueRule?: string;
  policyVersion?: string;
  completionStage?: "configuration" | "first-result" | "research" | "monitoring" | "implementation" | "publication";
  originalEventIds?: string[];
  /** The "show in client report" switch: false keeps the item out of every client report. Unset or true: shown. */
  reportEligible?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ProofSource = "placement" | "press" | "gbp-change" | "gbp-replies" | "redirect" | "crawl" | "saved-action" | "stored-result" | "baseline" | "recorded-external";
export interface WorkProof {
  source: ProofSource;
  /** yyyy-mm-dd: the day it was seen. */
  at: string;
  url?: string;
  before?: string;
  after?: string;
  note?: string;
  eventId?: string;
  eventIds?: string[];
  targets?: string[];
  actor?: string;
  ownership?: "agency" | "unknown" | "client" | "third-party";
  stage?: WorkItem["completionStage"];
  evidence?: string;
}
export interface WorkCheck {
  kind: "redirect";
  from: string;
  to: string;
  lastResult?: { at: number; ok: boolean; detail: string };
}

export interface WorkKind {
  key: string;
  label: string;
  area: WorkArea;
  /** Default subject, so adding an item is one click rather than a form. */
  subject: WorkSubjectKind;
}

/**
 * The vocabulary. Chosen to match how the work is actually talked about with
 * clients and in the monthly deck, not how it is implemented.
 */
export const WORK_KINDS: WorkKind[] = [
  { key: "technical", label: "Technical SEO", area: "technical", subject: "site" },
  // --- on-page ---
  { key: "entity", label: "Homepage entity / about", area: "onpage", subject: "site" },
  { key: "internal-links", label: "Internal links", area: "onpage", subject: "page" },
  { key: "schema", label: "Schema markup", area: "onpage", subject: "page" },
  { key: "headings", label: "Headings (H1/H2)", area: "onpage", subject: "page" },
  { key: "title-meta", label: "Title & meta description", area: "onpage", subject: "page" },
  { key: "copy", label: "On-page copy", area: "onpage", subject: "page" },
  { key: "images", label: "Images & alt text", area: "onpage", subject: "page" },
  { key: "nap", label: "NAP / contact consistency", area: "onpage", subject: "site" },
  { key: "socials", label: "Collect social profiles", area: "onpage", subject: "site" },
  { key: "schema-sameas", label: "Advanced schema (sameAs / socials)", area: "onpage", subject: "site" },
  { key: "homepage-fixes", label: "Homepage on-page fixes", area: "onpage", subject: "site" },

  // --- content ---
  { key: "new-page", label: "New page", area: "content", subject: "page" },
  { key: "service-page", label: "Service page", area: "content", subject: "page" },
  { key: "location-page", label: "Location page", area: "content", subject: "page" },
  { key: "blog", label: "Blog post", area: "content", subject: "keyword" },
  { key: "faq", label: "FAQ content", area: "content", subject: "page" },

  // --- technical ---
  { key: "indexing", label: "Indexing / crawl fix", area: "technical", subject: "page" },
  { key: "redirect", label: "Redirect", area: "technical", subject: "page" },
  { key: "speed", label: "Page speed", area: "technical", subject: "page" },
  { key: "sitemap", label: "Sitemap / robots", area: "technical", subject: "site" },
  { key: "canonical", label: "Canonical / duplicates", area: "technical", subject: "page" },

  // --- off-page ---
  { key: "outreach", label: "Link outreach", area: "offpage", subject: "domain" },
  { key: "citation", label: "Citation / directory", area: "offpage", subject: "domain" },
  { key: "guest-post", label: "Guest post", area: "offpage", subject: "domain" },
  { key: "link-purchase", label: "Paid placement", area: "offpage", subject: "domain" },
  { key: "disavow", label: "Disavow / cleanup", area: "offpage", subject: "domain" },
  { key: "force-index", label: "Force-index a link", area: "offpage", subject: "domain" },
  { key: "pr", label: "PR / press release", area: "offpage", subject: "site" },
  { key: "cloud-links", label: "Cloud links", area: "offpage", subject: "site" },
  { key: "citations-campaign", label: "Citations campaign", area: "offpage", subject: "site" },
  { key: "gbp-links", label: "Google listing links", area: "offpage", subject: "site" },

  // --- GMB ---
  { key: "gmb-categories", label: "GBP categories", area: "gmb", subject: "site" },
  { key: "gmb-services", label: "GBP services", area: "gmb", subject: "site" },
  { key: "gmb-post", label: "GBP post", area: "gmb", subject: "site" },
  { key: "gmb-photos", label: "GBP photos", area: "gmb", subject: "site" },
  { key: "gmb-reviews", label: "Review request / reply", area: "gmb", subject: "site" },
  { key: "gmb-hours", label: "GBP hours / info", area: "gmb", subject: "site" },

  { key: "tracking-setup", label: "Tracking setup", area: "technical", subject: "site" },
  { key: "tracking-first-result", label: "First tracking result", area: "reporting", subject: "site" },
  { key: "monitoring-summary", label: "Stored monitoring checks", area: "reporting", subject: "site" },
  { key: "keyword-research", label: "Service and keyword research", area: "reporting", subject: "site" },
  { key: "baseline-saved", label: "Saved starting point", area: "reporting", subject: "site" },

  // --- reporting / client comms ---
  // Its own area rather than a note on something else: sending the monthly
  // report is a deliverable with a deadline, it recurs, and it is the single
  // thing most often missed across a large client list. It earns a column.
  { key: "monthly-report", label: "Monthly SEO report", area: "reporting", subject: "site" },
  { key: "client-call", label: "Client call / check-in", area: "reporting", subject: "site" },
  { key: "audit", label: "Audit / review", area: "reporting", subject: "site" },
  // Recorded only when the work was done; the monthly report prints a plain line for each (src/lib/report/progressLines.ts).
  { key: "ai-sources", label: "AI: websites AI tools cite", area: "reporting", subject: "site" },
  { key: "ai-compare", label: "AI: named vs nearby competitors", area: "reporting", subject: "site" },
  { key: "map-report", label: "Local area map report", area: "reporting", subject: "site" },
];

export const WORK_KIND_BY_KEY = new Map(WORK_KINDS.map((k) => [k.key, k]));

export const AREA_LABEL: Record<WorkArea, string> = {
  onpage: "On-page",
  content: "Content",
  technical: "Technical",
  offpage: "Off-page",
  gmb: "Google Business",
  reporting: "Reporting",
};

/** Order used everywhere the areas are grouped, so the UI never reshuffles. */
export const AREA_ORDER: WorkArea[] = ["onpage", "content", "technical", "offpage", "gmb", "reporting"];

export const STATUS_LABEL: Record<WorkStatus, string> = {
  planned: "Planned",
  // Stored as "doing"; the screen and the tools say "In progress".
  doing: "In progress",
  done: "Done",
  dropped: "Dropped",
};

export function kindLabel(kind: string): string {
  return WORK_KIND_BY_KEY.get(kind)?.label ?? kind;
}
