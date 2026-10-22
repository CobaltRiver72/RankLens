// ---------------------------------------------------------------------------
// Backlinks → Competitors: the slot the group switch plugs the Competitors group into (docs/BACKLINKS-PLAN.md §2.B).
//
// Step 3 (Overview, Links, Link gap, Spam, Imports) replaces THIS file and draws its own tab bar. The shell (src/views/Backlinks.tsx) passes
// the place the address names (tab, the picked competitor) and takes back a move through onPlace. Until then: today's Compare, no tabs.
// ---------------------------------------------------------------------------

import { Compare } from "../Compare";

export interface CompetitorsGroupProps {
  projectId: string;
  /** overview | links | gap | spam | imports (the shell does not validate it). */
  tab: string;
  /** "all" or a competitor's domain (the address's &competitor=). */
  competitor: string;
  onPlace: (next: { tab: string; competitor?: string }) => void;
}

export function CompetitorsGroup({ projectId }: CompetitorsGroupProps) {
  return <Compare projectId={projectId} />;
}
