// ---------------------------------------------------------------------------
// Backlink module — 3-tool overlap visual (GSC / Ahrefs / Semrush presence per
// reconciled referring DOMAIN). Domains are the common denominator across every
// report type (domain rollups AND full backlink exports both yield domains), so
// this panel is always populated — even for domain-only imports where no link
// entities exist. Renders a hand-rolled, SCHEMATIC (not area-proportional)
// 3-circle Venn with the 7 region counts. When one set dwarfs another (max:min
// ratio > 25) a Venn would mislead — the circles imply areas it cannot honor —
// so we fall back to a compact 7-row overlap matrix.
//
// Self-contained: inline SVG only, no chart deps. Region labels are composed
// from TOOL_SHORT so wording stays centralized in "@/lib/backlinks/copy".
// ---------------------------------------------------------------------------

import * as React from "react";
import { useDomainEntities } from "@/lib/useBacklinks";
import { TOOL_SHORT } from "@/lib/backlinks/copy";
import { fmtInt } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { shareText } from "@/lib/charts/chartMath";

/** Ratio above which a schematic Venn misleads and we switch to the matrix. */
const SKEW_RATIO = 25;

interface OverlapRegions {
  /** GSC only. */
  g: number;
  /** Ahrefs only. */
  a: number;
  /** Semrush only. */
  s: number;
  /** GSC ∩ Ahrefs (not Semrush). */
  ga: number;
  /** GSC ∩ Semrush (not Ahrefs). */
  gs: number;
  /** Ahrefs ∩ Semrush (not GSC). */
  as: number;
  /** GSC ∩ Ahrefs ∩ Semrush. */
  gas: number;
  /** Full set sizes (with overlaps) per tool. */
  setG: number;
  setA: number;
  setS: number;
}

/** Tally the 7 disjoint regions + the three whole-set sizes. */
function computeRegions(domains: ReturnType<typeof useDomainEntities>): OverlapRegions {
  let g = 0;
  let a = 0;
  let s = 0;
  let ga = 0;
  let gs = 0;
  let as = 0;
  let gas = 0;
  let setG = 0;
  let setA = 0;
  let setS = 0;

  for (const de of domains) {
    const inG = de.inGsc;
    const inA = de.inAhrefs;
    const inS = de.inSemrush;
    if (inG) setG += 1;
    if (inA) setA += 1;
    if (inS) setS += 1;

    if (inG && inA && inS) gas += 1;
    else if (inG && inA) ga += 1;
    else if (inG && inS) gs += 1;
    else if (inA && inS) as += 1;
    else if (inG) g += 1;
    else if (inA) a += 1;
    else if (inS) s += 1;
  }

  return { g, a, s, ga, gs, as, gas, setG, setA, setS };
}

/** One region label (composed from TOOL_SHORT) + its count, for the matrix. */
function matrixRows(r: OverlapRegions): Array<{ label: string; count: number }> {
  const G = TOOL_SHORT.gsc;
  const A = TOOL_SHORT.ahrefs;
  const S = TOOL_SHORT.semrush;
  return [
    { label: `${G} + ${A} + ${S}`, count: r.gas },
    { label: `${G} + ${A}`, count: r.ga },
    { label: `${G} + ${S}`, count: r.gs },
    { label: `${A} + ${S}`, count: r.as },
    { label: `${G} only`, count: r.g },
    { label: `${A} only`, count: r.a },
    { label: `${S} only`, count: r.s },
  ];
}

/** Schematic 3-circle Venn. Overlapping semi-transparent fills stack to read as
 *  intersections; counts are placed at each region's centroid. */
/** Where each region's count is drawn, in the order of matrixRows: what the pointer and the arrow keys move between. */
const VENN_SPOTS: readonly [number, number][] = [
  [160, 140],
  [160, 98],
  [118, 168],
  [202, 168],
  [92, 110],
  [228, 110],
  [160, 215],
];

