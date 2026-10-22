// "Open in Backlinks" on a keyword's Backlink gap and What it takes: the competitors' links behind the numbers, in Backlinks → Competitors.
// One chosen competitor opens its Links; several open the Link gap (all competitors: the sites that link to them and not to you).

import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppState } from "@/store/appState";
import { competitorsPlace } from "./place";

export function OpenInBacklinks({ competitors, size = "sm" }: { competitors: readonly string[]; size?: "sm" | "xs" }) {
  const { setView } = useAppState();
  const one = competitors.length === 1 ? competitors[0] : null;
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      onClick={() => setView("backlinks", { tab: one ? competitorsPlace("links", one) : competitorsPlace("gap") })}
      title={one ? `Opens ${one}'s links in Backlinks → Competitors` : "Opens the link gap in Backlinks → Competitors: sites that link to your competitors and not to you"}
    >
      <ExternalLink /> Open in Backlinks
    </Button>
  );
}
