// 2. Scoreboard: one row per market (a service in an area; money markets first), with the five places as coloured cells and who is
// ahead. A cell is the number plus ONE short line; the variants, depth, place and date are in its tooltip and in the proof it opens.
//
// A place that is not measured for ANY market is said once, in its column header ("Map pack · not measured"), and its cells are a slim
// dash: the coverage strip above holds the switch and the price. A market with no reading in a place that is measured elsewhere ("no AI
// prompt yet") gets one short line. Never a zero.
//
// Wide screens: one grid. Below 1024px each market is a card, so nothing scrolls sideways.

import * as React from "react";
import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PLACES, type Cell, type CoverageRow, type Market, type MarketOverview, type Place } from "@/lib/market/types";
import { CELL_STYLE, PLACE_LABEL, TIER_WORD, aheadLines, coverageRow, fmtDay, fmtUsd, marketTitle, measuredPlaces, shortLine, sortMarkets } from "./format";
import type { MarketNav } from "./nav";

/** The row's columns on wide screens: market, the places (a place that is off everywhere gets a narrow one), who is ahead. */
function columns(allOff: ReadonlySet<Place>): React.CSSProperties {
  const places = PLACES.map((p) => (allOff.has(p) ? "minmax(4.5rem,0.55fr)" : "minmax(0,1fr)")).join(" ");
  return { "--cols": `minmax(9rem,1.1fr) ${places} minmax(10rem,1.5fr)` } as React.CSSProperties;
}
const GRID = "lg:grid lg:gap-2 lg:[grid-template-columns:var(--cols)]";

const NO_READING: Partial<Record<Place, string>> = { ai: "No AI prompt yet", aiKeyword: "No keyword answer yet", aiOverview: "No AI Overview seen" };

