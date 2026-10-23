// ---------------------------------------------------------------------------
// Which referring domains are quarantined as spam, and who decided.
//
// Three inputs, in priority order:
//
//   1. The operator's own global override (domainFlag). Beats everything.
//   2. Their per-project verdict of "toxic".
//   3. Ahrefs' "Is spam" flag on any link from the domain.
//
// The override is GLOBAL while the verdict is per-project, and that split is the
// point. "Ahrefs is wrong about usatoday.com" is a fact about the domain — it is
// wrong for all 35 clients, and having to correct it 35 times would guarantee it
// stays wrong. Whereas "this domain is a bad neighbour for THIS client" is a
// per-client judgement, which is what the toxic verdict already is.
//
// Ahrefs is treated as a suggestion, not a verdict. Measured on one real profile,
// 570 of 1,062 referring domains carry the flag — including linktr.ee,
// deviantart.com and usatoday.com. A rule that hid those permanently would lose
// real links, so the override exists to push back, and quarantine is a filtered
// VIEW rather than a deletion: nothing is removed, and the Spam tab carries the
// same columns, metrics and filters so a domain can actually be judged there.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { SPAM_REASON_LABEL, markReason, type MarkReason } from "@/lib/spam/engine";

/** An operator override on a single domain, global across every client. */
export interface DomainFlag {
  /** The domainKey itself — one decision per domain, so re-flagging replaces. */
  id: string;
  flag: "spam" | "clean";
  note?: string;
  setAt: number;
}

export async function setDomainFlag(domainKey: string, flag: "spam" | "clean", note?: string): Promise<void> {
  await db.domainFlag.put({ id: domainKey.toLowerCase(), flag, note, setAt: Date.now() });
}

/** Drop the override, handing the decision back to Ahrefs and the verdict. */
export async function clearDomainFlag(domainKey: string): Promise<void> {
  await db.domainFlag.delete(domainKey.toLowerCase());
}

export async function domainFlagMap(): Promise<Map<string, DomainFlag>> {
  const rows = await db.domainFlag.toArray();
  return new Map(rows.map((r) => [r.id, r]));
}

export type QuarantineReason = MarkReason | null;

export interface QuarantineInput {
  /** Ahrefs flagged at least one link from this domain. */
  spamLinks?: number;
  /** The operator's verdict for the active project, if any. */
  verdict?: string;
  /** Their global override, if any. */
  flag?: "spam" | "clean";
}

/**
 * Derived, never stored — the same rule has to hold for the Domains tab, the
 * Spam tab and All Links, and three copies of it would drift.
 */
export function quarantineReason(input: QuarantineInput): QuarantineReason {
  return markReason({ flag: input.flag, verdict: input.verdict, spamLinks: input.spamLinks });
}

export function isQuarantined(input: QuarantineInput): boolean {
  return quarantineReason(input) !== null;
}

const sentence = (r: MarkReason) => SPAM_REASON_LABEL[r].charAt(0).toUpperCase() + SPAM_REASON_LABEL[r].slice(1);
/** The sentence for a chip's hover: the engine's words (src/lib/spam/engine.ts), the same in every list and in the MCP. */
export const REASON_LABEL: Record<Exclude<QuarantineReason, null>, string> = {
  override: sentence("override"),
  verdict: sentence("verdict"),
  ahrefs: sentence("ahrefs"),
};

/**
 * The one test for "is this domain spam?" over a set of links: a domain is spam by your override, your verdict, or an API flag on
 * any of its links (quarantineReason). The tiles (useBacklinkStats) and the client report (reportSet.ts) both take it from here, so a
 * count and a list can never disagree about which links are left out.
 */
export function quarantineTest(
  links: readonly { sourceDomainKey: string; isSpam?: boolean }[],
  verdicts?: ReadonlyMap<string, { verdict?: string }>,
  flags?: ReadonlyMap<string, { flag: "spam" | "clean" }>,
): (domainKey: string) => boolean {
  const spamByDomain = new Map<string, number>();
  for (const l of links) if (l.isSpam) spamByDomain.set(l.sourceDomainKey, (spamByDomain.get(l.sourceDomainKey) ?? 0) + 1);
  return (dk) => isQuarantined({ spamLinks: spamByDomain.get(dk), verdict: verdicts?.get(dk)?.verdict, flag: flags?.get(dk)?.flag });
}
