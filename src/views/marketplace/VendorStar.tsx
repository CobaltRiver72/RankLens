// ---------------------------------------------------------------------------
// Link Marketplace — the shortlist star. ONE component, used by BOTH entry
// points (the table's leading star column and the vendor detail sheet's
// header), so they can't disagree about what a click does, when the star is
// inert, or what the tooltip promises. Two copies of this button would be
// exactly the drift this module keeps designing out.
//
// There is no stored "starred" field: starred === status "shortlisted" (see
// vendorIsStarred in lib/marketplace/types.ts), and this writes status through
// the same db.linkVendor.update call the sidebar's status dropdown already
// uses, updatedAt included.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Star, StarOff } from "lucide-react";
import { db } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorIsStarred } from "@/lib/marketplace/types";
import { cn } from "@/lib/utils";

/**
 * "Keep this row on screen even though it no longer matches the current tab."
 *
 * Supplied by the host view (LinkMarketplace) and called SYNCHRONOUSLY on
 * click, before the write. Without it the star is a foot-gun in exactly the
 * workflow it was built for: every successful toggle changes `status`, which
 * changes which tab the vendor belongs to, which drops the row out of the
 * virtualized list — so the rows below slide up 44px under a stationary
 * cursor and the NEXT click lands on a vendor the user never looked at.
 * Working down a Needs-data queue at two clicks a second, that silently
 * shortlists (or un-shortlists) rows nobody evaluated, with no undo and no
 * signal beyond a count ticking by one either way.
 *
 * Holding the row means the feedback is the row itself: it stays put, its
 * star fills, its Status badge flips to Shortlisted, and the tab counts move.
 * The host releases every hold when the tab changes, so nothing sticks around
 * pretending to belong to a tab it left.
 *
 * Default is a no-op so the sheet's star (and any future host) works unwrapped.
 */
// Exported so the reject button (VendorReject.tsx) shares the exact same hold,
// not a second copy of the mechanism — it drops rows out of the current tab for
// the same reason and would hit the same cursor-shift foot-gun without it.
export const KeepRowVisible = React.createContext<(vendorId: string) => void>(() => {});
export const KeepRowVisibleProvider = KeepRowVisible.Provider;

/**
 * The vendor as the button should show it: with the status this button just wrote, until the row itself shows it. During an import the table
 * is frozen (useVendorRows), so the row prop keeps its old status: a click looked lost, and a second click took the first one back.
 */
export function useShownVendor(vendor: LinkVendor): [LinkVendor, (s: VendorStatus) => void] {
  const [written, setWritten] = React.useState<VendorStatus | null>(null);
  React.useEffect(() => {
    if (written && vendor.status === written) setWritten(null);
  }, [vendor.status, written]);
  return [written ? { ...vendor, status: written } : vendor, setWritten];
}

/**
 * Past triage ("contacted" | "purchased") the star goes visibly inert instead
 * of toggling. In a 14k-row table the user is clicking fast down a
 * traffic-sorted list, and one stray click must never silently knock a
 * Contacted or Purchased vendor backwards to Shortlisted — that's real work
 * lost with no undo. Moving a vendor that's already further along is a
 * deliberate act, so it stays where deliberate acts live: the Status field in
 * the detail sheet.
 *
 * "rejected" is deliberately NOT locked, and it's the one exception worth
 * spelling out. Rejection hides a vendor from every tab but Rejected and stops
 * it ever being priced again, so it needs an obvious one-click way back or it's
 * a trap — and the star IS that way back (reject with the thumbs-down, undo
 * with the star). The asymmetry is the point: locking protects work that can't
 * be recovered, and a rejected vendor has none to lose.
 */
function starLocked(v: LinkVendor): boolean {
  return v.status === "contacted" || v.status === "purchased";
}

/** Tolerates a status string that isn't one of ours rather than printing "undefined" at the user. */
function statusLabel(v: LinkVendor): string {
  return (VENDOR_STATUS_LABEL as Record<string, string | undefined>)[v.status] ?? String(v.status);
}

/**
 * Deliberately STABLE across the starred/unstarred flip, because the button
 * also carries aria-pressed. A name that flips too ("Shortlist X" ⇄ "Remove X
 * from the shortlist") makes a screen reader state the same fact twice, in two
 * different moods — "Remove example.com from the shortlist, toggle button,
 * pressed" — and leaves the listener working out whether "pressed" describes
 * the shortlist or their own keypress. Stable name + aria-pressed is the
 * documented pairing for a real toggle, which is what this is.
 *
 * The locked name is entry-point-NEUTRAL on purpose: this component renders
 * both in the table (where a click opens the sheet) and inside that sheet
 * itself (where the Status field is ~80px below), so it can't tell the reader
 * to "go to the sidebar" — from one of those two places that's a lie.
 */
function starLabel(v: LinkVendor): string {
  if (starLocked(v)) {
    return `${v.domain} is ${statusLabel(v)} — the star only toggles Shortlisted; change the status in the Status field`;
  }
  return `Shortlist ${v.domain}`;
}

