import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Ban, Plus, RotateCcw } from "lucide-react";
import { db } from "@/lib/db";
import { addExcludedPattern, removeExcludedPattern, removeExcludedPage } from "@/lib/exclude";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { fmtInt } from "@/lib/utils";

export function ExclusionManager({
  projectId,
  open,
  onOpenChange,
  allPageUrls,
  initialPattern = "",
}: {
  projectId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  allPageUrls: string[];
  initialPattern?: string;
}) {
  const [pattern, setPattern] = React.useState("");
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  React.useEffect(() => {
    if (open) setPattern(initialPattern);
  }, [open, initialPattern]);

  const patterns = project?.excludedPatterns ?? [];
  const pages = project?.excludedPages ?? [];

  // Lowercased once per page list, not once per pattern per keystroke.
  const lowerUrls = React.useMemo(() => allPageUrls.map((u) => u.toLowerCase()), [allPageUrls]);
  const countFor = React.useCallback((pat: string) => lowerUrls.filter((u) => u.includes(pat)).length, [lowerUrls]);
  const p = pattern.trim().toLowerCase();
  const matchCount = React.useMemo(() => (p ? countFor(p) : 0), [p, countFor]);
  const patternCounts = React.useMemo(() => new Map(patterns.map((pat) => [pat, countFor(pat)])), [patterns, countFor]);

  async function add() {
    if (!projectId || !p) return;
    // A substring pattern can hide the whole site — "/", "https", the domain —
    // and this box is pre-filled from the Pages search, one Enter from saving.
    // Everything would vanish from every view (keywords too). Ask first.
    const total = lowerUrls.length;
    if (
      total > 0 &&
      matchCount >= total / 2 &&
      !window.confirm(
        `"${p}" matches ${fmtInt(matchCount)} of ${fmtInt(total)} pages${matchCount === total ? " — every page" : ""}. ` +
          "They, and the keywords that only rank through them, will be hidden from every view. Exclude anyway?",
      )
    ) {
      return;
    }
    await addExcludedPattern(projectId, p);
    setPattern("");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Ban className="h-5 w-5 text-destructive" />
            <DialogTitle>Excluded URLs</DialogTitle>
          </div>
          <DialogDescription>
            Hide spammy/unwanted pages (and the keywords that only rank via them) from every view. Non-destructive —
            data is kept and re-fetched on each sync; excluded URLs simply stay hidden until you restore them.
          </DialogDescription>
        </DialogHeader>

        {/* Add pattern */}
        <div className="mt-4 space-y-1.5">
          <label className="text-sm font-medium">Exclude by pattern (URL contains)</label>
          <div className="flex gap-2">
            <Input
              autoFocus
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="/commodity/"
            />
            <Button onClick={add} disabled={!p}>
              <Plus className="h-4 w-4" /> Exclude
            </Button>
          </div>
          {p && (
            <p className="text-xs text-muted-foreground">
              Matches <span className="font-medium text-foreground">{fmtInt(matchCount)}</span> of{" "}
              {fmtInt(allPageUrls.length)} pages in this snapshot.
            </p>
          )}
        </div>

        {/* Current exclusions */}
        <div className="mt-4 max-h-72 space-y-3 overflow-auto scrollbar-thin">
          {patterns.length === 0 && pages.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              Nothing excluded yet.
            </p>
          )}
          {patterns.length > 0 && (
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Patterns</h4>
              <div className="space-y-1">
                {patterns.map((pat) => (
                  <div key={pat} className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-sm">
                    <span className="truncate font-mono text-xs">{pat}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{fmtInt(patternCounts.get(pat) ?? 0)} pages</span>
                      <button
                        className="flex items-center gap-1 text-xs text-primary hover:underline"
                        onClick={() => projectId && removeExcludedPattern(projectId, pat)}
                      >
                        <RotateCcw className="h-3 w-3" /> Restore
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {pages.length > 0 && (
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Individual URLs ({fmtInt(pages.length)})
              </h4>
              <div className="space-y-1">
                {pages.map((u) => (
                  <div key={u} className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-sm">
                    <span className="truncate text-xs" title={u}>
                      {u.replace(/^https?:\/\/[^/]+/, "") || u}
                    </span>
                    <button
                      className="flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
                      onClick={() => projectId && removeExcludedPage(projectId, u)}
                    >
                      <RotateCcw className="h-3 w-3" /> Restore
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
