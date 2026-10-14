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
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { EmptyState } from "@/components/EmptyState";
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
  const [error, setError] = React.useState<string | null>(null);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  React.useEffect(() => {
    if (open) {
      setPattern(initialPattern);
      setError(null);
    }
  }, [open, initialPattern]);

  const patterns = project?.excludedPatterns ?? [];
  const pages = project?.excludedPages ?? [];

  // Lowercased once per page list, not once per pattern per keystroke.
  const lowerUrls = React.useMemo(() => allPageUrls.map((u) => u.toLowerCase()), [allPageUrls]);
  const countFor = React.useCallback((pat: string) => lowerUrls.filter((u) => u.includes(pat)).length, [lowerUrls]);
  const p = pattern.trim().toLowerCase();
  const matchCount = React.useMemo(() => (p ? countFor(p) : 0), [p, countFor]);
  const patternCounts = React.useMemo(() => new Map(patterns.map((pat) => [pat, countFor(pat)])), [patterns, countFor]);
  const total = lowerUrls.length;
  // A substring pattern can hide the whole site — "/", "https", the domain — and this box is pre-filled from the Pages search, one
  // Enter from saving. Everything would vanish from every view (keywords too), so a pattern that hides half the pages or more asks a
  // second time (Enter does not skip it).
  const risky = !!p && total > 0 && matchCount >= total / 2;

  async function run(action: () => Promise<unknown>, failure: string) {
    setError(null);
    try {
      await action();
    } catch {
      setError(failure);
    }
  }

  async function add() {
    if (!projectId || !p) return;
    await run(async () => {
      await addExcludedPattern(projectId, p);
      setPattern("");
    }, "Couldn't exclude that. Try again.");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Ban className="h-5 w-5 text-bad" aria-hidden />
            <DialogTitle>Excluded URLs</DialogTitle>
          </div>
          <DialogDescription>
            Hide spam or unwanted pages, and the keywords that only rank through them, from every view. Hidden pages come back when you
            restore them.
          </DialogDescription>
        </DialogHeader>

        {/* Add pattern */}
        <Field
          label="Exclude by pattern (URL contains)"
          htmlFor="exclude-pattern"
          help={
            p ? (
              <>
                Matches <span className="font-medium text-foreground">{fmtInt(matchCount)}</span> of {fmtInt(allPageUrls.length)} pages in this snapshot.
              </>
            ) : undefined
          }
        >
          {/* The row has its own id so Field does not copy the input's id onto it. */}
          <div id="exclude-pattern-row" className="flex flex-wrap items-center gap-2">
            <Input
              id="exclude-pattern"
              autoFocus
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !risky && void add()}
              placeholder="/commodity/"
              className="min-w-[10rem] flex-1"
            />
            {risky ? (
              <ConfirmCost label="Exclude" variant="destructive" icon={<Plus />} cost={`hides ${fmtInt(matchCount)} of ${fmtInt(total)} pages`} onConfirm={add} />
            ) : (
              <Button onClick={() => void add()} disabled={!p}>
                <Plus /> Exclude
              </Button>
            )}
          </div>
        </Field>
        {risky && (
          <Note tone="warning">
            That pattern matches {matchCount === total ? "every page" : "most of your pages"}. They, and the keywords that only rank through them, will be hidden from every
            view.
          </Note>
        )}
        {error && <Note tone="bad">{error}</Note>}

        {/* Current exclusions: shown whole, the dialog scrolls */}
        {patterns.length === 0 && pages.length === 0 && (
          <EmptyState compact icon={Ban} title="Nothing excluded yet" description="Pages you hide show up here, so you can restore them." />
        )}
        {patterns.length > 0 && (
          <div className="space-y-1">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Patterns</h4>
            <ul className="space-y-1">
              {patterns.map((pat) => (
                <li key={pat} className="flex min-h-11 items-center justify-between gap-2 rounded-md border px-3 text-sm">
                  <span className="min-w-0 truncate font-mono text-xs" title={pat}>
                    {pat}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">{fmtInt(patternCounts.get(pat) ?? 0)} pages</span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => projectId && void run(() => removeExcludedPattern(projectId, pat), "Couldn't restore that. Try again.")}
                    >
                      <RotateCcw /> Restore
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {pages.length > 0 && (
          <div className="space-y-1">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Individual URLs ({fmtInt(pages.length)})</h4>
            <ul className="space-y-1">
              {pages.map((u) => (
                <li key={u} className="flex min-h-11 items-center justify-between gap-2 rounded-md border px-3 text-sm">
                  <span className="min-w-0 truncate text-xs" title={u}>
                    {u.replace(/^https?:\/\/[^/]+/, "") || u}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() => projectId && void run(() => removeExcludedPage(projectId, u), "Couldn't restore that. Try again.")}
                  >
                    <RotateCcw /> Restore
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