function VennDiagram({ r }: { r: OverlapRegions }) {
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys name the region under the pointer with its count and
  // its share of every referring domain the three tools found.
  const rows = matrixRows(r);
  const all = rows.reduce((n, x) => n + x.count, 0);
  const p = useChartPointer<SVGSVGElement>({
    count: rows.length,
    focusAt: "first",
    pick: (cx, cy, el) => {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) return null;
      const vx = ((cx - b.left) / b.width) * 320;
      const vy = ((cy - b.top) / b.height) * 300;
      let best = -1;
      let gap = Infinity;
      VENN_SPOTS.forEach(([x, y], i) => {
        const d = Math.hypot(x - vx, y - vy);
        if (d < gap) {
          gap = d;
          best = i;
        }
      });
      return gap < 70 ? best : null;
    },
  });
  const act = p.active;
  const anchor = (() => {
    if (act == null || !p.ref.current) return null;
    const b = p.ref.current.getBoundingClientRect();
    return { x: b.left + (VENN_SPOTS[act][0] / 320) * b.width, y: b.top + ((VENN_SPOTS[act][1] - 14) / 300) * b.height };
  })();
  const G = TOOL_SHORT.gsc;
  const A = TOOL_SHORT.ahrefs;
  const S = TOOL_SHORT.semrush;
  const fill = "hsl(var(--primary) / 0.15)";
  return (
    <>
    <svg
      ref={p.ref}
      tabIndex={0}
      {...p.handlers}
      viewBox="0 0 320 300"
      className="h-auto w-full max-w-[380px] touch-pan-y rounded text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      role="img"
      aria-label={`Referring-domain tool overlap Venn diagram. ${G} plus ${A} plus ${S}: ${fmtInt(r.gas)}. ${G} plus ${A}: ${fmtInt(
        r.ga,
      )}. ${G} plus ${S}: ${fmtInt(r.gs)}. ${A} plus ${S}: ${fmtInt(r.as)}. ${G} only: ${fmtInt(
        r.g,
      )}. ${A} only: ${fmtInt(r.a)}. ${S} only: ${fmtInt(r.s)}.`}
    >
      <g stroke="currentColor" strokeOpacity={0.35} strokeWidth={1.5}>
        <circle cx={120} cy={115} r={72} fill={fill} />
        <circle cx={200} cy={115} r={72} fill={fill} />
        <circle cx={160} cy={185} r={72} fill={fill} />
      </g>

      {/* Set labels, outside the lobes. */}
      <g
        fill="currentColor"
        fillOpacity={0.75}
        fontSize={13}
        fontWeight={600}
        textAnchor="middle"
      >
        <text x={74} y={58}>
          {G}
        </text>
        <text x={246} y={58}>
          {A}
        </text>
        <text x={160} y={270}>
          {S}
        </text>
      </g>

      {/* Region counts at centroids. */}
      <g
        fill="currentColor"
        fontSize={15}
        fontWeight={600}
        textAnchor="middle"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        <text x={92} y={110}>
          {fmtInt(r.g)}
        </text>
        <text x={228} y={110}>
          {fmtInt(r.a)}
        </text>
        <text x={160} y={215}>
          {fmtInt(r.s)}
        </text>
        <text x={160} y={98}>
          {fmtInt(r.ga)}
        </text>
        <text x={118} y={168}>
          {fmtInt(r.gs)}
        </text>
        <text x={202} y={168}>
          {fmtInt(r.as)}
        </text>
        <text x={160} y={140}>
          {fmtInt(r.gas)}
        </text>
      </g>
      {act != null && <circle cx={VENN_SPOTS[act][0]} cy={VENN_SPOTS[act][1] - 5} r={20} fill="none" stroke="hsl(var(--primary))" strokeWidth={2} />}
    </svg>
    {act != null && (
      <FloatingTooltip anchor={anchor}>
        <ChartTooltipBox title={rows[act].label} rows={[{ label: "Referring domains", value: shareText(rows[act].count, all, "domain"), strong: true }]} footer="Of every referring domain the three tools found." />
      </FloatingTooltip>
    )}
    </>
  );
}

/** Compact 7-row overlap matrix — the honest fallback for wildly skewed sets. */
function OverlapMatrix({ r }: { r: OverlapRegions }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {matrixRows(r).map((row) => (
        <div key={row.label} className="flex items-center justify-between py-1.5">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="tabular-nums font-medium">{fmtInt(row.count)}</dd>
        </div>
      ))}
    </dl>
  );
}

// --- 4+ tool view -----------------------------------------------------------
// A 4-circle Venn cannot honestly show all 15 regions, so once a 4th tool
// (Mangools, DataForSEO) contributes domains we switch to per-tool bars +
// a "shared by N tools" distribution. This scales to any number of tools.

type OverlapTool = "gsc" | "ahrefs" | "semrush" | "mangools" | "dataforseo";

const TOOL_BAR_CLASS: Record<OverlapTool, string> = {
  gsc: "bg-primary/70",
  ahrefs: "bg-blue-500/70",
  semrush: "bg-amber-500/70",
  mangools: "bg-violet-500/70",
  dataforseo: "bg-cyan-500/70",
};

interface MultiToolStats {
  /** GSC/Ahrefs/Semrush always; the extra tools only when they contribute domains. */
  perTool: Array<{ key: OverlapTool; label: string; count: number }>;
  /** byCount[k] = # domains present in exactly (k+1) of the shown tools. */
  byCount: number[];
  maxSet: number;
  /** A tool beyond the Venn's three contributes domains. */
  hasExtraTool: boolean;
}

