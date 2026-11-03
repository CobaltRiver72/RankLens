// ---------------------------------------------------------------------------
// Monthly press releases, as versions. Pure rules shared by the app, the MCP
// and (through the vault guard in src/lib/placement/guards.ts) the server.
//
//   draft -> approved -> sent -> published         (superseded: replaced by a later version)
//
// * A release's copy is editable only while it is a draft. Once approved it is
//   LOCKED on the server (PR_LOCKED_FIELDS); a change is a new version, which
//   starts as a draft with its own fact check and its own approval.
// * A stored fact check always belongs to the copy as it is now: any edit to
//   the copy drops it, and a new version starts without one.
// * Approval is the operator's decision. The tools preview it and only write
//   with an explicit confirm plus who approved. A fact check that FAILED blocks
//   it; a missing one is allowed, and recorded on the release as a warning.
// * Status only moves forward. Nothing here sets a release back to draft.
// * Who did it is on the record: approval, sent and published each store
//   whether they came from the app or the MCP, and — from the MCP — the
//   user's yes, quoted. Claude does not approve or mark a release sent on its own.
// ---------------------------------------------------------------------------
import { PR_LOCKED_FIELDS, PR_LOCKED_STATUSES, type CheckFinding, type PrRelease, type PrStatus } from "../placement/types.ts";
import { prViolations } from "../placement/guards.ts";
import { normalizeRichPatch } from "./richCopy.ts";

/** The fields the tools add to a release beyond the shared type: who approved it, how, and on what word. */
export type PrReleaseRecord = PrRelease & {
  approvedVia?: "app" | "mcp";
  /** From the MCP: the user's yes, quoted. */
  approvalEvidence?: string;
  sentVia?: "app" | "mcp";
  sentEvidence?: string;
  publishedVia?: "app" | "mcp";
  publishedEvidence?: string;
};

export type Via = { via: "app" | "mcp"; evidence?: string };

export type ReleaseCopy = Pick<PrRelease, "headline" | "subheadline" | "dateline" | "body" | "bodyHtml" | "boilerplate" | "contact" | "links" | "images">;
export type FactCheck = NonNullable<PrRelease["factCheck"]>;

export const isLocked = (status: PrStatus): boolean => PR_LOCKED_STATUSES.includes(status);

/** Releases of one client's month, oldest version first. */
export function releasesOfMonth<T extends Pick<PrRelease, "projectId" | "month" | "version">>(rows: readonly T[], projectId: string, month: string): T[] {
  return rows.filter((r) => r.projectId === projectId && r.month === month).sort((a, b) => a.version - b.version);
}

/** The release that counts for a month: the newest version that has not been superseded (else the newest). */
export function currentRelease<T extends Pick<PrRelease, "status" | "version">>(versions: readonly T[]): T | undefined {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  return sorted.find((r) => r.status !== "superseded") ?? sorted[0];
}

