import * as React from "react";
import { SERP_DEPTHS } from "@/lib/serp/depth";
import { getSerpDepth, serpCheckQueryCost, setSerpDepth } from "@/lib/serp/serpCheck";
import { Field, Select } from "@/components/ui/field";
import { fmtMoney } from "@/lib/ui/format";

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
 * price per keyword is the help text under it, not inside the options.
 */
export function DepthPicker({ value, onChange, disabled }: { value: number; onChange: (d: number) => void; disabled?: boolean }) {
  return (
    <Field label="How many results" help={`About ${fmtMoney(serpCheckQueryCost(value))} a keyword`} className="w-full sm:w-56">
      <Select value={value} onChange={(e) => onChange(Number(e.target.value))} disabled={disabled} className="w-full">
        {SERP_DEPTHS.map((d) => (
          <option key={d} value={d}>
            Top {d}
          </option>
        ))}
      </Select>
    </Field>
  );
}
