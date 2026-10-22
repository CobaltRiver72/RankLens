// ---------------------------------------------------------------------------
// Backlinks → Competitors → Keep fresh: the monthly re-pull of the client's competitors (lib/market/pullSchedule.ts), run by the server
// inside the daily spend limit. Off until switched on; switching on shows the monthly total before and after and takes a second click.
// Moved out of Compare (docs/BACKLINKS-PLAN.md §2.B). The list of competitors is `competitorsOf`, the one list the page uses.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project } from "@/lib/db";
import { DEFAULT_PULL_SCHEDULE, competitorsOf, monthlyPullCost, normalizePullSchedule, type CompetitorPullSchedule } from "@/lib/market/pullSchedule";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { fmtInt } from "@/lib/utils";
import { SOURCE_IDS, SOURCE_LABEL, SOURCE_PRICE } from "./shared";

export function KeepFreshDialog({ open, onOpenChange, projectId }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Keep fresh</DialogTitle>
          <DialogDescription>Have your competitors' links pulled again every month, inside the daily spend limit. Off until you switch it on.</DialogDescription>
        </DialogHeader>
        {project ? <Schedule project={project} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Schedule({ project, onClose }: { project: Project; onClose: () => void }) {
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const saved = project.competitorPulls ?? DEFAULT_PULL_SCHEDULE;
  const [draft, setDraft] = React.useState<CompetitorPullSchedule>(saved);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const savedKey = JSON.stringify(project.competitorPulls ?? null);
  React.useEffect(() => {
    setDraft(project.competitorPulls ?? DEFAULT_PULL_SCHEDULE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  if (!keywords) return null;
  const competitors = competitorsOf(project, keywords);
  const cost = monthlyPullCost({ ...draft, cadence: "monthly" }, competitors.length);
  const before = saved.cadence === "monthly" ? monthlyPullCost(saved, competitors.length).label : "nothing";
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const turningOn = draft.cadence === "monthly" && (saved.cadence !== "monthly" || changed);

  async function save() {
    setError(null);
    setDone(false);
    try {
      await db.project.update(project.id, { competitorPulls: normalizePullSchedule(draft), updatedAt: Date.now() });
      setDone(true);
    } catch {
      setError("Couldn't save that. Try again.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Automatic pulls">
          <Select value={draft.cadence} onChange={(e) => setDraft((d) => ({ ...d, cadence: e.target.value as "off" | "monthly" }))} className="w-full">
            <option value="off">Off</option>
            <option value="monthly">Monthly</option>
          </Select>
        </Field>
        {draft.cadence === "monthly" && (
          <>
            <Field label="Pull from">
              <Select value={draft.source} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value as CompetitorPullSchedule["source"] }))} className="w-full">
                {SOURCE_IDS.map((x) => (
                  <option key={x} value={x}>
                    {SOURCE_PRICE[x]} · {SOURCE_LABEL[x]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Rows per competitor">
              <Select value={draft.limit} onChange={(e) => setDraft((d) => ({ ...d, limit: Number(e.target.value) }))} className="w-full">
                {[250, 1000, 2500, 5000].map((n) => (
                  <option key={n} value={n}>
                    up to {fmtInt(n)} rows each
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end pb-2">
              <CheckRow checked={draft.perDomain} onChange={(v) => setDraft((d) => ({ ...d, perDomain: v }))} label="One per linking site" />
            </div>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {draft.cadence === "monthly"
          ? `Once a month the server re-pulls your ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} (${cost.label}), inside the daily spend limit.`
          : `Off. Switch on to re-pull your ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} once a month.`}
        {!competitors.length ? " Choose competitors in SERP Tracker → a keyword's Competitors first." : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {changed &&
          (turningOn ? (
            <ConfirmCost label="Save" cost={`${before} → ${cost.label}`} onConfirm={() => save()} />
          ) : (
            <Button type="button" onClick={() => void save()}>
              Save
            </Button>
          ))}
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {done && !changed && <Note tone="good">Saved.</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </div>
  );
}
