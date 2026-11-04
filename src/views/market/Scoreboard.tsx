// 2. Scoreboard: one row per market (a service in an area; money markets first), with the places as quiet chips and who is
// ahead. A cell is the number plus ONE short line; the variants, depth, place and date are in its tooltip and in the proof it opens.
//
// A place that is not measured for ANY market is said once, under the title ("Not measured for any market: …") and has no column: the
// coverage strip above holds the switch and the price. A market with no reading in a place that is measured elsewhere ("no AI
// prompt yet") gets one short line. Never a zero.
//
// Wide screens: a DataTable in a TableFrame. Below 1100px each market is a card (PhoneCards), so nothing scrolls sideways.

import { chipLabel } from "@/lib/market/visibility";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpRight, Target } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { cn, fmtInt } from "@/lib/utils";
import { PLACES, type Cell, type CoverageRow, type Market, type MarketOverview, type Place } from "@/lib/market/types";
import { CELL_STYLE, PLACE_LABEL, TIER_WORD, aheadLines, coverageRow, marketTitle, measuredPlaces, shortLine, sortMarkets } from "./format";
import type { MarketNav } from "./nav";

const NO_READING: Partial<Record<Place, string>> = { ai: "No AI question yet", aiKeyword: "No keyword answer yet", aiOverview: "No AI Overview seen" };

/** A place the data has no cell for reads as not measured. */
const OFF: Cell = { state: "off", value: null, label: "", detail: null, checkedAt: null, place: null, proof: null };

