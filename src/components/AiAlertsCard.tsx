// AI visibility changes that need a look, in Today's Focus: "No longer named by ChatGPT for 'best ceramic coating in Naples' (was 3/3)".
// From the AI tracker's last two cycles (server/aiApi.mjs, GET /api/ai/overview): a prompt on a platform where the client was named in most
// runs and now isn't (or the reverse, shown as good news). Renders NOTHING when there is nothing to say, when AI tracking is off or has no
// second cycle yet, or when the server's tracker isn't there.

import * as React from "react";
import { Sparkles } from "lucide-react";
import { useAppState } from "@/store/appState";
import { aiOverview, type AiOverview } from "@/lib/ai/client";
import { platformOf } from "@/lib/ai/platforms";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ICON } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

export function AiAlertsCard({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  const [got, setGot] = React.useState<{ projectId: string; data: AiOverview | null } | null>(null);
  React.useEffect(() => {
    let live = true;
    aiOverview(projectId).then(
      (data) => live && setGot({ projectId, data }),
      () => live && setGot({ projectId, data: null }),
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  const changes = got?.projectId === projectId ? (got.data?.changes ?? []) : [];
  if (!changes.length) return null;
  const lost = changes.filter((c) => c.kind === "lost");
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className={`${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <h3 className="min-w-0 text-sm font-semibold">AI Visibility{lost.length ? `: ${lost.length} lost` : ""}</h3>
        <Button type="button" variant="link" size="sm" className="-mr-3 ml-auto" onClick={() => setView("ai")}>
          Open AI Visibility
        </Button>
      </div>
      <ul className="space-y-2">
        {changes.slice(0, 6).map((c) => (
          <li key={`${c.promptId}|${c.platform}`} className="flex items-start gap-2 text-sm">
            <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", c.kind === "lost" ? "bg-bad" : "bg-good")} aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {c.kind === "lost" ? "No longer named" : "Now named"} by {platformOf(c.platform)?.label ?? c.platform} for &ldquo;{c.prompt}&rdquo;{" "}
              <span className="text-muted-foreground">
                (was {c.before.hits}/{c.before.of}, now {c.now.hits}/{c.now.of})
              </span>
            </span>
          </li>
        ))}
      </ul>
      {changes.length > 6 && <p className="mt-2 text-xs text-muted-foreground">and {changes.length - 6} more in AI Visibility.</p>}
    </Card>
  );
}
