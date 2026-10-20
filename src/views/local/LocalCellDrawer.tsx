import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AlertTriangle, ExternalLink, ListChecks, ShieldAlert } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LocalCell, LocalCellFlagKind } from "@/lib/local/grid";
import { localCellIssueKey } from "@/lib/local/grid";
import { buildIssue, issueId, STATUS_LABEL, type IssueCategory } from "@/lib/issues/model";
import { addWork } from "@/lib/work/store";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Section } from "@/components/ui/section";
import { PositionBadge } from "@/components/PositionBadge";
import { KeywordLink } from "@/views/keyword/KeywordLink";
import { ICON } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

/** A score or a part of one, rounded for reading. */
const num = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits);

const FLAG_LABEL: Record<LocalCellFlagKind, string> = {
  "demand-no-page": "Demand, no page",
  "page-no-demand": "Page, no demand",
  "wrong-page": "Wrong page ranking",
  cannibalised: "Cannibalised",
  "close-to-page1": "Close to page 1",
};

const FLAG_CATEGORY: Record<LocalCellFlagKind, IssueCategory> = {
  "demand-no-page": "content",
  "page-no-demand": "content",
  "wrong-page": "on-page",
  cannibalised: "duplication",
  "close-to-page1": "content",
};

const FLAG_WORK_KIND: Record<LocalCellFlagKind, string> = {
  "demand-no-page": "location-page",
  "page-no-demand": "copy",
  "wrong-page": "canonical",
  cannibalised: "copy",
  "close-to-page1": "copy",
};

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

