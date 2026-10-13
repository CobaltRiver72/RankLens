// ---------------------------------------------------------------------------
// One keyword's position over time, both sources on one chart, said apart: Search Console's daily average (free, Google's own data,
// averaged over everything the keyword showed for) and the real Google checks (paid, where the client actually stood in one search at
// one place on one device). A lower number is higher on Google, so the axis is flipped: up is better. Plain SVG: no measuring,
// no chart library, so it draws the same inside a sheet at any width.
// ---------------------------------------------------------------------------

import * as React from "react";

export interface ChartPoint {
  /** Milliseconds. */
  at: number;
  position: number;
}

const W = 640;
const H = 200;
const PAD = { l: 34, r: 10, t: 10, b: 22 };

const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

export function PositionChart({ searchConsole, google }: { searchConsole: readonly { date: string; position: number }[]; google: readonly ChartPoint[] }) {
  const sc: ChartPoint[] = searchConsole.filter((p) => p.position > 0).map((p) => ({ at: dayMs(p.date), position: p.position })).sort((a, b) => a.at - b.at);
  const gc = [...google].filter((p) => p.position >= 0).sort((a, b) => a.at - b.at);
  const all = [...sc, ...gc];
  if (all.length < 2) {
    return <p className="text-xs text-muted-foreground">{all.length ? "One point so far: a line needs two or more days or checks." : "No positions yet: Search Console has no days for this keyword, and no Google check is stored."}</p>;
  }
  const t0 = Math.min(...all.map((p) => p.at));
  const t1 = Math.max(...all.map((p) => p.at));
  const maxPos = Math.max(...all.map((p) => p.position));
  const minPos = Math.min(...all.map((p) => p.position));
  // Whole-number rungs from the best position seen to the worst, never fewer than 4 apart so the lines don't flatten.
  const top = Math.max(1, Math.floor(minPos));
  const bottom = Math.max(top + 4, Math.ceil(maxPos));
  const x = (t: number) => PAD.l + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));
  const y = (p: number) => PAD.t + ((p - top) / (bottom - top)) * (H - PAD.t - PAD.b);
  const line = (pts: ChartPoint[]) => pts.map((p) => `${x(p.at).toFixed(1)},${y(p.position).toFixed(1)}`).join(" ");
  const rungs = [top, Math.round(top + (bottom - top) / 2), bottom];
  const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <figure className="space-y-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Position over time: Search Console's daily average and the Google checks">
        {rungs.map((r) => (
          <g key={r}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(r)} y2={y(r)} className="stroke-border" strokeWidth="1" />
            <text x={PAD.l - 6} y={y(r) + 3} textAnchor="end" className="fill-muted-foreground" fontSize="10">
              {r}
            </text>
          </g>
        ))}
        <text x={PAD.l} y={H - 6} className="fill-muted-foreground" fontSize="10">
          {fmt(t0)}
        </text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted-foreground" fontSize="10">
          {fmt(t1)}
        </text>
        {sc.length > 1 && <polyline points={line(sc)} fill="none" className="stroke-sky-500" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />}
        {gc.length > 1 && <polyline points={line(gc)} fill="none" className="stroke-emerald-500" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />}
        {gc.map((p) => (
          <circle key={p.at} cx={x(p.at)} cy={y(p.position)} r="3" className="fill-emerald-500">
            <title>{`Google check ${fmt(p.at)}: #${p.position}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded bg-sky-500" aria-hidden /> Search Console average, by day (free){sc.length === 0 ? ": none for this keyword" : ""}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden /> Google checks (paid){gc.length === 0 ? ": none stored" : ""}
        </span>
        <span>Higher on the chart is higher on Google.</span>
      </figcaption>
    </figure>
  );
}
