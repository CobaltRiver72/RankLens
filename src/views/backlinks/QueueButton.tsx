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
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";

/**
 * Take a link out of the queue. Callers ask first (a second click, ConfirmCost): it deletes the queue item(s) for that linking page
 * (one per target page), with any notes and progress on them (a disavow-review mark, a "submitted" date).
 */
export async function unqueueLink(projectId: string, sourceUrlKey: string): Promise<void> {
  await unqueueBySubject(projectId, "link", sourceUrlKey);
}

/** What taking a link out of the queue throws away, for the button's hover text. */
export const UNQUEUE_WARNING = "Takes it out of the queue and deletes its notes and progress (status, a disavow mark, a submitted date).";

/** Compact star toggle: queue a link for force-indexing follow-up. Taking it out asks first. */
export function QueueButton({ entity }: { entity: LinkEntity }) {
  const { projectId } = useAppState();
  const actions = useLinkActions(projectId);
  const queued = actionKeySet(actions).has(`link:${entity.sourceUrlKey}`);

  // The row's own click opens the detail sheet: nothing in here may reach it.
  if (queued) {
    return (
      <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} className="inline-flex">
        <ConfirmCost
          label="Remove"
          variant="secondary"
          size="xs"
          icon={<Star className="fill-current" aria-hidden />}
          title={`In the action queue. ${UNQUEUE_WARNING}`}
          onConfirm={() => unqueueLink(projectId ?? "", entity.sourceUrlKey)}
          disabled={!projectId}
        />
      </span>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      onClick={(e) => {
        e.stopPropagation();
        if (!projectId) return;
        void queueLink(projectId, entity);
      }}
      title="Queue for indexing"
      aria-label="Queue for indexing"
      aria-pressed={false}
    >
      <Star aria-hidden />
    </Button>
  );
}
