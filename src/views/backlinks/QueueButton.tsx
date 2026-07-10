// ---------------------------------------------------------------------------
// Backlink module — in-row "Queue for indexing" toggle.
//
// A star toggle that adds/removes a LinkEntity from the Action Queue. Mirrors
// the AddToPlanButton idiom (stops row-click propagation so it doesn't open the
// detail drawer). Queue state is observed live via useLinkActions.
// ---------------------------------------------------------------------------

import { Star } from "lucide-react";
import type { LinkEntity } from "@/lib/backlinks/types";
import { useLinkActions } from "@/lib/useBacklinks";
import { actionKeySet, queueLink, unqueueBySubject } from "@/lib/backlinks/actions";
import { useAppState } from "@/store/appState";
import { cn } from "@/lib/utils";

/** Compact star toggle: queue a link for force-indexing follow-up. */
export function QueueButton({ entity }: { entity: LinkEntity }) {
  const { projectId } = useAppState();
  const actions = useLinkActions(projectId);
  const queued = actionKeySet(actions).has(`link:${entity.sourceUrlKey}`);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (!projectId) return;
        if (queued) void unqueueBySubject(projectId, "link", entity.sourceUrlKey);
        else void queueLink(projectId, entity);
      }}
      title={queued ? "Remove from queue" : "Queue for indexing"}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors",
        queued
          ? "border-transparent bg-amber-50 text-amber-600"
          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Star className={cn("h-4 w-4", queued && "fill-current")} />
    </button>
  );
}
