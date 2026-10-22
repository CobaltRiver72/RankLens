// "Show spam (N)": the one switch for spam on every list of your own links (and the stand-in Competitors page). Off by default.
// The rule is src/lib/backlinks/spamView.ts; this is the control and the chip.

import * as React from "react";
import { useAppState } from "@/store/appState";
import { CheckRow } from "@/components/ui/field";
import { Chip } from "@/components/ui/chip";
import { REASON_LABEL, type QuarantineReason } from "@/lib/backlinks/quarantine";
import { SHOW_SPAM_FILTER, showSpamLabel } from "@/lib/backlinks/spamView";

/** The switch, kept in the screen filters: one setting for every Backlinks list. Off until turned on. */
export function useShowSpam(): [boolean, (next: boolean) => void] {
  const { filters, setFilter } = useAppState();
  const on = filters[SHOW_SPAM_FILTER] === true;
  const set = React.useCallback((next: boolean) => setFilter(SHOW_SPAM_FILTER, next), [setFilter]);
  return [on, set];
}

/** "Show spam (N)": `what` names what the N counts, for the hover ("linking sites", "links"). */
export function ShowSpamToggle({ checked, onChange, count, what, className }: { checked: boolean; onChange: (next: boolean) => void; count: number; what: string; className?: string }) {
  return (
    <span title={`${count.toLocaleString("en-US")} ${what} look like spam. Off: they are left out of this list. On: they stay in, each marked Spam.`} className="inline-flex">
      <CheckRow checked={checked} onChange={onChange} label={showSpamLabel(count)} className={className ?? "shrink-0 whitespace-nowrap"} />
    </span>
  );
}

/** The red "Spam" chip, the reason on hover. */
export function SpamChip({ reason }: { reason: Exclude<QuarantineReason, null> }) {
  return (
    <Chip variant="bad" title={REASON_LABEL[reason]}>
      Spam
    </Chip>
  );
}
