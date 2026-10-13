// 5. Next moves: ranked by gain ÷ cost (the data's `score`), each with the markets and places it helps, the effort and the real cost, and
// the evidence. Gain says ESTIMATE until RankLens has enough measured changes of that kind; then it says it is RankLens's own evidence.
//
// Actions use what the app already has: "Add to Work Plan" writes a work item (local, free); "Queue citations" opens AI Visibility → Sources;
// "Ask LinkMap" opens Link Plan; "Switch on" opens the screen with the estimate and the confirm. Market adds no way to spend.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { addWork } from "@/lib/work/store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { CoverageRow, MarketOverview, Move } from "@/lib/market/types";
import { PLACE_LABEL, fmtUsd, marketById, marketTitle } from "./format";
import type { MarketNav } from "./nav";

type SwitchKind = NonNullable<CoverageRow["switch"]>["kind"];

const EFFORT: Record<Move["effort"], string> = { low: "Low effort", medium: "Medium effort", high: "High effort" };

/** The work kind a move becomes when it is added to the Work Plan (lib/work/types.ts WORK_KINDS). */
const WORK_KIND: Partial<Record<Move["action"]["kind"], string>> = { fixIssue: "internal-links", workItem: "canonical", answerReviews: "gmb-reviews" };

function costText(m: Move): string {
  if (m.costUsd != null) return `${fmtUsd(m.costUsd)}${m.costNote ? `, ${m.costNote}` : ""}`;
  return m.costNote ?? "Not priced yet";
}

/** How many markets a move helps: MK-DATA-2's `marketsHelped` when the data sends it, else the markets it names. */
const helped = (m: Move): number => (m as Move & { marketsHelped?: number }).marketsHelped ?? m.markets.length;

/** A bundle of low-value fixes ("small fixes (4)") names what is in it (MK-DATA-2: `group: "small"`, `items`). */
const bundled = (m: Move): string[] => ((m as Move & { group?: string; items?: string[] }).group === "small" ? ((m as Move & { items?: string[] }).items ?? []) : []);

/** "Helps 3 markets", or "Site-wide" when the fix touches no market's own page. */
const helpsText = (m: Move): string => (helped(m) === 0 ? "Site-wide: no market's own page" : `Helps ${helped(m)} market${helped(m) === 1 ? "" : "s"}`);

function AddToWorkPlan({ move, project, sample }: { move: Move; project: Project | null; sample: boolean }) {
  const key = `market:${move.id}`;
  const projectId = project?.id ?? null;
  const planned = useLiveQuery(
    async () => (projectId ? !!(await db.workItem.where("projectId").equals(projectId).filter((w) => w.dedupeKey === key).first()) : false),
    [projectId, key],
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function add() {
    if (!projectId || planned) return;
    setBusy(true);
    setError(null);
    try {
      await addWork({
        projectId,
        kind: WORK_KIND[move.action.kind] ?? "audit",
        title: move.title,
        notes: `${move.why}. From the Market page.`,
        evidence: move.evidence.join("; ") || undefined,
        dedupeKey: key,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" variant={planned ? "ghost" : "default"} disabled={sample || !projectId || !!planned || busy} onClick={() => void add()} title={sample ? "Sample data: nothing is written" : undefined}>
        {planned ? (
          <>
            <Check className="h-3.5 w-3.5" /> In Work Plan
          </>
        ) : (
          "Add to Work Plan"
        )}
      </Button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </>
  );
}

function Actions({ move, data, project, sample, nav }: { move: Move; data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const a = move.action;
  if (a.kind === "workItem" || a.kind === "fixIssue") return <AddToWorkPlan move={move} project={project} sample={sample} />;
  if (a.kind === "queueCitations") return <Button size="sm" onClick={nav.toAiSources}>Queue citations</Button>;
  if (a.kind === "askLinkMap") return <Button size="sm" onClick={nav.toLinkPlan}>Ask LinkMap</Button>;
  if (a.kind === "answerReviews") return <Button size="sm" onClick={() => nav.toCompetitors("profiles")}>Answer reviews</Button>;
  // switchOn: one button per switch named in the target, labelled like the Coverage strip.
  const kinds = (a.target ?? "").split(",").map((k) => k.trim()).filter(Boolean) as SwitchKind[];
  return (
    <>
      {kinds.map((k) => {
        const row = data.coverage.find((c) => c.switch?.kind === k);
        return (
          <Button key={k} size="sm" variant="outline" onClick={() => nav.openSwitch(k)}>
            {row?.switch?.label ?? "Switch on"}
          </Button>
        );
      })}
    </>
  );
}

function MoveCard({ move, rank, data, project, sample, nav }: { move: Move; rank: number; data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const names = move.markets.map((id) => {
    const m = marketById(data, id);
    return m ? marketTitle(m) : id;
  });
  return (
    <li className="space-y-2 border-b p-4 last:border-b-0">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-label={`Rank ${rank}`}>
          {rank}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="text-sm font-semibold">{move.title}</h3>
            <p className="text-xs text-muted-foreground">{move.why}</p>
            {bundled(move).length > 0 && (
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                {bundled(move).map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </div>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Gain</dt>
              <dd>
                {helpsText(move)}{" "}
                <Badge variant={move.gain.basis === "estimate" ? "warning" : "success"} title={move.gain.note}>
                  {move.gain.basis === "estimate" ? "Estimate" : "From your own results"}
                </Badge>
                <span className="mt-0.5 block text-muted-foreground">{move.gain.note}</span>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Cost</dt>
              <dd>{costText(move)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Effort</dt>
              <dd>{EFFORT[move.effort]}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Helps</span>
            {names.map((n) => (
              <Badge key={n} variant="outline" className="text-[11px] font-normal">
                {n}
              </Badge>
            ))}
            {move.places.map((p) => (
              <Badge key={p} variant="secondary" className="text-[11px] font-normal">
                {PLACE_LABEL[p]}
              </Badge>
            ))}
          </div>
          {move.evidence.length > 0 && <p className="text-xs text-muted-foreground">Evidence: {move.evidence.join("; ")}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Actions move={move} data={data} project={project} sample={sample} nav={nav} />
          </div>
        </div>
      </div>
    </li>
  );
}

export function Moves({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const moves = [...data.moves].sort((a, b) => b.score - a.score);
  const blind = data.coverage.filter((c) => c.state === "off").length;
  return (
    <section aria-labelledby="mk-moves" className="space-y-3">
      <div>
        <h2 id="mk-moves" className="text-base font-semibold">Next moves</h2>
        <p className="text-sm text-muted-foreground">
          Ranked by expected gain for each dollar. Costs are the real ones (what the ledger and the vendors charge). A gain stays an estimate until enough of your own changes have been measured.
          {blind > 0 ? ` ${blind} of ${data.coverage.length} places are not measured, so the ranking cannot see them yet.` : ""}
        </p>
      </div>
      {moves.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No moves to suggest yet.</Card>
      ) : (
        <Card className="overflow-hidden">
          <ol>
            {moves.map((m, i) => (
              <MoveCard key={m.id} move={m} rank={i + 1} data={data} project={project} sample={sample} nav={nav} />
            ))}
          </ol>
        </Card>
      )}
    </section>
  );
}