export function VendorStarButton({ vendor: row, className }: { vendor: LinkVendor; className?: string }) {
  const [vendor, setWritten] = useShownVendor(row);
  const starred = vendorIsStarred(vendor);
  const locked = starLocked(vendor);
  const keepVisible = React.useContext(KeepRowVisible);
  // A rejected write used to vanish into an unhandled rejection: the star
  // never filled and the decision was gone with zero signal — the exact class
  // of silent loss this module exists to prevent. Dexie can genuinely reject
  // here (DatabaseClosedError / VersionChange from an upgrade in another tab,
  // QuotaExceededError on a full origin), so the failure gets its own visible,
  // retryable state on the row.
  const [saveError, setSaveError] = React.useState("");

  const label = saveError
    ? `Couldn't save the shortlist change for ${vendor.domain} — ${saveError}. Click to try again.`
    : starLabel(vendor);

  async function onToggle(e: React.MouseEvent) {
    if (locked) {
      // Do NOT stopPropagation: let the click reach the row so it opens the
      // detail sheet, where the Status field this button's own tooltip names
      // actually lives. `disabled` used to swallow the click entirely (a
      // disabled button dispatches nothing, and nothing bubbles), so the
      // control both refused to act and refused to explain itself.
      return;
    }
    // The whole table row is clickable (it opens the detail sheet) — a live
    // star click must NOT also open the sheet. Same guard as the domain
    // cell's <a>. Synchronous, before any await, so React's synthetic
    // propagation to the row handler is genuinely stopped.
    e.stopPropagation();
    keepVisible(vendor.id);
    try {
      // Toggled from the status AS STORED, read in the same transaction. The row
      // prop is a snapshot — frozen for the whole of an import run — and
      // toggling from it wrote "shortlisted" on every click, so a star could
      // never be taken back. A row that has moved past triage since isn't touched.
      const wrote: { status?: VendorStatus } = {};
      const updated = await db.transaction("rw", db.linkVendor, async () => {
        const cur = await db.linkVendor.get(vendor.id);
        if (!cur) return 0;
        if (starLocked(cur)) return 1;
        wrote.status = vendorIsStarred(cur) ? "available" : "shortlisted";
        return db.linkVendor.update(vendor.id, {
          status: wrote.status,
          updatedAt: Date.now(),
        });
      });
      if (updated && wrote.status) setWritten(wrote.status);
      if (updated === 0) {
        // 0 rows matched: the vendor is no longer in the database. Silently
        // doing nothing would read as "the click missed".
        setSaveError("that vendor is no longer in the database");
        return;
      }
      setSaveError("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveError(msg);
      console.error("VendorStarButton: failed to write status", vendor.domain, err);
    }
  }

  // Inert must differ in FORM, not just in opacity. Locked and unstarred were
  // the same glyph in the same hue one opacity step apart (1.37:1 against each
  // other) — so on a Contacted row the user clicked what looked exactly like
  // the thousands of live stars, got nothing, and had only `cursor-not-allowed`
  // to tell them it was deliberate. A slashed star says it at a glance.
  const Glyph = locked ? StarOff : Star;

  return (
    <button
      type="button"
      onClick={(e) => void onToggle(e)}
      // aria-disabled, NOT disabled: `disabled` drops the button out of the
      // tab order, which put the entire "why is this greyed out and what do I
      // do instead" explanation behind a mouse hover — unreachable by
      // keyboard or screen reader. Focusable + named + inert is the honest
      // combination, and the click still falls through to open the sheet.
      aria-disabled={locked || undefined}
      title={label}
      aria-label={label}
      // Omitted when locked: a Purchased vendor is not a toggle, and
      // announcing it as "not pressed" invites a press that can't happen.
      aria-pressed={locked ? undefined : starred}
      className={cn(
        // Fills its 32px-wide cell box (column size 56 minus the cell's px-3)
        // and stands 32px tall in a 44px row: over the 24px WCAG 2.5.8 floor,
        // and it leaves far less dead space where a near-miss hits the row and
        // throws up the modal detail sheet mid-triage.
        "inline-flex h-8 w-8 items-center justify-center rounded transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        saveError
          ? "text-destructive"
          : locked
            ? // No cursor override. In the table a locked click legitimately
              // opens the sheet, so it inherits the row's cursor-pointer;
              // in the sheet there's nothing to open and it stays default.
              // `cursor-not-allowed` would promise "nothing happens" in the
              // one place something does.
              "text-muted-foreground/60"
            : starred
              ? // amber-600, not amber-500: the "on" state was LOWER contrast
                // than the "off" state (2.15:1 vs 2.33:1 on card), so starred
                // rows could read as the fainter ones.
                "text-amber-600 hover:text-amber-700"
              : "text-muted-foreground hover:text-amber-600",
        className,
      )}
    >
      <Glyph className={cn("h-4 w-4", starred && "fill-current")} aria-hidden="true" />
    </button>
  );
}
