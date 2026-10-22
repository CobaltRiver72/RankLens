// What the client report is made of, decided once. The CSV, the printable summary's link count and its "top confirmed" list all
// leave spam out the same way (the rule behind the Spam tab and the tiles: quarantineTest), so a number on the summary is the number
// of rows in the CSV. The CSV can also be had WITH the spam rows, marked in a column.

import type { LinkEntity } from "./types";
import { quarantineTest } from "./quarantine";

/** How many of the strongest confirmed links the summary lists. */
export const REPORT_TOP_N = 20;

export interface ReportSet {
  /** Links that are not spam: the CSV, and the summary's link count. */
  clean: LinkEntity[];
  /** Links from spam domains. */
  spam: LinkEntity[];
  /** Is this link's domain spam? (for the CSV's spam column). */
  isSpamLink: (l: LinkEntity) => boolean;
  /** Strongest confirmed links that are not spam, by domain rating, at most REPORT_TOP_N. */
  top: LinkEntity[];
}

export function buildReportSet(
  links: readonly LinkEntity[],
  verdicts?: ReadonlyMap<string, { verdict?: string }>,
  flags?: ReadonlyMap<string, { flag: "spam" | "clean" }>,
): ReportSet {
  const quarantined = quarantineTest(links, verdicts, flags);
  const clean: LinkEntity[] = [];
  const spam: LinkEntity[] = [];
  for (const l of links) (quarantined(l.sourceDomainKey) ? spam : clean).push(l);
  const byStrength = (a: LinkEntity, b: LinkEntity) => (b.domainRating ?? 0) - (a.domainRating ?? 0);
  return {
    clean: [...clean].sort(byStrength),
    spam: [...spam].sort(byStrength),
    isSpamLink: (l) => quarantined(l.sourceDomainKey),
    top: clean.filter((l) => l.bucket === "confirmed").sort(byStrength).slice(0, REPORT_TOP_N),
  };
}