function computeMultiTool(domains: ReturnType<typeof useDomainEntities>): MultiToolStats {
  const counts: Record<OverlapTool, number> = { gsc: 0, ahrefs: 0, semrush: 0, mangools: 0, dataforseo: 0 };
  for (const de of domains) {
    if (de.inGsc) counts.gsc += 1;
    if (de.inAhrefs) counts.ahrefs += 1;
    if (de.inSemrush) counts.semrush += 1;
    if (de.inMangools) counts.mangools += 1;
    if (de.inDataforseo) counts.dataforseo += 1;
  }
  const keys: OverlapTool[] = ["gsc", "ahrefs", "semrush", "mangools", "dataforseo"];
  const perTool = keys
    .filter((k) => k === "gsc" || k === "ahrefs" || k === "semrush" || counts[k] > 0)
    .map((k) => ({ key: k, label: TOOL_SHORT[k], count: counts[k] }));
  const byCount = perTool.map(() => 0);
  for (const de of domains) {
    const n =
      (de.inGsc ? 1 : 0) +
      (de.inAhrefs ? 1 : 0) +
      (de.inSemrush ? 1 : 0) +
      (de.inMangools ? 1 : 0) +
      (de.inDataforseo ? 1 : 0);
    if (n >= 1) byCount[n - 1] += 1;
  }
  return {
    perTool,
    byCount,
    maxSet: Math.max(1, ...perTool.map((t) => t.count)),
    hasExtraTool: counts.mangools > 0 || counts.dataforseo > 0,
  };
}

function MultiToolOverlap({ stats }: { stats: MultiToolStats }) {
  const n = stats.byCount.length;
  const sharedLabels = stats.byCount.map((_, i) => (i === n - 1 ? `all ${n} tools` : i === 0 ? "1 tool" : `${i + 1} tools`));
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {stats.perTool.map((t) => (
          <div key={t.key} className="flex items-center gap-2 text-sm">
            <span className="w-20 shrink-0 text-muted-foreground">{t.label}</span>
            <Tip
              className="h-4 flex-1 overflow-hidden rounded bg-muted"
              label={`${t.label}: ${fmtInt(t.count)} referring domains`}
              tip={{
                title: t.label,
                rows: [
                  { label: "Referring domains", value: fmtInt(t.count), swatchClass: TOOL_BAR_CLASS[t.key], strong: true },
                  { label: "Against the largest tool", value: shareText(t.count, stats.maxSet, "domain") },
                ],
              }}
            >
              <div
                className={TOOL_BAR_CLASS[t.key]}
                style={{ width: `${Math.round((t.count / stats.maxSet) * 100)}%`, height: "100%" }}
              />
            </Tip>
            <span className="w-12 shrink-0 text-right font-medium tabular-nums">{fmtInt(t.count)}</span>
          </div>
        ))}
      </div>
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">Referring domains shared across tools</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
          {stats.byCount.map((c, i) => (
            <div key={i} className="flex items-center justify-between rounded-md bg-muted/40 px-2 py-1">
              <dt className="text-muted-foreground">{sharedLabels[i]}</dt>
              <dd className="tabular-nums font-medium">{fmtInt(c)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/**
 * Tool-overlap panel body: computes region tallies for the project's referring
 * DOMAINS and renders either a schematic Venn (≤3 tools present), a per-tool
 * bars + shared-count view (4+ tools), or a 7-row matrix (badly skewed sets).
 */
export function ToolOverlap({ projectId }: { projectId: string }) {
  const domains = useDomainEntities(projectId);
  const regions = React.useMemo(() => computeRegions(domains), [domains]);
  const multi = React.useMemo(() => computeMultiTool(domains), [domains]);

  if (domains.length === 0) {
    return <p className="text-sm text-muted-foreground">No referring domains yet.</p>;
  }

  // A 4th/5th tool (Mangools, DataForSEO) contributes domains → the 3-circle Venn
  // can't represent it. Show the scalable per-tool + shared-count view instead.
  if (multi.hasExtraTool) {
    return (
      <div>
        <p className="mb-3 text-xs text-muted-foreground">
          Referring domains found by each tool. Domains are common to every report type, so this
          reflects the full cross-tool overlap.
        </p>
        <MultiToolOverlap stats={multi} />
      </div>
    );
  }

  const positive = [regions.setG, regions.setA, regions.setS].filter((v) => v > 0);
  const maxSet = positive.length > 0 ? Math.max(...positive) : 0;
  const minSet = positive.length > 0 ? Math.min(...positive) : 0;
  const skewed = positive.length >= 2 && minSet > 0 && maxSet / minSet > SKEW_RATIO;

  return (
    <div>
      <p className="mb-3 text-xs text-muted-foreground">
        Referring domains found by each tool. Domains are common to every report type, so this
        reflects the full cross-tool overlap.
      </p>
      {skewed ? (
        <>
          <p className="mb-3 text-xs text-muted-foreground">
            Set sizes are too skewed for a proportional diagram — showing the region counts
            directly.
          </p>
          <OverlapMatrix r={regions} />
        </>
      ) : (
        <div className="flex justify-center">
          <VennDiagram r={regions} />
        </div>
      )}
    </div>
  );
}
