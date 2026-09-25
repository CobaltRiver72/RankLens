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
 * How many results a check reads, with each option's price per keyword: depth
 * is the one choice here that multiplies the bill (DataForSEO charges per 10).
 */
export function DepthPicker({ value, onChange, disabled }: { value: number; onChange: (d: number) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
      <span className="whitespace-nowrap">Search depth</span>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
        className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {SERP_DEPTHS.map((d) => (
          <option key={d} value={d}>
            Top {d} · ${serpCheckQueryCost(d).toFixed(4)} per keyword
          </option>
        ))}
      </select>
    </label>
  );
}
