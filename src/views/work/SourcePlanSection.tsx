// ---------------------------------------------------------------------------
// The link-building group, shared by the Game Plan and the Work Plan.
//
// One component rather than two copies because the two views showing the same
// queued sources with different controls, or drifting apart on what "Live"
// means, is precisely the confusion this feature exists to end.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ExternalLink, Trash2 } from "lucide-react";
import { setCitationStatus, unqueueCitation } from "@/lib/backlinks/sources";
import { planStatusOf, CITATION_STATUS_FOR, type SourcePlanItem } from "@/lib/backlinks/planItems";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { safeHref } from "@/lib/safeHref";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Citation wording: you submit a listing, you do not "do" it. */
const STATUS_TEXT: Record<"todo" | "doing" | "done", string> = {
  todo: "To do",
  doing: "Submitted",
  done: "Live",
};

export function SourcePlanSection({
  items,
  projectId,
  action,
}: {
  items: SourcePlanItem[];
  projectId: string | null;
  action?: React.ReactNode;
}) {
  if (items.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">
          Link building{" "}
          <span className="font-normal text-muted-foreground">
            · {items.length} source{items.length === 1 ? "" : "s"} from Backlinks → Sources
          </span>
        </h3>
        {action}
      </div>

      {items.map((sp) => {
        const st = planStatusOf(sp);
        // The url comes from library entries and crawled listings, i.e. from
        // data; only an http(s) one becomes a link.
        const href = safeHref(sp.url);
        return (
          <div
            key={sp.actionId}
            className={cn(
              "rounded-xl border bg-card p-4 shadow-soft transition-opacity",
              st === "done" && "opacity-60",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge variant="muted">{categoryLabel(sp.category)}</Badge>
                  {/* Evidence, not a status: an unclaimed listing is present and
                      still needs claiming, so this never overrides To do. */}
                  {sp.present && <Badge variant="success">Present ✓</Badge>}
                  {href ? (
                    <>
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate font-medium hover:underline"
                        title={sp.url}
                      >
                        {sp.name}
                      </a>
                      <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                    </>
                  ) : (
                    <span className="truncate font-medium" title={sp.url}>
                      {sp.name}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{sp.domainKey}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="flex overflow-hidden rounded-md border">
                  {(["todo", "doing", "done"] as const).map((s) => (
                    <button
                      key={s}
                      // Writes the citation action itself, so this view and the
                      // Sources checklist are reading and writing one fact.
                      onClick={() =>
                        projectId && void setCitationStatus(projectId, sp.domainKey, CITATION_STATUS_FOR[s])
                      }
                      className={cn(
                        "px-2.5 py-1 text-xs font-medium transition-colors",
                        st === s ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                      )}
                    >
                      {STATUS_TEXT[s]}
                    </button>
                  ))}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  title="Remove from plan"
                  onClick={() => projectId && void unqueueCitation(projectId, sp.domainKey)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
