import * as React from "react";
import { SERP_DEPTHS } from "@/lib/serp/depth";
import { getSerpDepth, serpCheckQueryCost, setSerpDepth } from "@/lib/serp/serpCheck";

/** The depth this browser last chose, remembered between visits. */
export function useSerpDepth(): [number, (d: number) => void] {
  const [depth, setDepth] = React.useState(getSerpDepth);
  const choose = React.useCallback((d: number) => {
    setSerpDepth(d);
    setDepth(d);
  }, []);
  return [depth, choose];
}

/**
 * How many results a check reads. The choice is the one that multiplies the bill (DataForSEO charges per 10 results), so the
 * price per keyword is shown beside it, not inside the options.
 */
export function DepthPicker({ value, onChange, disabled }: { value: number; onChange: (d: number) => void; disabled?: boolean }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
      <span className="whitespace-nowrap">How many results</span>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
        className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {SERP_DEPTHS.map((d) => (
          <option key={d} value={d}>
            Top {d}
          </option>
        ))}
      </select>
      <span className="font-normal tabular-nums">${serpCheckQueryCost(value).toFixed(4)} a keyword</span>
    </label>
  );
}
