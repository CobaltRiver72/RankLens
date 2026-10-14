// The range buttons of a long time chart (docs/PROMPT-INTERACTIVE-CHARTS.md): 30 d / 90 d / 6 m / 1 y / All, only the ones shorter than
// the data (none when it spans 60 days or less). The choice is kept per chart while the page is open (a module-level memory: a reload
// starts again from the chart's default), and measured back from the newest point, so an older history never shows empty.

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";
import { RANGE_LABEL, type RangeId } from "@/lib/charts/chartMath";

const kept = new Map<string, RangeId>();

/** The range of one chart (`chartId`), kept while the page is open. */
export function useChartRange(chartId: string, initial: RangeId = "all"): [RangeId, (r: RangeId) => void] {
  const [range, setRange] = React.useState<RangeId>(() => kept.get(chartId) ?? initial);
  React.useEffect(() => {
    setRange(kept.get(chartId) ?? initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartId]);
  const set = React.useCallback(
    (r: RangeId) => {
      kept.set(chartId, r);
      setRange(r);
    },
    [chartId],
  );
  return [range, set];
}

/** The range a chart really shows: the chosen one when the data offers it, else All. */
export const shownRange = (range: RangeId, options: readonly RangeId[]): RangeId => (options.includes(range) ? range : "all");

export function RangeButtons({ options, value, onChange, label = "Range" }: { options: readonly RangeId[]; value: RangeId; onChange: (r: RangeId) => void; label?: string }) {
  if (options.length === 0) return null;
  return <Segmented options={options.map((o) => ({ value: o, label: RANGE_LABEL[o] }))} value={shownRange(value, options)} onChange={onChange} label={label} size="sm" />;
}
