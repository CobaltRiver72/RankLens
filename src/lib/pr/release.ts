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
// ---------------------------------------------------------------------------
import { PR_LOCKED_FIELDS, PR_LOCKED_STATUSES, type CheckFinding, type PrRelease, type PrStatus } from "../placement/types.ts";
import { prViolations } from "../placement/guards.ts";

export type ReleaseCopy = Pick<PrRelease, "headline" | "subheadline" | "dateline" | "body" | "boilerplate" | "contact" | "links" | "images">;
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

/** What a fact check says, from its facts: pass only when every fact passes and there is at least one. */
export function factCheckFrom(facts: FactCheck["facts"], now: number): FactCheck {
  return { checkedAt: now, result: facts.length > 0 && facts.every((f) => f.pass) ? "pass" : "fail", facts };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Which locked copy fields a patch would change on this release. */
export function copyFieldsChanged(release: Partial<PrRelease>, patch: Partial<ReleaseCopy>): string[] {
  return PR_LOCKED_FIELDS.filter((f) => f in patch && !same(release[f], patch[f]));
}

export interface PrPatch extends Partial<ReleaseCopy> {
  factCheck?: FactCheck;
  distribution?: PrRelease["distribution"];
}

/**
 * Apply an edit to a release. Copy is refused once it is locked (say so, and
 * point at a new version); a change to the copy of a draft drops its fact
 * check unless the same edit brings a new one. Distribution and the fact check
 * can be recorded at any stage: they are not part of the locked copy.
 */
export function applyPrPatch(release: PrRelease, patch: PrPatch, now: number, actor: string): PrRelease {
  const changed = copyFieldsChanged(release, patch);
  if (changed.length && isLocked(release.status)) {
    throw new Error(`Version ${release.version} is ${release.status}: its copy is locked (${changed.join(", ")}). Start a new version with create_pr_release and approve that.`);
  }
  const next: PrRelease = { ...release, updatedAt: now, updatedBy: actor };
  for (const f of PR_LOCKED_FIELDS) if (f in patch && patch[f] !== undefined) (next as unknown as Record<string, unknown>)[f] = patch[f];
  if (patch.factCheck) next.factCheck = patch.factCheck;
  else if (changed.length && release.factCheck) delete next.factCheck;
  if (patch.distribution) next.distribution = { ...release.distribution, ...patch.distribution };
  return next;
}

/** The next version of a month's release, as a draft: the copy carries over, the fact check and approval do not. */
export function nextVersion(base: PrRelease, latestVersion: number, patch: PrPatch, ids: { id: string }, now: number, actor: string): PrRelease {
  const copy: Partial<ReleaseCopy> = {};
  for (const f of PR_LOCKED_FIELDS) (copy as Record<string, unknown>)[f] = patch[f] ?? base[f];
  return {
    id: ids.id,
    projectId: base.projectId,
    month: base.month,
    version: latestVersion + 1,
    previousId: base.id,
    status: "draft",
    ...(copy as ReleaseCopy),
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
  if (!release.factCheck) warnings.push("Approved without a recorded fact check (SOP-Press-Release-Verification).");
  if (!release.links?.length) warnings.push("The release has no link to the client.");
  return { ok: blockers.length === 0, blockers, warnings };
}

/** The approved row: locked from here on. Warnings become findings on the release. */
export function approveRelease(release: PrRelease, approvedBy: string, now: number, actor: string): PrRelease {
  const review = reviewForApproval(release);
  if (!review.ok) throw new Error(review.blockers.join(" "));
  const findings: CheckFinding[] = [
    ...(release.findings ?? []).filter((f) => f.check !== "fact-statement"),
    ...review.warnings.filter((w) => /fact check/.test(w)).map((message): CheckFinding => ({ check: "fact-statement", level: "warning", message })),
  ];
  return { ...release, status: "approved", approvedAt: now, approvedBy: approvedBy.trim(), ...(findings.length ? { findings } : {}), updatedAt: now, updatedBy: actor };
}

/** Earlier versions of the same month that a newly approved one replaces: drafts and approved-but-unsent. */
export function supersededBy<T extends PrRelease>(versions: readonly T[], approved: PrRelease, now: number, actor: string): T[] {
  return versions
    .filter((v) => v.id !== approved.id && v.projectId === approved.projectId && v.month === approved.month && v.version < approved.version && (v.status === "draft" || v.status === "approved"))
    .map((v) => ({ ...v, status: "superseded" as const, updatedAt: now, updatedBy: actor }));
}

const ORDER: PrStatus[] = ["draft", "approved", "sent", "published"];

/** Sent and published: forward only, and only from an approved release. */
export function advanceStatus(release: PrRelease, to: "sent" | "published", now: number, actor: string): PrRelease {
  if (release.status === "superseded") throw new Error(`Version ${release.version} was superseded by a later version.`);
  if (ORDER.indexOf(release.status) < ORDER.indexOf("approved")) throw new Error(`Version ${release.version} is a draft: approve it before marking it ${to}.`);
  if (ORDER.indexOf(to) <= ORDER.indexOf(release.status)) throw new Error(`Version ${release.version} is already ${release.status}; a release's status only moves forward.`);
  return { ...release, status: to, updatedAt: now, updatedBy: actor };
}

/** What differs between two versions' copy, for the versions list. */
export function releaseDiff(a: Partial<ReleaseCopy>, b: Partial<ReleaseCopy>): string[] {
  return PR_LOCKED_FIELDS.filter((f) => !same(a[f], b[f]));
}
