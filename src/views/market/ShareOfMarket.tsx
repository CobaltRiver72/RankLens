// Share of market: what the client holds of each market, month by month, with the change against last month. The numbers are the stored monthly snapshots
// (src/lib/market/share.ts, server/reportStore.mjs), the same ones the monthly client report sends: pick a month and read exactly what that report said.
// The month running is "so far". Earlier months are rebuilt only from what is already stored (the button says so): nothing here is ever bought.
// A place nobody measures says "not measured" here (the client copy leaves it out): never a zero.

import { chipLabel } from "@/lib/market/visibility";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Loader2, RefreshCw } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDateTime, fmtMoney } from "@/lib/ui/format";
import { monthLabel } from "@/lib/report/monthly";
import { SHARE_PLACES, type MarketView, type PlaceView, type ShareMove, type SharePlace } from "@/lib/market/share";
import { marketShareRead, marketShareRun, type MarketShareRead } from "@/lib/reports/client";
import { PLACE_LABEL } from "./format";

const MOVE_WORD: Record<ShareMove, string> = { up: "Up", down: "Down", same: "No change", first: "First month" };

function Arrow({ move }: { move: ShareMove }) {
  if (move === "up") return <ArrowUp className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />;
  if (move === "down") return <ArrowDown className="h-3.5 w-3.5 shrink-0 text-bad" aria-hidden />;
  return null;
}

/** One place of one market: the client's reading as a chip, the change under it. */
function PlaceCell({ p }: { p: PlaceView }) {
  if (!p.measured) {
    return (
      <span className="block text-xs text-muted-foreground" title={p.state === "hardToWin" ? "Far from the shop: shown on the Market table, left out of the share." : "Not measured: nothing was read here."}>
        {p.state === "hardToWin" ? "Left out (far away)" : "Not measured"}
      </span>
    );
  }
  const under = p.move === "first" ? "first month" : p.move === "same" ? "no change" : p.before ? `was ${p.before.label}` : "";
  return (
    <span className="block min-w-0" title={[p.label, `${MOVE_WORD[p.move]}${p.before ? ` (was ${p.before.label})` : ""}`, p.leader ? `Leads: ${p.leader.name} (${p.leader.why})` : p.youLead ? "The client leads here" : ""].filter(Boolean).join("\n")}>
      <span className="flex min-w-0 items-center gap-1">
        <span className="sr-only">{MOVE_WORD[p.move]}: </span>
        <Chip variant="neutral">{chipLabel(p.label)}</Chip>
        <Arrow move={p.move} />
      </span>
      {under && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{under}</span>}
    </span>
  );
}

function ShareCell({ m }: { m: MarketView }) {
  if (m.share == null)
    return (
      <span className="block truncate text-xs text-muted-foreground" title={`Only ${m.measured} of ${SHARE_PLACES.length} places are read: a share needs at least 2, so the client copy leaves this market out.`}>
        Too few read
      </span>
    );
  const under = m.move === "first" ? "first month" : m.shareBefore != null ? `${MOVE_WORD[m.move].toLowerCase()}${m.move === "same" ? "" : ` from ${m.shareBefore}%`}` : "";
  return (
    <span className="block min-w-0">
      <span className="flex items-center gap-1">
        <span className="text-sm font-semibold tabular-nums">{m.share}%</span>
        <Arrow move={m.move} />
      </span>
      {under && <span className="block truncate text-xs text-muted-foreground">{under}</span>}
    </span>
  );
}

/** Who leads, by place: one line per business, "Detailers of Naples · Google #1, AI 11 of 16". */
function Leaders({ m }: { m: MarketView }) {
  const by = new Map<string, string[]>();
  for (const p of m.places) if (p.leader) by.set(p.leader.name, [...(by.get(p.leader.name) ?? []), p.leader.why]);
  const youLead = m.places.filter((p) => p.youLead && (SHARE_PLACES as readonly string[]).includes(p.place)).map((p) => PLACE_LABEL[p.place]);
  if (by.size === 0 && youLead.length === 0) return <span className="block text-xs text-muted-foreground">No one named yet.</span>;
  const lines = [...by.entries()].slice(0, 2);
  return (
    <span className="block min-w-0 space-y-0.5 text-xs">
      {youLead.length > 0 && <span className="block truncate font-medium text-foreground">You lead: {youLead.join(", ")}</span>}
      {lines.map(([name, why]) => (
        <span key={name} className="block truncate" title={`${name}: ${why.join(", ")}`}>
          <span className="font-medium text-foreground">{name}</span>
          <span className="text-muted-foreground"> · {why.join(", ")}</span>
        </span>
      ))}
      {by.size > lines.length && <span className="block text-[11px] text-muted-foreground">and {by.size - lines.length} more</span>}
    </span>
  );
}

const placeOf = (m: MarketView, p: SharePlace) => m.places.find((x) => x.place === p) as PlaceView;

