// ---------------------------------------------------------------------------
// Backlinks → Competitors: the slot the group switch plugs the Competitors group into (docs/BACKLINKS-PLAN.md §2.B).
//
// Step 3 (the Competitors group: Overview, Links, Link gap, Spam, Imports) replaces THIS file. Until then the group shows today's Compare
// (the totals table and the link gap) under one tab. The shell (src/views/Backlinks.tsx) draws the tab bar from COMPETITOR_TABS and hands
// this component the place the address names: `place.tab`, and `place.params` ("competitor" for the picker). To move: go(placeFor("competitors", "links", { competitor })).
// ---------------------------------------------------------------------------

import type { BacklinkPlace } from "@/lib/backlinks/nav";
import { Compare } from "../Compare";

export const COMPETITOR_TABS = [{ id: "overview", label: "Compare" }] as const;

export function CompetitorsGroup({ projectId }: { projectId: string; place: BacklinkPlace; go: (place: string) => void }) {
  return <Compare projectId={projectId} />;
}
