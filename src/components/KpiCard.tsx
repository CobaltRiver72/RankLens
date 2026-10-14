import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Sparkline } from "@/components/Sparkline";
import { cn } from "@/lib/utils";

export function KpiCard({
  label,
  value,
  prev,
  spark,
  sparkLabels,
  /** Lower is better (e.g. average position) — flips the trend color. */
  lowerIsBetter = false,
  format,
}: {
  label: string;
  value: number;
  prev?: number | null;
  spark?: (number | null)[];
  /** The day of each spark value (yyyy-mm-dd), for its tooltip. */
  sparkLabels?: readonly string[];
  lowerIsBetter?: boolean;
  format: (n: number) => string;
}) {
  const hasPrev = prev != null && Number.isFinite(prev) && prev !== 0;
  const delta = hasPrev ? value - (prev as number) : 0;
  const pct = hasPrev ? (delta / (prev as number)) * 100 : 0;
  const improved = lowerIsBetter ? delta < 0 : delta > 0;
  // A position moves in places, not in percent: 10 → 8 is "2 places", where it read as "20%", a number nobody uses for a rank.
  const flat = !hasPrev || (lowerIsBetter ? Math.abs(delta) < 0.05 : Math.abs(pct) < 0.05);
  // 0 → something is a real change, just not a percentage. (A position of 0 means "no data", so it never counts.)
  const fromZero = !lowerIsBetter && prev === 0 && Number.isFinite(value) && value > 0;

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
        {fromZero && (
          <span className="flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-700">
            <ArrowUpRight className="h-3 w-3" />
            new
          </span>
        )}
        {!flat && (
          <span
            className={cn(
              "flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-medium",
              improved ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700",
            )}
          >
            {improved ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {lowerIsBetter ? `${Math.abs(delta).toFixed(1)} place${Math.abs(delta).toFixed(1) === "1.0" ? "" : "s"}` : `${Math.abs(pct).toFixed(1)}%`}
          </span>
        )}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{format(value)}</div>
      {(hasPrev || fromZero) && (
        <div className="mt-0.5 text-xs text-muted-foreground">
          was {format(prev as number)}
        </div>
      )}
      {spark && spark.length > 1 && (
        <div className="mt-3">
          <Sparkline data={spark} labels={sparkLabels} name={label} format={format} color={improved ? "hsl(142 71% 45%)" : "hsl(217 91% 60%)"} />
        </div>
      )}
    </Card>
  );
}