export const isHttpUrl = (s: unknown): boolean => {
  try {
    const u = new URL(String(s));
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

/** Every fact marked as passing has to point at where it was checked: an http(s) evidence URL. */
export function factsWithoutEvidence(facts: FactCheck["facts"]): string[] {
  return facts.filter((f) => f.pass && !isHttpUrl(f.evidenceUrl)).map((f) => f.fact);
}

/**
 * What a fact check says, from its facts: pass only when every fact passes and
 * there is at least one. A passing fact without an http(s) evidence URL is
 * refused: "checked" with nothing to show for it is not a check.
 */
export function factCheckFrom(facts: FactCheck["facts"], now: number): FactCheck {
  const bare = factsWithoutEvidence(facts);
  if (bare.length) throw new Error(`Every passing fact needs an evidence URL (http or https) showing where it was checked. Missing for: ${bare.join("; ")}.`);
  return { checkedAt: now, result: facts.length > 0 && facts.every((f) => f.pass) ? "pass" : "fail", facts };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The optional text fields: "" clears one (and equals not having it). */
const OPTIONAL_TEXT = new Set<string>(["subheadline", "dateline", "bodyHtml", "boilerplate", "contact"]);

/** What a release is aimed at: kept on the release, never part of the locked copy. */
const FOCUS_FIELDS = ["targetKeyword", "focusService", "focusCity"] as const;
const norm = (f: string, v: unknown) => (OPTIONAL_TEXT.has(f) && v === "" ? undefined : v);

/**
 * Which locked copy fields a patch would change on this release. A field that
 * is absent or undefined in the patch is not being changed, and "" on an
 * optional text field is the same as not having it.
 */
export function copyFieldsChanged(release: Partial<PrRelease>, patch: Partial<ReleaseCopy>): string[] {
  return PR_LOCKED_FIELDS.filter((f) => patch[f] !== undefined && !same(norm(f, release[f]), norm(f, patch[f])));
}

export interface PrPatch extends Partial<ReleaseCopy> {
  factCheck?: FactCheck;
  distribution?: PrRelease["distribution"];
  targetKeyword?: string;
  focusService?: string;
  focusCity?: string;
}

/**
 * Apply an edit to a release. Copy is refused once it is locked (say so, and
 * point at a new version); a change to the copy of a draft drops its fact
 * check unless the same edit brings a new one. Distribution and the fact check
 * can be recorded at any stage: they are not part of the locked copy.
 */
export function applyPrPatch(release: PrRelease, rawPatch: PrPatch, now: number, actor: string): PrRelease {
  const patch = normalizeRichPatch(release, rawPatch);
  const changed = copyFieldsChanged(release, patch);
  if (changed.length && isLocked(release.status)) {
    throw new Error(`Version ${release.version} is ${release.status}: its copy is locked (${changed.join(", ")}). Start a new version with create_pr_release and approve that.`);
  }
  const next: PrRelease = { ...release, updatedAt: now, updatedBy: actor };
  for (const f of PR_LOCKED_FIELDS) {
    if (patch[f] === undefined) continue;
    const rec = next as unknown as Record<string, unknown>;
    if (norm(f, patch[f]) === undefined) delete rec[f]; // "" clears an optional field
    else rec[f] = patch[f];
  }
  for (const f of FOCUS_FIELDS) {
    if (patch[f] === undefined) continue;
    if (patch[f] === "") delete next[f]; // "" clears it
    else next[f] = patch[f];
  }
  if (patch.factCheck) next.factCheck = patch.factCheck;
  else if (changed.length && release.factCheck) delete next.factCheck;
  if (patch.distribution) next.distribution = { ...release.distribution, ...patch.distribution };
  return next;
}

/** The next version of a month's release, as a draft: the copy carries over, the fact check and approval do not. */
export function nextVersion(base: PrRelease, latestVersion: number, rawPatch: PrPatch, ids: { id: string }, now: number, actor: string): PrRelease {
  const patch = normalizeRichPatch(base, rawPatch);
  const copy: Partial<ReleaseCopy> = {};
  for (const f of PR_LOCKED_FIELDS) {
    const v = patch[f] ?? base[f];
    if (v !== undefined) (copy as Record<string, unknown>)[f] = v;
  }
  const focus: Partial<Pick<PrRelease, (typeof FOCUS_FIELDS)[number]>> = {};
  for (const f of FOCUS_FIELDS) if ((patch[f] ?? base[f]) !== undefined && (patch[f] ?? base[f]) !== "") focus[f] = patch[f] ?? base[f];
  return {
    id: ids.id,
    projectId: base.projectId,
    month: base.month,
    version: latestVersion + 1,
    previousId: base.id,
    status: "draft",
    ...(copy as ReleaseCopy),
    ...focus,
    ...(patch.factCheck ? { factCheck: patch.factCheck } : {}),
    // The service carries over (same distributor); what was sent and when does not.
    ...(base.distribution?.service || patch.distribution ? { distribution: { ...(base.distribution?.service ? { service: base.distribution.service } : {}), ...patch.distribution } as NonNullable<PrRelease["distribution"]> } : {}),
    createdBy: actor,
    updatedBy: actor,
    createdAt: now,
    updatedAt: now,
  };
}

export interface ApprovalReview {
  ok: boolean;
  /** Reasons approval can't go ahead. */
  blockers: string[];
  /** Said on the release when it is approved anyway. */
  warnings: string[];
}

export function reviewForApproval(release: PrRelease): ApprovalReview {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (release.status !== "draft") blockers.push(`Version ${release.version} is ${release.status}; only a draft can be approved.`);
  if (!release.headline?.trim()) blockers.push("The headline is empty.");
  if (!release.body?.trim()) blockers.push("The body is empty.");
  for (const v of prViolations(release)) blockers.push(v.message);
  if (release.factCheck?.result === "fail") {
    const bad = release.factCheck.facts.filter((f) => !f.pass).map((f) => f.fact);
    blockers.push(`The fact check failed${bad.length ? `: ${bad.join("; ")}` : ""}. Fix the copy (a new fact check is needed) before approving.`);
  }
  if (release.factCheck) {
    const bare = factsWithoutEvidence(release.factCheck.facts);
    if (bare.length) blockers.push(`These passing facts have no evidence URL: ${bare.join("; ")}. Record the fact check again with evidence.`);
  }
  if (!release.factCheck) warnings.push("Approved without a recorded fact check (SOP-Press-Release-Verification).");
  if (!release.links?.length) warnings.push("The release has no link to the client.");
  return { ok: blockers.length === 0, blockers, warnings };
}

/** The approved row: locked from here on. Warnings become findings on the release. */
export function approveRelease(release: PrRelease, approvedBy: string, now: number, actor: string, how: Via): PrReleaseRecord {
  if (how.via === "mcp" && !how.evidence?.trim()) throw new Error("Approving through the MCP needs the user's yes, quoted, as evidence.");
  const review = reviewForApproval(release);
  if (!review.ok) throw new Error(review.blockers.join(" "));
  const findings: CheckFinding[] = [
    ...(release.findings ?? []).filter((f) => f.check !== "fact-statement"),
    ...review.warnings.filter((w) => /fact check/.test(w)).map((message): CheckFinding => ({ check: "fact-statement", level: "warning", message })),
  ];
  return {
    ...release,
    status: "approved",
    approvedAt: now,
    approvedBy: approvedBy.trim(),
    approvedVia: how.via,
    ...(how.evidence?.trim() ? { approvalEvidence: how.evidence.trim() } : {}),
    ...(findings.length ? { findings } : {}),
    updatedAt: now,
    updatedBy: actor,
  };
}

/** Earlier versions of the same month that a newly approved one replaces: drafts and approved-but-unsent. */
export function supersededBy<T extends PrRelease>(versions: readonly T[], approved: PrRelease, now: number, actor: string): T[] {
  return versions
    .filter((v) => v.id !== approved.id && v.projectId === approved.projectId && v.month === approved.month && v.version < approved.version && (v.status === "draft" || v.status === "approved"))
    .map((v) => ({ ...v, status: "superseded" as const, updatedAt: now, updatedBy: actor }));
}

const ORDER: PrStatus[] = ["draft", "approved", "sent", "published"];

/** Sent and published: forward only, and only from an approved release. */
export function advanceStatus(release: PrRelease, to: "sent" | "published", now: number, actor: string, how: Via): PrReleaseRecord {
  if (how.via === "mcp" && !how.evidence?.trim()) throw new Error(`Marking a release ${to} through the MCP needs the user's yes, quoted, as evidence.`);
  if (release.status === "superseded") throw new Error(`Version ${release.version} was superseded by a later version.`);
  if (ORDER.indexOf(release.status) < ORDER.indexOf("approved")) throw new Error(`Version ${release.version} is a draft: approve it before marking it ${to}.`);
  if (ORDER.indexOf(to) <= ORDER.indexOf(release.status)) throw new Error(`Version ${release.version} is already ${release.status}; a release's status only moves forward.`);
  return { ...release, status: to, [`${to}Via`]: how.via, ...(how.evidence?.trim() ? { [`${to}Evidence`]: how.evidence.trim() } : {}), updatedAt: now, updatedBy: actor };
}

/** What differs between two versions' copy, for the versions list. */
export function releaseDiff(a: Partial<ReleaseCopy>, b: Partial<ReleaseCopy>): string[] {
  return PR_LOCKED_FIELDS.filter((f) => !same(a[f], b[f]));
}
