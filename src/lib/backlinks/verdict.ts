// ---------------------------------------------------------------------------
// Manual link verdicts — what YOU found when you opened the page yourself.
//
// The automatic signals each answer a narrower question than "is this link any
// good": linkLive is the crawler tools' opinion from their CSV "lost" column,
// pageIndexed is about Google, and the live fetch records httpStatus and
// linkFound but nothing reads them. None of that can express "I clicked it, the
// whole site is gone" — which is the judgement that actually decides whether a
// link stays on the clean list.
//
// So this is a separate, deliberately small table holding the operator's own
// verdict, dated. It never overwrites or contradicts the automatic fields; it
// sits beside them, and because it is manual it is the one signal that can be
// trusted about a site the crawlers have not revisited in months.
//
// Synced with the vault: it is hand-made, irreplaceable judgement about 1,000+
// domains. Re-fetching cannot reproduce it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

/**
 * Six verdicts, because collapsing them loses the thing that decides the next
 * action. A 404 on a page you earned is worth asking them to restore; a link
 * quietly removed from a live page is outreach; a dead site is neither.
 */
export type VerdictValue =
  | "alive" // checked, link present, keep it
  | "link-removed" // page loads, our link is gone
  | "page-gone" // that URL 404s
  | "site-dead" // the whole website is gone
  | "toxic" // live, but we do not want it
  | "unclaimed"; // a directory listing we have not claimed yet

export interface LinkVerdict {
  /** `${projectId}|${subjectKind}|${subjectKey}` — deterministic, so re-marking
   *  a row updates it instead of stacking duplicate opinions. */
  id: string;
  projectId: string;
  subjectKind: "link" | "domain";
  /** sourceUrlKey for a link, domainKey for a domain. */
  subjectKey: string;
  verdict: VerdictValue;
  /** When the operator made this call — not when a crawler last looked. */
  checkedAt: number;
  note?: string;
}

export const VERDICTS: { value: VerdictValue; label: string; hint: string; tone: "good" | "bad" | "warn" }[] = [
  { value: "alive", label: "Alive", hint: "Checked it — link is there and fine.", tone: "good" },
  { value: "unclaimed", label: "Unclaimed listing", hint: "A directory entry that still needs claiming.", tone: "warn" },
  { value: "link-removed", label: "Link removed", hint: "Page loads, but our link is gone.", tone: "warn" },
  { value: "page-gone", label: "Page 404", hint: "That specific URL is gone.", tone: "bad" },
  { value: "site-dead", label: "Site dead", hint: "The whole website is gone.", tone: "bad" },
  { value: "toxic", label: "Toxic", hint: "Live, but we do not want this link.", tone: "bad" },
];

export const VERDICT_BY_VALUE = new Map(VERDICTS.map((v) => [v.value, v]));

/** Verdicts that mean a link should NOT count towards a clean profile. */
export const DEAD_VERDICTS: VerdictValue[] = ["link-removed", "page-gone", "site-dead", "toxic"];

export function verdictId(projectId: string, subjectKind: "link" | "domain", subjectKey: string): string {
  return `${projectId}|${subjectKind}|${subjectKey}`;
}

export async function setVerdict(
  projectId: string,
  subjectKind: "link" | "domain",
  subjectKey: string,
  verdict: VerdictValue,
  note?: string,
): Promise<void> {
  await db.linkVerdict.put({
    id: verdictId(projectId, subjectKind, subjectKey),
    projectId,
    subjectKind,
    subjectKey,
    verdict,
    checkedAt: Date.now(),
    note,
  });
}

/** Clearing is a real action — "I marked this by mistake" must be undoable. */
export async function clearVerdict(
  projectId: string,
  subjectKind: "link" | "domain",
  subjectKey: string,
): Promise<void> {
  await db.linkVerdict.delete(verdictId(projectId, subjectKind, subjectKey));
}

/** subjectKey -> verdict, for one project and subject kind. One indexed read. */
export async function verdictMap(
  projectId: string,
  subjectKind: "link" | "domain",
): Promise<Map<string, LinkVerdict>> {
  const rows = await db.linkVerdict
    .where("[projectId+subjectKind]")
    .equals([projectId, subjectKind])
    .toArray();
  return new Map(rows.map((r) => [r.subjectKey, r]));
}
