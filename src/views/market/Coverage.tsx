// 1. Coverage strip: the five places a customer finds a shop, plus demand. Each says measured / one reading / not measured, how often
// it is read, when it was last read, and (when it is not fully on) what switching it on costs a month. The switch opens the screen
// that already has the estimate and the confirm: Market itself never spends.

import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Section } from "@/components/ui/section";
import { fmtMoney, fmtDateTime } from "@/lib/ui/format";
import type { CoverageRow, CoverageState, MarketOverview } from "@/lib/market/types";
import { PLACE_LABEL } from "./format";
import type { MarketNav } from "./nav";

const STATE: Record<CoverageState, { word: string; variant: "good" | "warning" | "neutral" }> = {
  measured: { word: "Measured", variant: "good" },
  partial: { word: "Partly measured", variant: "warning" },
  off: { word: "Not measured", variant: "neutral" },
};

function CoverageCard({ row, nav }: { row: CoverageRow; nav: MarketNav }) {
  const st = STATE[row.state];
  const sw = row.switch && row.switch.kind !== "none" ? row.switch : null;
  return (
    <Card className="flex h-full min-w-0 flex-col gap-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{PLACE_LABEL[row.place]}</h3>
        <Chip variant={st.variant}>{st.word}</Chip>
      </div>
      <p className="text-xs text-muted-foreground">{row.note}</p>
      <p className="text-xs text-muted-foreground">
        {row.cadence}
        {row.lastAt ? ` · last read ${fmtDateTime(row.lastAt)}` : ""}
      </p>
      {sw && (
        <div className="mt-auto pt-1">
          <Button size="sm" variant="outline" className="w-full justify-between" onClick={() => nav.openSwitch(sw.kind)}>
            <span className="min-w-0 truncate">
              {sw.label}
              {row.costPerMonthUsd != null ? ` · ${fmtMoney(row.costPerMonthUsd)} a month` : ""}
            </span>
            <ArrowRight aria-hidden />
          </Button>
        </div>
      )}
    </Card>
  );
}

export function Coverage({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const blind = data.coverage.filter((c) => c.state === "off").length;
  return (
    <Section
      title="What is measured"
      description={
        blind > 0
          ? `${blind} of ${data.coverage.length} are not measured, and a place that is not measured is never shown as a zero. A switch shows its price before you confirm.`
          : "Every place is being read."
      }
    >
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.coverage.map((c) => (
          <CoverageCard key={c.place} row={c} nav={nav} />
        ))}
      </div>
    </Section>
  );
}