function columns(): ColumnDef<MarketView, unknown>[] {
  const cols: ColumnDef<MarketView, unknown>[] = [
    {
      id: "market",
      header: "Market",
      size: COL_W.text,
      accessorFn: (m) => m.title,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate text-sm font-medium">{row.original.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{row.original.tier === "money" ? "Money" : row.original.tier === "supporting" ? "Supporting" : "Not sorted"} · {row.original.measured} of {SHARE_PLACES.length} places read</span>
        </span>
      ),
      meta: { label: "Market" } satisfies ColumnMetaRL,
    },
    {
      id: "share",
      header: "Share",
      size: COL_W.number,
      accessorFn: (m) => m.share ?? undefined,
      cell: ({ row }) => <ShareCell m={row.original} />,
      meta: { label: "Share", exportValue: (m: MarketView) => m.share } satisfies ColumnMetaRL,
    },
  ];
  for (const p of SHARE_PLACES) {
    cols.push({
      id: p,
      header: PLACE_LABEL[p],
      size: COL_W.status,
      accessorFn: (m) => placeOf(m, p).value ?? undefined,
      cell: ({ row }) => <PlaceCell p={placeOf(row.original, p)} />,
      meta: { label: PLACE_LABEL[p], exportValue: (m: MarketView) => placeOf(m, p).label } satisfies ColumnMetaRL,
    });
  }
  cols.push({
    id: "leads",
    header: "Who leads",
    size: COL_W.text,
    accessorFn: (m) => m.places.map((p) => p.leader?.name ?? "").join(" "),
    cell: ({ row }) => <Leaders m={row.original} />,
    meta: { label: "Who leads", exportValue: (m: MarketView) => m.places.map((p) => p.leader?.name).filter(Boolean).join("; ") } satisfies ColumnMetaRL,
  });
  return cols;
}

export function ShareOfMarket({ projectId }: { projectId: string }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const current = React.useMemo(() => new Date().toISOString().slice(0, 7), []);
  const [month, setMonth] = React.useState(current);
  const [read, setRead] = React.useState<(MarketShareRead & { clientId: string }) | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [running, setRunning] = React.useState(false);

  React.useEffect(() => {
    setMonth(current);
    setRead(null);
  }, [projectId, current]);
  React.useEffect(() => {
    let live = true;
    setError(null);
    marketShareRead(projectId, month).then(
      (r) => live && setRead({ ...r, clientId: projectId }),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [projectId, month]);

  async function fill() {
    setRunning(true);
    setError(null);
    try {
      await marketShareRun(projectId, 12);
      const again = await marketShareRead(projectId, month);
      setRead({ ...again, clientId: projectId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const mine = read && read.clientId === projectId ? read : null;
  const stored = mine?.months ?? [];
  const options = [...new Set([current, ...stored.map((m) => m.month)])].sort().reverse();
  const view = mine?.view ?? null;
  const markets = view?.markets ?? [];
  const off = view?.notMeasured ?? [];
  return (
    <Section
      title="Share of market"
      description="How much of each market the client holds, in the five places, against last month. These are the numbers the monthly report sends, kept for good."
      actions={
        <>
          <Field label="Month">
            <Select value={month} onChange={(e) => setMonth(e.target.value)}>
              {options.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                  {m === current ? " (so far)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="outline" disabled={running} onClick={fill} title="Rebuilds the months that were never stored from what is already stored. Nothing is bought.">
            {running ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}Fill in earlier months
          </Button>
        </>
      }
    >
      {error && <Note tone="bad">Couldn't read the share of market: {error}</Note>}
      {!mine && !error && <div className="h-24 animate-pulse rounded-xl border bg-muted/50" role="status" aria-label="Reading the share of market" />}
      {mine && !mine.stored && <Note tone="info">No share of market is stored for {monthLabel(month)}. "Fill in earlier months" builds it from what is already stored: nothing is bought.</Note>}
      {mine?.snapshot?.kind === "unavailable" && <Note tone="warning">{monthLabel(month)} could not be rebuilt: {mine.snapshot.note ?? "nothing was stored to read."}</Note>}
      {view && mine?.snapshot?.kind !== "unavailable" && (
        <>
          <p className="text-sm">
            {view.overall.share == null ? (
              "No market has two or more places read yet, so there is no overall share."
            ) : (
              <>
                <span className="font-semibold tabular-nums">About {view.overall.share}%</span> of {view.overall.markets === 1 ? "its market" : `its ${view.overall.markets} markets`}
                {markets.length > view.overall.markets ? ` (the other ${markets.length - view.overall.markets} of the ${markets.length} below have too few places read)` : ""}
                {view.overall.before != null && view.overall.move !== "same" ? `, ${view.overall.move} from ${view.overall.before}%` : view.overall.before != null ? `, about the same as last month (${view.overall.before}%)` : ", first month"}
                {view.against ? ` (against ${monthLabel(view.against.month)})` : ""}.
              </>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {mine?.kind === "sofar" ? "The month so far" : "The month's end"} · as of {fmtDateTime(view.asOf)}
            {view.backfilled ? " · rebuilt later from stored checks" : ""}
          </p>
          {off.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Not measured for any market: {off.map((o) => `${PLACE_LABEL[o.place]}${o.costPerMonthUsd != null ? ` (${fmtMoney(o.costPerMonthUsd)} a month to switch on)` : ""}`).join(", ")}. The client's copy leaves these out.
            </p>
          )}
          {markets.length === 0 ? (
            <p className="text-sm text-muted-foreground">No markets in this month.</p>
          ) : wide ? (
            <TableFrame rows={markets.length} density="twoLine">
              <DataTable<MarketView> data={markets} columns={columns()} getRowId={(m) => m.id} searchText={(m) => m.title} searchPlaceholder="Search the markets…" exportName="ranklens-share-of-market" density="twoLine" />
            </TableFrame>
          ) : (
            <PhoneCards
              rows={markets}
              getId={(m) => m.id}
              title={(m) => (
                <span className="block min-w-0">
                  <span className="block truncate text-sm font-medium">{m.title}</span>
                </span>
              )}
              stats={(m) => [
                { label: "Share", value: <ShareCell m={m} /> },
                ...SHARE_PLACES.map((p) => ({ label: PLACE_LABEL[p], value: <PlaceCell p={placeOf(m, p)} /> })),
                { label: "Who leads", value: <Leaders m={m} /> },
              ]}
            />
          )}
        </>
      )}
    </Section>
  );
}
