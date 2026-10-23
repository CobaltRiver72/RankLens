// "Show spam (N)": the one switch for spam on every list of your own links (and the stand-in Competitors page). Off by default.
// The rule is src/lib/backlinks/spamView.ts; this is the control and the chip.

import * as React from "react";
import { useAppState } from "@/store/appState";
import { CheckRow } from "@/components/ui/field";
import { Chip } from "@/components/ui/chip";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { REASON_LABEL, type QuarantineReason } from "@/lib/backlinks/quarantine";
import { confirmSuggestion, dismissSuggestion } from "@/lib/backlinks/spamReview";
import { SPAM_REASON_LABEL, SPAM_REASON_SHORT, type StrictReason } from "@/lib/spam/engine";
import { Button } from "@/components/ui/button";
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

/** The amber "Looks like spam" chip: suggested, not decided. The reason is in the chip's hover; the link stays in the list. */
export function LooksLikeSpamChip({ reason }: { reason: StrictReason }) {
  return (
    <Chip variant="warning" title={`Looks like spam: ${SPAM_REASON_LABEL[reason]}. Not hidden: Confirm spam or Not spam decides.`}>
      Looks like spam
    </Chip>
  );
}

/** Why it looks like spam, in a few words (the table cell next to the chip). */
export const looksLikeSpamWords = (reason: StrictReason) => SPAM_REASON_SHORT[reason];

/**
 * The two answers to a suggestion. Confirm spam: it becomes your mark (hidden like any spam, every client). Not spam: dismissed, never
 * suggested again (src/lib/backlinks/spamReview.ts).
 */
export function SuggestionButtons({ domainKey, host, reason }: { domainKey: string; host: string; reason: StrictReason }) {
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={(e) => {
          e.stopPropagation();
          void confirmSuggestion(domainKey, reason);
        }}
        title={`Confirm ${host} is spam: it becomes your mark and is left out of your lists, for every client.`}
        aria-label={`Confirm ${host} is spam`}
        className="text-bad"
      >
        <ShieldAlert /> Confirm spam
      </Button>
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={(e) => {
          e.stopPropagation();
          void dismissSuggestion(domainKey, reason);
        }}
        title={`${host} is fine: dismiss the suggestion. It will not be suggested again.`}
        aria-label={`${host} is not spam`}
        className="text-good"
      >
        <ShieldCheck /> Not spam
      </Button>
    </span>
  );
}
