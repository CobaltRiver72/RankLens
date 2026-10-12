// ---------------------------------------------------------------------------
// Link Marketplace — the per-row reject button, the thumbs-down twin of
// VendorStar's thumbs-up. ONE component shared by the table column and the
// detail sheet header, same reason as the star: two copies would drift on what
// a click does and what the tooltip promises.
//
// No stored "rejected" field — rejected === status "rejected" (vendorIsRejected
// in lib/marketplace/types.ts), written through the same
// db.linkVendor.update the sidebar's Status dropdown already uses.
//
// Why this exists at all: rejecting a junk site had to be done through the
// sidebar, one vendor at a time, and re-importing a report brought the same
// junk back into the working tabs to be re-judged. Rejection is meant to be a
// PERMANENT verdict — the row leaves every tab but Rejected, and the importer
// never spends LinkDetective quota on it again — so it needs to cost one click
// from the row, exactly like shortlisting does.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ThumbsDown } from "lucide-react";
import { db } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorIsRejected } from "@/lib/marketplace/types";
import { KeepRowVisible, useShownVendor } from "@/views/marketplace/VendorStar";
import { cn } from "@/lib/utils";

/**
 * Reject stays clickable at EVERY status, which is the opposite of the star's
 * rule, and the asymmetry is deliberate rather than an inconsistency.
 *
 * The star goes inert past triage because knocking a Contacted vendor back to
 * Shortlisted is silent loss of real outreach work. Rejecting is not that: it's
 * the one verdict that's always legitimate — you can discover a site is junk
 * after contacting it, or after buying from it once. And it is trivially
 * reversible, because the star un-rejects in a single click (starLocked in
 * VendorStar.tsx deliberately treats "rejected" as togglable for exactly this
 * reason). A destructive-looking action that's one click to undo does not need
 * to be locked; an unrecoverable one does.
 */
function rejectLabel(v: LinkVendor): string {
  if (vendorIsRejected(v)) {
    const back = (VENDOR_STATUS_LABEL as Record<string, string | undefined>)[v.statusBeforeReject ?? "available"] ?? "Available";
    return `${v.domain} is Rejected — click to put it back in ${back}, or use the star to shortlist it`;
  }
  const from = (VENDOR_STATUS_LABEL as Record<string, string | undefined>)[v.status] ?? String(v.status);
  return `Reject ${v.domain} (currently ${from}) — hides it from every tab but Rejected and stops it ever being priced again`;
}

export function VendorRejectButton({ vendor: row, className }: { vendor: LinkVendor; className?: string }) {
  const [vendor, setWritten] = useShownVendor(row);
  const rejected = vendorIsRejected(vendor);
  const keepVisible = React.useContext(KeepRowVisible);
  // Same reasoning as the star's: a Dexie rejection here (DatabaseClosedError
  // from an upgrade in another tab, QuotaExceededError on a full origin) would
  // otherwise be an unhandled rejection — the verdict silently not saved, with
  // the row looking unchanged. Give the failure a visible, retryable state.
  const [saveError, setSaveError] = React.useState("");

  const label = saveError
    ? `Couldn't save the reject for ${vendor.domain} — ${saveError}. Click to try again.`
    : rejectLabel(vendor);

  async function onToggle(e: React.MouseEvent) {
    // The row opens the detail sheet on click; this must not do both. Sync,
    // before any await, so React's synthetic propagation is genuinely stopped.
    e.stopPropagation();
    // Hold the row on screen: rejecting drops it out of whatever tab it's in
    // (that's the entire point), and in a virtualized 14k-row list the rows
    // below would slide up under a stationary cursor and the next click would
    // land on a vendor the user never looked at. Same foot-gun the star had.
    keepVisible(vendor.id);
    try {
      // Toggled from the status AS STORED, in one transaction — the row prop is
      // a snapshot (frozen during an import run), and toggling from it could
      // only ever write the same verdict again.
      const wrote: { status?: VendorStatus } = {};
      const updated = await db.transaction("rw", db.linkVendor, async () => {
        const cur = await db.linkVendor.get(vendor.id);
        if (!cur) return 0;
        // Rejecting records the status it had; un-rejecting puts that back (a Contacted or Purchased vendor stays so). A vendor rejected before
        // this was kept has nothing recorded and goes back to Available, the honest neutral.
        const was = vendorIsRejected(cur);
        wrote.status = was ? (cur.statusBeforeReject ?? "available") : "rejected";
        return db.linkVendor.update(vendor.id, {
          status: wrote.status,
          statusBeforeReject: was ? undefined : cur.status,
          updatedAt: Date.now(),
        });
      });
      if (updated && wrote.status) setWritten(wrote.status);
      if (updated === 0) {
        setSaveError("that vendor is no longer in the database");
        return;
      }
      setSaveError("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveError(msg);
      console.error("VendorRejectButton: failed to write status", vendor.domain, err);
    }
  }

  return (
    <button
      type="button"
      onClick={(e) => void onToggle(e)}
      title={label}
      aria-label={label}
      aria-pressed={rejected}
      className={cn(
        // Matches the star's 32x32 in a 44px row — over the 24px WCAG 2.5.8
        // floor, and enough of the cell that a near-miss doesn't hit the row
        // and throw up the modal sheet mid-triage.
        "inline-flex h-8 w-8 items-center justify-center rounded transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        saveError
          ? "text-destructive"
          : rejected
            ? // Filled + red-600 (4.5:1 on card) rather than a hue-only shift:
              // the earlier UX review found several sub-3:1 states in this
              // codebase where the "on" state read fainter than "off". The
              // fill is the state; the colour only reinforces it.
              "text-red-600 hover:text-red-700"
            : "text-muted-foreground hover:text-red-600",
        className,
      )}
    >
      <ThumbsDown className={cn("h-4 w-4", rejected && "fill-current")} aria-hidden="true" />
    </button>
  );
}
