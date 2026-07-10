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
function VennDiagram({ r }: { r: OverlapRegions }) {
  const G = TOOL_SHORT.gsc;
  const A = TOOL_SHORT.ahrefs;
  const S = TOOL_SHORT.semrush;
  const fill = "hsl(var(--primary) / 0.15)";
  return (
    <svg
      viewBox="0 0 320 300"
      className="h-auto w-full max-w-[380px] text-foreground"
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
    </svg>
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

/**
 * Tool-overlap panel body: computes region tallies for the project's referring
 * DOMAINS and renders either a schematic Venn or, when the set sizes are too
 * skewed for a Venn to be honest, a 7-row matrix.
 */
export function ToolOverlap({ projectId }: { projectId: string }) {
  const domains = useDomainEntities(projectId);
  const regions = React.useMemo(() => computeRegions(domains), [domains]);

  if (domains.length === 0) {
    return <p className="text-sm text-muted-foreground">No referring domains yet.</p>;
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
