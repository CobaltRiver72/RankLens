// 1. Coverage strip: the five places a customer finds a shop, plus demand. Each says measured / one reading / not measured, how often
// it is read, when it was last read, and (when it is not fully on) what switching it on costs a month. The switch opens the screen
// that already has the estimate and the confirm: Market itself never spends.

import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CoverageRow, CoverageState, MarketOverview } from "@/lib/market/types";
import { PLACE_LABEL, fmtDay, fmtUsd } from "./format";
import type { MarketNav } from "./nav";

const STATE: Record<CoverageState, { word: string; dot: string }> = {
  measured: { word: "Measured", dot: "bg-emerald-500" },
  partial: { word: "Partly measured", dot: "bg-amber-500" },
  off: { word: "Not measured", dot: "bg-muted-foreground/40" },
};

function CoverageCard({ row, nav }: { row: CoverageRow; nav: MarketNav }) {
  const st = STATE[row.state];
  const sw = row.switch && row.switch.kind !== "none" ? row.switch : null;
  const last = fmtDay(row.lastAt);
  return (
    <Card className={cn("flex min-w-0 flex-col gap-2 p-4", row.state === "off" && "border-dashed bg-card/60")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{PLACE_LABEL[row.place]}</h3>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("h-2 w-2 rounded-full", st.dot)} aria-hidden />
          {st.word}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{row.note}</p>
      <p className="text-xs text-muted-foreground">
        {row.cadence}
        {last ? ` · last read ${last}` : ""}
      </p>
      {sw && (
        <div className="mt-auto pt-1">
          <Button size="sm" variant={row.state === "off" ? "default" : "outline"} className="h-auto min-h-8 w-full justify-between whitespace-normal py-1.5 text-left" onClick={() => nav.openSwitch(sw.kind)}>
            <span>
              {sw.label}
              <span className="block text-[11px] font-normal opacity-80">{row.costPerMonthUsd != null ? `${fmtUsd(row.costPerMonthUsd)} a month · you see the estimate first` : "the cost is shown before you confirm"}</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      )}
    </Card>
  );
}

export function Coverage({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const blind = data.coverage.filter((c) => c.state === "off").length;
  return (
    <section aria-labelledby="mk-coverage" className="space-y-3">
      <div>
        <h2 id="mk-coverage" className="text-base font-semibold">What is measured</h2>
        <p className="text-sm text-muted-foreground">
          {blind > 0 ? `${blind} of ${data.coverage.length} are not measured, and a place that is not measured is never shown as a zero.` : "Every place is being read."}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.coverage.map((c) => (
          <CoverageCard key={c.place} row={c} nav={nav} />
        ))}
      </div>
    </section>
  );
}
