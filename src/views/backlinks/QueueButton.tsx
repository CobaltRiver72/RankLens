// ---------------------------------------------------------------------------
// Backlink module — in-row "Queue for indexing" toggle.
//
// A star toggle that adds/removes a LinkEntity from the Action Queue. Mirrors
// the AddToPlanButton idiom (stops row-click propagation so it doesn't open the
// detail drawer). Queue state is observed live via useLinkActions.
// ---------------------------------------------------------------------------

import { Star } from "lucide-react";
import { db } from "@/lib/db";
import type { LinkEntity } from "@/lib/backlinks/types";
import { useLinkActions } from "@/lib/useBacklinks";
import { actionKeySet, queueLink, unqueueBySubject } from "@/lib/backlinks/actions";
import { useAppState } from "@/store/appState";
import { cn } from "@/lib/utils";

/**
 * Take a link out of the queue, after asking: it deletes the queue item(s) for that linking page (one per target page), with any notes and
 * progress on them (a disavow-review mark, a "submitted" date). Resolves false when the answer was no.
 */
export async function unqueueLinkAsked(projectId: string, sourceUrlKey: string): Promise<boolean> {
  const rows = await db.linkAction.where("[projectId+subjectKind+subjectKey]").equals([projectId, "link", sourceUrlKey]).toArray();
  const notes = rows.filter((r) => r.notes?.trim()).length;
  const worked = rows.filter((r) => r.status !== "todo" || r.kind !== "force-index").length;
  const what = `${rows.length > 1 ? `its ${rows.length} queue items (every target page it links to)` : "its queue item"}${notes ? `, with your notes` : ""}${worked ? `, and what was recorded on ${worked === 1 ? "it" : "them"} (status, kind such as a disavow review)` : ""}`;
  if (!window.confirm(`Remove this link from the queue? That deletes ${what}.`)) return false;
  await unqueueBySubject(projectId, "link", sourceUrlKey);
  return true;
}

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
        if (queued) void unqueueLinkAsked(projectId, entity.sourceUrlKey);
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