function tooltip(cell: Cell): string {
  return [cell.label, cell.detail, [cell.place && `checked from ${cell.place}`, fmtDay(cell.checkedAt)].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
}

function CellBox({ cell, place, cover, nav }: { cell: Cell; place: Place; cover: CoverageRow | undefined; nav: MarketNav }) {
  if (cell.state === "off") {
    const sw = cover && cover.state === "off" && cover.switch && cover.switch.kind !== "none" ? cover.switch : null;
    const text = sw ? `Not measured${cover?.costPerMonthUsd != null ? ` · ${fmtUsd(cover.costPerMonthUsd)}/mo to switch on` : ""}` : (NO_READING[place] ?? "No reading yet");
    const cls = "min-w-0 rounded-md px-2 py-1 text-left text-xs text-muted-foreground";
    return sw ? (
      <button type="button" onClick={() => nav.openSwitch(sw.kind)} className={cn(cls, "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} title="Open the switch">
        <span className="lg:hidden">{PLACE_LABEL[place]} · </span>
        {text}
      </button>
    ) : (
      <div className={cls}>
        <span className="lg:hidden">{PLACE_LABEL[place]} · </span>
        {text}
      </div>
    );
  }
  const st = CELL_STYLE[cell.state];
  const line = shortLine(cell.detail);
  const body = (
    <>
      <span className="flex items-center gap-1.5">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)} aria-hidden />
        <span className="sr-only">{st.word}: </span>
        <span className="min-w-0 text-sm font-semibold leading-tight">{cell.label}</span>
        {cell.proof && <ArrowUpRight className="ml-auto h-3 w-3 shrink-0 opacity-60" aria-hidden />}
      </span>
      {line && <span className="block text-xs opacity-90">{line}</span>}
      <span className="block text-[11px] opacity-70 lg:hidden">{PLACE_LABEL[place]}</span>
    </>
  );
  const cls = cn("flex min-w-0 flex-col gap-0.5 rounded-lg border p-2 text-left", st.box, cell.proof && "transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring");
  return cell.proof ? (
    <button type="button" onClick={() => nav.openProof(cell.proof!)} className={cls} title={`${tooltip(cell)}\n(click to open the proof)`}>
      {body}
    </button>
  ) : (
    <div className={cls} title={tooltip(cell)}>
      {body}
    </div>
  );
}

function Ahead({ market, data, nav }: { market: Market; data: MarketOverview; nav: MarketNav }) {
  const lines = aheadLines(market, data);
  if (lines.length === 0) return <p className="text-xs text-muted-foreground">No one named yet.</p>;
  return (
    <ul className="space-y-1">
      {lines.slice(0, 3).map((l) => (
        <li key={l.entityId} className="text-xs">
          <button type="button" onClick={() => nav.toCompetitors()} className="text-left hover:underline">
            <span className="font-medium text-foreground">{l.name}</span>
            <span className="text-muted-foreground"> · {l.parts.join(" · ")}</span>
          </button>
        </li>
      ))}
      {lines.length > 3 && <li className="text-[11px] text-muted-foreground">and {lines.length - 3} more</li>}
    </ul>
  );
}

function Row({ market, data, nav, allOff, style }: { market: Market; data: MarketOverview; nav: MarketNav; allOff: ReadonlySet<Place>; style: React.CSSProperties }) {
  const measured = measuredPlaces(market);
  return (
    <div style={style} className={cn("space-y-3 border-b p-4 last:border-b-0 lg:items-center lg:space-y-0", GRID)}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold">{marketTitle(market)}</h3>
          {market.status === "unmeasured" && (
            <Badge variant="muted" title={`Fewer than 2 of the ${PLACES.length} places have a reading for this market, so it is not called won or lost.`}>
              Not enough measured
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground" title={market.keywords.join("\n")}>
          {TIER_WORD[market.tier]} · {market.keywords.length} search{market.keywords.length === 1 ? "" : "es"}
          {market.status === "unmeasured" ? ` · ${measured} of ${PLACES.length} places read` : ""}
        </p>
        {market.demand && (
          <p className="text-xs text-muted-foreground">
            {market.demand.searches.toLocaleString("en-US")} searches a month{market.demand.worthUsd != null ? `, top spot worth about ${fmtUsd(market.demand.worthUsd)}` : ""}
          </p>
        )}
      </div>
      {/* Phones and tablets: the places two to a row (a place that is off everywhere is left out); wide screens: the row's own columns. */}
      <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:contents">
        {PLACES.map((p) =>
          allOff.has(p) ? (
            <span key={p} className="hidden text-center text-xs text-muted-foreground lg:block" aria-label={`${PLACE_LABEL[p]}: not measured`}>
              —
            </span>
          ) : (
            <CellBox key={p} cell={market.cells[p]} place={p} cover={coverageRow(data, p)} nav={nav} />
          ),
        )}
      </div>
      <div className="min-w-0">
        <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:hidden">Who is ahead</p>
        <Ahead market={market} data={data} nav={nav} />
      </div>
    </div>
  );
}

export function Scoreboard({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const markets = sortMarkets(data.markets);
  const allOff = React.useMemo(() => new Set<Place>(markets.length === 0 ? [] : PLACES.filter((p) => markets.every((m) => (m.cells[p]?.state ?? "off") === "off"))), [markets]);
  const style = columns(allOff);
  const offList = PLACES.filter((p) => allOff.has(p));
  return (
    <section aria-labelledby="mk-score" className="space-y-3">
      <div>
        <h2 id="mk-score" className="text-base font-semibold">Scoreboard</h2>
        <p className="text-sm text-muted-foreground">One row per market: a service in an area. Click a cell to see the check, the grid or the answer behind it; hover for the details.</p>
      </div>
      {data.notes.length > 0 && (
        <ul className="space-y-0.5 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {offList.length > 0 && (
        <p className="text-xs text-muted-foreground lg:hidden">Not measured for any market: {offList.map((p) => PLACE_LABEL[p]).join(", ")}. The switches are in the strip above.</p>
      )}
      {markets.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No markets yet: track a few searches for this client and they group into markets here.</Card>
      ) : (
        <Card className="overflow-hidden">
          <div style={style} className={cn("hidden border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground", GRID)}>
            <span>Market</span>
            {PLACES.map((p) => (
              <span key={p} className={cn(allOff.has(p) && "text-center font-normal")}>
                {PLACE_LABEL[p]}
                {allOff.has(p) && <span className="block text-[11px]">not measured</span>}
              </span>
            ))}
            <span>Who is ahead</span>
          </div>
          <div>
            {markets.map((m) => (
              <Row key={m.id} market={m} data={data} nav={nav} allOff={allOff} style={style} />
            ))}
          </div>
        </Card>
      )}
    </section>
  );
}