export function LocalCellDrawer({
  projectId,
  cell,
  onClose,
  onOpenKeywords,
}: {
  projectId: string | null;
  cell: LocalCell | null;
  onClose: () => void;
  onOpenKeywords?: (search: string) => void;
}) {
  const [busy, setBusy] = React.useState<"issue" | "work" | null>(null);
  const [workAdded, setWorkAdded] = React.useState(false);

  const dedupeKey = cell && cell.flags[0] ? localCellIssueKey(cell.place, cell.service, cell.flags[0].kind) : null;
  const issueKey = projectId && dedupeKey ? issueId(projectId, dedupeKey, uid) : null;
  const existing = useLiveQuery(() => (issueKey ? db.issue.get(issueKey) : undefined), [issueKey]);
  // The same cell's work item, if it is already on the plan (and not dropped). "Add to Work Plan" used to add another copy every
  // time the cell was reopened, because "added" was only remembered while the drawer stayed open.
  const workTitle = cell && cell.flags[0] ? `${cell.place} — ${cell.service}: ${FLAG_LABEL[cell.flags[0].kind]}` : null;
  const findWork = React.useCallback(
    async () => (projectId && workTitle ? await db.workItem.where("projectId").equals(projectId).filter((w) => w.title === workTitle && w.status !== "dropped").first() : undefined),
    [projectId, workTitle],
  );
  const existingWork = useLiveQuery(findWork, [findWork]);

  React.useEffect(() => setWorkAdded(false), [cell]);

  async function recordIssue() {
    if (!cell || !projectId || !cell.flags[0]) return;
    setBusy("issue");
    try {
      if (issueKey && (await db.issue.get(issueKey))) return;
      const top = cell.flags[0];
      const issue = buildIssue(
        {
          projectId,
          title: `${cell.place} × ${cell.service}: ${FLAG_LABEL[top.kind]}`,
          category: FLAG_CATEGORY[top.kind],
          severity: cell.demand.impressions >= 50 ? "high" : cell.demand.impressions >= 15 ? "medium" : "low",
          url: cell.ourPage?.url ?? cell.rankingPage?.url,
          subject: `${cell.place} × ${cell.service}`,
          sourceTool: "gsc",
          dedupeKey: localCellIssueKey(cell.place, cell.service, top.kind),
          evidence: cell.flags.map((f) => f.detail).join(" "),
          createdBy: "operator",
        },
        { now: Date.now(), today: new Date().toISOString().slice(0, 10), random: uid },
      );
      await db.issue.put(issue);
    } finally {
      setBusy(null);
    }
  }

  async function addToWorkPlan() {
    if (!cell || !projectId || !cell.flags[0] || busy) return;
    setBusy("work");
    try {
      if (await findWork()) return setWorkAdded(true);
      await addWork({
        projectId,
        kind: FLAG_WORK_KIND[cell.flags[0].kind],
        title: workTitle ?? undefined,
        subjectValue: cell.ourPage?.url ?? cell.rankingPage?.url,
      });
      setWorkAdded(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={!!cell} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {cell && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {cell.isImplicitLocal && (
                  <Chip variant="neutral" title="Searches that mean this city without naming it">
                    Place not named in the search
                  </Chip>
                )}
                {cell.isOutsideServiceArea && <Chip variant="warning">Outside service area</Chip>}
                <span>
                  {fmtInt(cell.demand.impressions)} impressions · {fmtInt(cell.demand.clicks)} clicks
                </span>
              </div>
              <DialogPrimitive.Title className="mt-1 text-base font-semibold">
                {cell.place} × {cell.service}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                <PositionBadge position={cell.position.weighted} /> weighted · best #{num(cell.position.best)}
              </DialogPrimitive.Description>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 scrollbar-thin">
              {cell.flags.length > 0 && (
                <Section title="Flags">
                  <ul className="divide-y">
                    {cell.flags.map((f, i) => (
                      <li key={i} className="flex items-start gap-2 py-3 text-sm first:pt-0 last:pb-0">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                        <div className="min-w-0">
                          <p className="font-medium">{FLAG_LABEL[f.kind]}</p>
                          <p className="text-muted-foreground [overflow-wrap:anywhere]">{f.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              <Section title="Pages">
                <div className="space-y-1 text-sm">
                  <p>
                    Ranking page:{" "}
                    {cell.rankingPage ? (
                      <a href={cell.rankingPage.url} target="_blank" rel="noreferrer" className="font-medium hover:underline [overflow-wrap:anywhere]">
                        {pathOf(cell.rankingPage.url)} <ExternalLink className={`inline ${ICON.chip}`} aria-hidden />
                      </a>
                    ) : (
                      <span className="text-muted-foreground">none seen</span>
                    )}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span>Our page:</span>
                    {cell.ourPage ? (
                      <a href={cell.ourPage.url} target="_blank" rel="noreferrer" className="font-medium hover:underline [overflow-wrap:anywhere]">
                        {pathOf(cell.ourPage.url)} <ExternalLink className={`inline ${ICON.chip}`} aria-hidden />
                      </a>
                    ) : (
                      <span className="text-muted-foreground">no page yet</span>
                    )}
                    {cell.ourPage && (cell.ourPage.matches ? <Chip variant="good">matches</Chip> : <Chip variant="bad">does not match</Chip>)}
                  </p>
                </div>
              </Section>

              <Section
                title={`Queries (${cell.queries.count})`}
                actions={
                  onOpenKeywords ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => {
                        onOpenKeywords(cell.queries.sample.map((q) => `"${q}"`).join(" OR "));
                        onClose();
                      }}
                    >
                      Open in Keywords
                    </Button>
                  ) : undefined
                }
              >
                <ul className="divide-y text-sm">
                  {cell.queries.sample.map((q) => (
                    <li key={q} className="py-2 first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
                      <KeywordLink query={q} className="hover:text-primary hover:underline" title="Open the keyword page" onOpen={onClose}>
                        {q}
                      </KeywordLink>
                    </li>
                  ))}
                </ul>
              </Section>

              <details className="text-sm text-muted-foreground">
                <summary className="cursor-pointer text-sm font-semibold text-foreground">Score: {num(cell.score)}</summary>
                <p className="mt-2 text-xs">
                  How much people search ({num(cell.scoreExplain.demand, 2)}) × how far you rank below page 1 ({num(cell.scoreExplain.positionGap, 2)}) × how well your page fits ({num(cell.scoreExplain.pageFit)}) = {num(cell.score, 2)}. A high score means high demand, ranking below page 1 and no matching page.
                </p>
              </details>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t p-4">
              {cell.flags.length === 0 ? (
                <span className="text-sm text-muted-foreground">No flags on this cell.</span>
              ) : existing ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ShieldAlert className="h-4 w-4" aria-hidden /> Recorded in Issues ({STATUS_LABEL[existing.status] ?? existing.status})
                </span>
              ) : (
                <Button onClick={() => void recordIssue()} disabled={busy !== null}>
                  <ShieldAlert aria-hidden /> Record as an issue
                </Button>
              )}
              {cell.flags.length > 0 &&
                (workAdded || existingWork ? (
                  <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                    <ListChecks className="h-4 w-4" aria-hidden /> {existingWork ? `On the Work Plan (${existingWork.status})` : "Added to Work Plan"}
                  </span>
                ) : (
                  <Button variant="outline" onClick={() => void addToWorkPlan()} disabled={busy !== null}>
                    <ListChecks aria-hidden /> Add to Work Plan
                  </Button>
                ))}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
