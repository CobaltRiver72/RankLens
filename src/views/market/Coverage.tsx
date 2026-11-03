// 1. Coverage strip: the five places a customer finds a shop, plus demand. Each says measured / one reading / not measured, how often
// it is read, when it was last read, and (when it is not fully on) what switching it on costs a month. The switch opens the screen
// that already has the estimate and the confirm: Market itself never spends.
// While a check, scan or AI pass runs for the client, its card says so with a turning circle and the progress (2026-10-19: "a progress
// bar or circle on the market page, so I'll know something is scanning"), and the page reads itself again when the work is done.

import * as React from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { placesOf, WHO_LABEL, type ActivityPlace, type RunningItem } from "@/lib/activity/now";
import { useActivity } from "@/lib/activity/useActivity";
import { fmtAgo, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import type { CoverageRow, CoverageState, MarketOverview } from "@/lib/market/types";
import { cn } from "@/lib/utils";
import { PLACE_LABEL } from "./format";
import type { MarketNav } from "./nav";

const STATE: Record<CoverageState, { word: string; variant: "good" | "warning" | "neutral" }> = {
  measured: { word: "Measured", variant: "good" },
  partial: { word: "Partly measured", variant: "warning" },
  off: { word: "Not measured", variant: "neutral" },
};

/** What is running for one card right now: a turning circle, what it is, and its progress (N of M) or checks so far. */
function RunningNow({ items }: { items: RunningItem[] }) {
  return (
    <div className="space-y-1.5 rounded-lg bg-primary/5 px-2.5 py-2" role="status" aria-live="polite">
      {items.map((r, i) => {
        const pct = r.progress && r.progress.total > 0 ? Math.round((r.progress.done / r.progress.total) * 100) : null;
        return (
          <div key={`${r.label}-${r.startedAt}-${i}`} className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
              <span className="min-w-0 truncate" title={r.label}>
                Running now: {r.label}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {r.progress ? `${r.progress.done} of ${r.progress.total} checked` : `${r.checks ?? 0} check${r.checks === 1 ? "" : "s"} so far`}
              {r.source ? ` · ${WHO_LABEL[r.source] ?? r.source}` : ""} · started {fmtAgo(r.startedAt)}
            </p>
            {pct != null && <Progress value={pct} label={`${r.label}: ${r.progress!.done} of ${r.progress!.total} checked`} />}
          </div>
        );
      })}
    </div>
  );
}

function CoverageCard({ row, nav, running }: { row: CoverageRow; nav: MarketNav; running: RunningItem[] }) {
  const st = STATE[row.state];
  const sw = row.switch && row.switch.kind !== "none" ? row.switch : null;
  return (
    <Card className={cn("flex h-full min-w-0 flex-col gap-2 p-4", running.length > 0 && "border-primary/40")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{PLACE_LABEL[row.place]}</h3>
        <Chip variant={st.variant}>{st.word}</Chip>
      </div>
      {running.length > 0 && <RunningNow items={running} />}
      {/* The chip already says "Not measured": the note and the cadence say it again only when they add something. */}
      {!(row.state === "off" && /^not measured$/i.test(row.note.trim())) && <p className="text-xs text-muted-foreground">{row.note}</p>}
      {(row.lastAt || !(row.state === "off" && /^off$/i.test(row.cadence.trim()))) && (
        <p className="text-xs text-muted-foreground">
          {row.cadence}
          {row.lastAt ? ` · last read ${fmtDateTime(row.lastAt)}` : ""}
        </p>
      )}
      {sw && (
        <div className="mt-auto pt-1">
          {/* The price is its own part, never cut: a long switch name shortens, the cost stays. */}
          <Button size="sm" variant="outline" className="w-full justify-between" onClick={() => nav.openSwitch(sw.kind)} title={`${sw.label}${row.costPerMonthUsd != null ? ` · ${fmtMoney(row.costPerMonthUsd)} a month` : ""}`}>
            <span className="min-w-0 truncate">{sw.label}</span>
            {row.costPerMonthUsd != null && <span className="shrink-0 tabular-nums text-muted-foreground">{fmtMoney(row.costPerMonthUsd)} a month</span>}
            <ArrowRight aria-hidden className="ml-auto shrink-0" />
          </Button>
        </div>
      )}
    </Card>
  );
}

export function Coverage({ data, nav, projectId, onSettled }: { data: MarketOverview; nav: MarketNav; projectId: string | null; onSettled?: () => void }) {
  const blind = data.coverage.filter((c) => c.state === "off").length;
  const partly = data.coverage.filter((c) => c.state === "partial").length;
  // This client's work, and the all-clients schedule passes (no client), by card.
  const { data: activity } = useActivity(projectId);
  const byPlace = new Map<ActivityPlace, RunningItem[]>();
  for (const r of activity?.running ?? []) {
    if (r.client && r.client !== projectId) continue;
    for (const place of placesOf(r)) byPlace.set(place, [...(byPlace.get(place) ?? []), r]);
  }
  const runningNow = byPlace.size > 0;
  // When the work finishes, read the page again so "last read" and the scoreboard show it.
  const was = React.useRef(false);
  React.useEffect(() => {
    if (was.current && !runningNow) onSettled?.();
    was.current = runningNow;
  }, [runningNow, onSettled]);
  return (
    <Section
      title="What is measured"
      description={
        blind > 0
          ? `${blind} of ${data.coverage.length} are not measured${partly > 0 ? ` and ${partly} only partly` : ""}, and a place that is not measured is never shown as a zero. A switch shows its price before you confirm.`
          : partly > 0
            ? `${partly} of ${data.coverage.length} are only partly measured: some keywords are not read yet, or were read a while ago. The card says which.`
            : "Every place is being read."
      }
    >
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.coverage.map((c) => (
          <CoverageCard key={c.place} row={c} nav={nav} running={byPlace.get(c.place) ?? []} />
        ))}
      </div>
    </Section>
  );
}
