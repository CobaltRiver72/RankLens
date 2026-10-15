// ---------------------------------------------------------------------------
// Link Marketplace → Link Plan: what is already planned through each vendor, and the Plan a link button.
//
// The page reads every client's planned links once (a live query) and builds an index; a row asks the index for its vendor. The cell on
// a row (table and phone card) and the "Link Plan" section of the vendor sheet draw from the same context, so they cannot disagree.
// Nothing here writes: planning a link is the shared Plan a link form (views/linkplan/PlanLinkForm.tsx), opened from the button.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";
import { plannedForLine, planItemsByVendor } from "@/lib/linkplan/fromVendor";
import { monthLabel } from "@/lib/work/store";
import { Button } from "@/components/ui/button";

export interface PlannedLinks {
  /** The links planned through a vendor, newest first, never the cancelled ones. */
  forVendor: (v: LinkVendor) => LinkPlanItem[];
  clientName: (projectId: string) => string;
  /** "Planned for SoFlo Suds · Oct 2026 + 1 more", or null. */
  lineFor: (v: LinkVendor) => string | null;
}

const NONE: PlannedLinks = { forVendor: () => [], clientName: (id) => id, lineFor: () => null };
export const PlannedLinksContext = React.createContext<PlannedLinks>(NONE);

/** The index for the page: every client's planned links (a few hundred rows at most) and the client names. */
export function usePlannedLinks(): PlannedLinks {
  const items = useLiveQuery(() => db.linkPlanItem.toArray(), []);
  const projects = useLiveQuery(() => db.project.toArray(), []);
  return React.useMemo(() => {
    if (!items) return NONE;
    const names = new Map((projects ?? []).map((p) => [p.id, p.name]));
    const clientName = (id: string) => names.get(id) ?? "a client";
    const find = planItemsByVendor(items);
    return { forVendor: find, clientName, lineFor: (v) => plannedForLine(find(v), clientName, monthLabel) };
  }, [items, projects]);
}

/** One row's Link Plan cell: the Plan a link button (not for a rejected vendor) and, beside it, what is already planned through the vendor. */
export function PlanCell({ vendor, onPlan }: { vendor: LinkVendor; onPlan?: (v: LinkVendor) => void }) {
  const line = React.useContext(PlannedLinksContext).lineFor(vendor);
  return (
    <span className="flex min-w-0 items-center gap-2">
      {onPlan && vendor.status !== "rejected" && (
        <Button
          variant="outline"
          size="xs"
          className="shrink-0"
          title={`Plan a link for a client through ${vendor.domain}. Free: nothing is ordered.`}
          onClick={(e) => {
            e.stopPropagation();
            onPlan(vendor);
          }}
        >
          <Plus aria-hidden /> Plan a link
        </Button>
      )}
      {line && (
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={line}>
          {line}
        </span>
      )}
    </span>
  );
}
