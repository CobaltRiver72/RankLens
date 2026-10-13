// 2. Scoreboard: one row per market (a service in an area; money markets first), with the five places as coloured cells and who is
// ahead. A cell shows its number, why, and where and when it was checked from; clicking it opens the proof. A cell that is not
// measured says so, with what switching it on costs: never a zero.
//
// Wide screens: one grid. Below 1024px each market is a card, so nothing scrolls sideways.

import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PLACES, type Cell, type CoverageRow, type Market, type MarketOverview, type Place } from "@/lib/market/types";
import { CELL_STYLE, PLACE_LABEL, STATUS_WORD, TIER_WORD, competitorName, coverageRow, fmtDay, fmtUsd, marketTitle, sortMarkets } from "./format";
import type { MarketNav } from "./nav";

/** The row's columns on wide screens: market, five places, who is ahead. */
export const SCORE_COLS = "lg:grid lg:grid-cols-[minmax(9rem,1.1fr)_repeat(5,minmax(0,1fr))_minmax(8rem,1.1fr)] lg:gap-2";

function CellBox({ cell, place, cover, nav }: { cell: Cell; place: Place; cover: CoverageRow | undefined; nav: MarketNav }) {
  const st = CELL_STYLE[cell.state];
  const off = cell.state === "off";
  const sw = off && cover && cover.state === "off" && cover.switch && cover.switch.kind !== "none" ? cover.switch : null;
  const act = off ? (sw ? () => nav.openSwitch(sw.kind) : null) : cell.proof ? () => nav.openProof(cell.proof!) : null;
  const when = fmtDay(cell.checkedAt);
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[11px] font-medium">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)} aria-hidden />
        <span className="lg:hidden">{PLACE_LABEL[place]} · </span>
        {st.word}
        {act && <ArrowUpRight className="ml-auto h-3 w-3 shrink-0 opacity-60" aria-hidden />}
      </span>
      <span className={cn("block text-sm font-semibold", off && "font-medium")}>{off ? "Not measured" : cell.label}</span>
      {off ? (
        <span className="block text-xs">
          {sw ? `Switch on: ${cover?.costPerMonthUsd != null ? `${fmtUsd(cover.costPerMonthUsd)} a month` : "cost shown first"}` : cover && cover.state !== "off" ? "No reading for this market yet" : "Not read for this client"}
        </span>
      ) : (
        <>
          {cell.detail && <span className="block text-xs opacity-90">{cell.detail}</span>}
          {(cell.place || when) && <span className="block text-[11px] opacity-70">{[cell.place, when].filter(Boolean).join(" · ")}</span>}
        </>
      )}
    </>
  );
  const cls = cn("flex min-w-0 flex-col gap-0.5 rounded-lg border p-2.5 text-left", st.box, act && "transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring");
  return act ? (
    <button type="button" onClick={act} className={cls} title={off ? "Open the switch" : "Open the proof"}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Ahead({ market, data, nav }: { market: Market; data: MarketOverview; nav: MarketNav }) {
  if (market.ahead.length === 0) return <p className="text-xs text-muted-foreground">No one named yet.</p>;
  return (
    <ul className="space-y-1.5">
      {market.ahead.slice(0, 3).map((a, i) => (
        <li key={`${a.entityId}-${a.place}-${i}`} className="text-xs">
          <button type="button" onClick={() => nav.toCompetitors()} className="text-left font-medium text-foreground hover:underline">
            {competitorName(data, a.entityId)}
          </button>
          <span className="block text-muted-foreground">
            {a.why} <span className="opacity-70">({PLACE_LABEL[a.place]})</span>
          </span>
        </li>
      ))}
      {market.ahead.length > 3 && <li className="text-[11px] text-muted-foreground">and {market.ahead.length - 3} more</li>}
    </ul>
  );
}

function Row({ market, data, nav }: { market: Market; data: MarketOverview; nav: MarketNav }) {
  const status = STATUS_WORD[market.status];
  const first = market.keywords[0];
  return (
    <div className={cn("space-y-3 border-b p-4 last:border-b-0 lg:items-start lg:space-y-0", SCORE_COLS)}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold">{marketTitle(market)}</h3>
          <Badge variant={status.variant}>{status.word}</Badge>
        </div>
        <p className="text-xs text-muted-foreground" title={market.keywords.join(", ")}>
          {TIER_WORD[market.tier]} · {first}
          {market.keywords.length > 1 ? ` + ${market.keywords.length - 1} more` : ""}
        </p>
        <p className="text-xs text-muted-foreground">{market.demand ? `${market.demand.searches.toLocaleString("en-US")} searches a month${market.demand.worthUsd != null ? `, top spot worth about ${fmtUsd(market.demand.worthUsd)}` : ""}` : "Demand not read"}</p>
      </div>
      {/* Phones and tablets: the five places two to a row; wide screens: the row's own columns (display: contents). */}
      <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:contents">
        {PLACES.map((p) => (
          <CellBox key={p} cell={market.cells[p]} place={p} cover={coverageRow(data, p)} nav={nav} />
        ))}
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
  return (
    <section aria-labelledby="mk-score" className="space-y-3">
      <div>
        <h2 id="mk-score" className="text-base font-semibold">Scoreboard</h2>
        <p className="text-sm text-muted-foreground">
          One row per market: a service in an area. Click a cell to see the check, the grid or the answer behind it.
        </p>
      </div>
      {data.notes.length > 0 && (
        <ul className="space-y-0.5 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {markets.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No markets yet: track a few searches for this client and they group into markets here.</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className={cn("hidden border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground", SCORE_COLS)}>
            <span>Market</span>
            {PLACES.map((p) => (
              <span key={p}>{PLACE_LABEL[p]}</span>
            ))}
            <span>Who is ahead</span>
          </div>
          <div>
            {markets.map((m) => (
              <Row key={m.id} market={m} data={data} nav={nav} />
            ))}
          </div>
        </Card>
      )}
    </section>
  );
}