function tooltip(cell: Cell): string {
  return [cell.label, cell.detail, [cell.place && `checked from ${cell.place}`, cell.checkedAt ? fmtDateTime(cell.checkedAt) : ""].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
}

function CellView({ cell, place, cover, nav }: { cell: Cell; place: Place; cover: CoverageRow | undefined; nav: MarketNav }) {
  if (cell.state === "off" && !/too few readings/i.test(cell.label)) {
    const sw = cover && cover.state === "off" && cover.switch && cover.switch.kind !== "none" ? cover.switch : null;
    if (!sw) return <span className="block truncate text-xs text-muted-foreground">{NO_READING[place] ?? "No reading yet"}</span>;
    return (
      <span className="block min-w-0">
        <span className="block truncate text-xs text-muted-foreground">Not measured</span>
        <button
          type="button"
          onClick={() => nav.openSwitch(sw.kind)}
          className="block max-w-full truncate rounded text-left text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title="Open the switch"
        >
          {cover?.costPerMonthUsd != null ? `Switch on · ${fmtMoney(cover.costPerMonthUsd)} a month` : "Switch on"}
        </button>
      </span>
    );
  }
  const st = CELL_STYLE[cell.state];
  const line = shortLine(cell.detail);
  const proof = cell.proof;
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1">
        <span className="sr-only">{st.word}: </span>
        <Chip variant={st.variant}>{chipLabel(cell.label)}</Chip>
        {proof && <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />}
      </span>
      {line && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{line}</span>}
    </>
  );
  return proof ? (
    <button
      type="button"
      onClick={() => nav.openProof(proof)}
      className={cn("block w-full min-w-0 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      title={`${tooltip(cell)}\n(click to open the proof)`}
    >
      {body}
    </button>
  ) : (
    <span className="block w-full min-w-0 text-left" title={tooltip(cell)}>
      {body}
    </span>
  );
}

/** Who is ahead: one line per merged competitor. A wide row has room for two lines; a phone card for three. */
function Ahead({ market, data, nav, wide }: { market: Market; data: MarketOverview; nav: MarketNav; wide: boolean }) {
  const lines = aheadLines(market, data);
  if (lines.length === 0) return <span className="block text-xs text-muted-foreground">No one named yet.</span>;
  const room = wide ? 2 : 3;
  const shown = lines.length <= room ? lines : lines.slice(0, room - 1);
  const more = lines.length - shown.length;
  return (
    <span className="block min-w-0 space-y-0.5 text-xs" title={lines.map((l) => `${l.name}: ${l.parts.join(", ")}`).join("\n")}>
      {shown.map((l) => (
        <button key={l.entityId} type="button" onClick={() => nav.toCompetitors()} className="block max-w-full truncate text-left hover:underline">
          <span className="font-medium text-foreground">{l.name}</span>
          <span className="text-muted-foreground"> · {l.parts.join(" · ")}</span>
        </button>
      ))}
      {more > 0 && <span className="block text-[11px] text-muted-foreground">and {more} more</span>}
    </span>
  );
}

function MarketCell({ market }: { market: Market }) {
  const measured = measuredPlaces(market);
  return (
    <span className="block min-w-0" title={market.keywords.join("\n")}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{marketTitle(market)}</span>
        {market.status === "unmeasured" && (
          <Chip variant="neutral" title={`Fewer than 2 of the ${PLACES.length} places have a reading for this market, so it is not called won or lost.`}>
            Not enough measured
          </Chip>
        )}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {TIER_WORD[market.tier]} · {market.keywords.length} search{market.keywords.length === 1 ? "" : "es"}
        {market.status === "unmeasured" ? ` · ${measured} of ${PLACES.length} places read` : ""}
      </span>
    </span>
  );
}

function DemandCell({ market }: { market: Market }) {
  const d = market.demand;
  if (!d) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block min-w-0" title={d.worthUsd != null ? `${fmtInt(d.searches)} searches a month; the top spot is worth about ${fmtMoney(d.worthUsd)} a month` : `${fmtInt(d.searches)} searches a month`}>
      <span className="block truncate text-sm tabular-nums">{fmtInt(d.searches)}</span>
      {d.worthUsd != null && <span className="block truncate text-xs text-muted-foreground">top spot {fmtMoney(d.worthUsd)}</span>}
    </span>
  );
}

function makeColumns(data: MarketOverview, nav: MarketNav, places: readonly Place[], hasDemand: boolean): ColumnDef<Market, unknown>[] {
  const cols: ColumnDef<Market, unknown>[] = [
    {
      id: "market",
      header: "Market",
      size: COL_W.primary,
      accessorFn: (m) => marketTitle(m),
      cell: ({ row }) => <MarketCell market={row.original} />,
      meta: { label: "Market" } satisfies ColumnMetaRL,
    },
  ];
  if (hasDemand) {
    cols.push({
      id: "demand",
      header: "Searches a month",
      size: COL_W.number,
      accessorFn: (m) => m.demand?.searches ?? undefined,
      cell: ({ row }) => <DemandCell market={row.original} />,
      meta: { label: "Searches a month", align: "right", exportValue: (m: Market) => m.demand?.searches } satisfies ColumnMetaRL,
    });
  }
  for (const p of places) {
    cols.push({
      id: p,
      header: PLACE_LABEL[p],
      size: COL_W.status,
      accessorFn: (m) => m.cells[p]?.value ?? undefined,
      cell: ({ row }) => <CellView cell={row.original.cells[p] ?? OFF} place={p} cover={coverageRow(data, p)} nav={nav} />,
      meta: { label: PLACE_LABEL[p], exportValue: (m: Market) => m.cells[p]?.label } satisfies ColumnMetaRL,
    });
  }
  cols.push({
    id: "ahead",
    header: "Who is ahead",
    size: COL_W.text,
    accessorFn: (m) => aheadLines(m, data).map((l) => l.name).join(" "),
    cell: ({ row }) => <Ahead market={row.original} data={data} nav={nav} wide />,
    meta: { label: "Who is ahead", exportValue: (m: Market) => aheadLines(m, data).map((l) => l.name).join("; ") } satisfies ColumnMetaRL,
  });
  return cols;
}

export function Scoreboard({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const markets = React.useMemo(() => sortMarkets(data.markets), [data.markets]);
  const allOff = React.useMemo(() => new Set<Place>(markets.length === 0 ? [] : PLACES.filter((p) => markets.every((m) => (m.cells[p]?.state ?? "off") === "off"))), [markets]);
  const places = PLACES.filter((p) => !allOff.has(p));
  const offList = PLACES.filter((p) => allOff.has(p));
  const hasDemand = markets.some((m) => m.demand);
  const searchText = (m: Market) => `${marketTitle(m)} ${m.keywords.join(" ")} ${aheadLines(m, data).map((l) => l.name).join(" ")}`;
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? markets.filter((m) => searchText(m).toLowerCase().includes(q)) : markets;
  return (
    <Section title="Scoreboard" description="One row per market: a service in an area. Click a cell to see the check, the grid or the answer behind it; hover for the details.">
      {data.notes.length > 0 && (
        <Note tone="info">
          {data.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </Note>
      )}
      {offList.length > 0 && <p className="text-xs text-muted-foreground">Not measured for any market: {offList.map((p) => PLACE_LABEL[p]).join(", ")}. The switches are in the strip above.</p>}
      {markets.length === 0 ? (
        <EmptyState icon={Target} compact title="No markets yet" description="Track a few searches for this client and they group into markets here." />
      ) : wide ? (
        <TableFrame rows={markets.length} density="twoLine">
          <DataTable<Market>
            data={markets}
            columns={makeColumns(data, nav, places, hasDemand)}
            getRowId={(m) => m.id}
            searchText={searchText}
            searchPlaceholder="Search the markets…"
            exportName="ranklens-market-scoreboard"
            density="twoLine"
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the markets…" label="Search the markets" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(m) => m.id}
            title={(m) => <MarketCell market={m} />}
            stats={(m) => [
              ...places.map((p) => ({ label: PLACE_LABEL[p], value: <CellView cell={m.cells[p] ?? OFF} place={p} cover={coverageRow(data, p)} nav={nav} /> })),
              { label: "Searches a month", value: m.demand ? <DemandCell market={m} /> : null },
              { label: "Who is ahead", value: <Ahead market={m} data={data} nav={nav} wide={false} /> },
            ]}
            empty={`No market matches “${cardSearch}”.`}
          />
        </div>
      )}
    </Section>
  );
}
