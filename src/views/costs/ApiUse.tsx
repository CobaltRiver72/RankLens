// Costs → API usage: how much of the three plan-based data APIs each client used (docs/COSTS-PLAN.md, "API usage"). Ahrefs is counted in API units, Mangools
// in backlink rows and Semrush in API units: the plans are paid by the month, so none of it is turned into dollars here. DataForSEO is dollars and has its own
// tab; its charge for the client sits beside the units so a client's whole month is one line.
// A "~" marks a figure that is the price list's estimate (nothing was read back); every other one is read back from the account or counted from the rows that came back.

import * as React from "react";
import { Gauge } from "lucide-react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Toolbar } from "@/components/ui/toolbar";
import { fmtInt } from "@/lib/utils";
import { API_SOURCE_NAME, API_UNIT_NAME, BASIS_NOTE, type UseClientLine, type UseFeatureLine, type UseTotals } from "@/lib/costs/apiUse";
import { costUsageMonth, costUsageMonths, type ApiUseMonth, type ApiUseMonthTotal } from "@/lib/costs/client";
import { CostTable, TwoLines, monthLong, monthMid, type CostCol } from "./ui";

const usd = (n: number): string => (n <= 0 ? "—" : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`);
/** A figure in its own units; "~" after it when part of it is the price list's estimate. */
const amount = (n: number, estimated: number): React.ReactNode =>
  n > 0 ? (
    <>
      {fmtInt(Math.round(n))}
      {estimated > 0 && <span title={BASIS_NOTE.estimated}> ~</span>}
    </>
  ) : (
    "—"
  );

const API_COLS = (): CostCol<UseClientLine>[] =>
  (["ahrefs", "mangools", "semrush"] as const).map((s) => ({
    id: s,
    header: `${API_SOURCE_NAME[s]} ${API_UNIT_NAME[s].short}`,
    hint: s === "mangools" ? "Backlink rows of the Mangools plan used (one row a link returned)" : `${API_SOURCE_NAME[s]} API units used`,
    width: "number",
    right: true,
    cell: (c) => amount(c.totals[s], c.estimated[s]),
    value: (c) => c.totals[s],
  }));

const clientCols: CostCol<UseClientLine>[] = [
  {
    id: "client",
    header: "Client",
    width: "primary",
    cell: (c) => <TwoLines top={c.name} bottom={c.features.length ? `${c.features.length} ${c.features.length === 1 ? "feature" : "features"}` : "DataForSEO only"} />,
    value: (c) => c.name,
  },
  ...API_COLS(),
  { id: "dfs", header: "DataForSEO", hint: "What DataForSEO charged this client in the month, in dollars (the DataForSEO spend tab)", width: "number", right: true, cell: (c) => usd(c.dataforseoUsd), value: (c) => c.dataforseoUsd, csv: (c) => c.dataforseoUsd },
];

const featureCols: CostCol<UseFeatureLine>[] = [
  { id: "feature", header: "Feature", width: "primary", cell: (f) => <TwoLines top={f.name} bottom={API_SOURCE_NAME[f.source]} />, value: (f) => `${f.name} ${API_SOURCE_NAME[f.source]}` },
  {
    id: "units",
    header: "Used",
    width: "number",
    right: true,
    cell: (f) => (
      <>
        {amount(f.units, f.estimatedUnits)} <span className="text-xs text-muted-foreground">{API_UNIT_NAME[f.source].short}</span>
      </>
    ),
    value: (f) => f.units,
    csv: (f) => f.units,
  },
  { id: "uses", header: "Times", width: "narrow", right: true, cell: (f) => fmtInt(f.uses), value: (f) => f.uses },
];

const monthCols: CostCol<ApiUseMonthTotal>[] = [
  { id: "month", header: "Month", width: "primary", cell: (m) => monthMid(m.month), value: (m) => m.month },
  ...(["ahrefs", "mangools", "semrush"] as const).map(
    (s): CostCol<ApiUseMonthTotal> => ({ id: s, header: `${API_SOURCE_NAME[s]} ${API_UNIT_NAME[s].short}`, width: "number", right: true, cell: (m) => amount(m.total[s], m.estimated[s]), value: (m) => m.total[s] }),
  ),
  { id: "uses", header: "Times", width: "narrow", right: true, cell: (m) => fmtInt(m.uses), value: (m) => m.uses },
];

const sum = (t: UseTotals) => t.ahrefs + t.mangools + t.semrush;

export function ApiUse({ refreshKey, month, months, thisMonth, onMonth }: { refreshKey: number; month: string; months: string[]; thisMonth: string; onMonth: (m: string) => void }) {
  const [data, setData] = React.useState<ApiUseMonth | null>(null);
  const [history, setHistory] = React.useState<ApiUseMonthTotal[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<UseClientLine | null>(null);

  React.useEffect(() => {
    let live = true;
    setData(null);
    costUsageMonth(month)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [month, refreshKey]);
  React.useEffect(() => {
    let live = true;
    costUsageMonths(12)
      .then((d) => live && setHistory(d.months))
      .catch(() => live && setHistory([]));
    return () => {
      live = false;
    };
  }, [refreshKey]);

  if (error && !data) return <Note tone="bad">Couldn't read the API usage: {error}. Reload to try again.</Note>;
  const t = data?.total;
  const est = data?.estimated;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        How much of the <span className="font-medium text-foreground">Ahrefs, Mangools and Semrush</span> plans each client used. Ahrefs and Semrush count API units, Mangools counts backlink rows, and none of it is turned into dollars: the plans are paid by the month.
        {data?.startedOn ? ` Counting began on ${data.startedOn}; earlier use is not here.` : ""}
      </p>
      <Toolbar
        left={
          <Field label="Month" className="w-full sm:w-64">
            <Select className="w-full" value={month} onChange={(e) => onMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLong(m)}
                  {m === thisMonth ? " (so far)" : ""}
                </option>
              ))}
            </Select>
          </Field>
        }
      />
      <Section title={`${monthLong(month)}${month === thisMonth ? " so far" : ""}, across clients`}>
        <StatGrid cols={4}>
          <StatCard label="Ahrefs units" value={t ? amount(t.ahrefs, est?.ahrefs ?? 0) : "…"} meta="all clients" />
          <StatCard label="Mangools rows" value={t ? amount(t.mangools, est?.mangools ?? 0) : "…"} meta="backlink rows, all clients" />
          <StatCard label="Semrush units" value={t ? amount(t.semrush, est?.semrush ?? 0) : "…"} meta="all clients" />
          <StatCard label="DataForSEO charged" value={data ? usd(data.dataforseoUsd) : "…"} meta="all clients, in dollars" />
        </StatGrid>
      </Section>

      <Section title={`By client, ${monthLong(month)}`} description="Each client's use of the three plans, with what DataForSEO charged it beside them. Click a client to see which features used it.">
        <CostTable
          rows={data?.clients ?? []}
          cols={clientCols}
          getId={(c) => c.client}
          searchText={(c) => c.name}
          density="twoLine"
          exportName="ranklens-api-usage-by-client"
          loading={!data}
          empty={{ icon: Gauge, title: "No Ahrefs, Mangools or Semrush use recorded in this month", description: "A backlinks pull, a keyword difficulty read, a competitor read or a Domains traffic check writes a line here as it happens." }}
          onRowClick={(c) => setOpen(c)}
          openLabel="See its features"
        />
        {data && data.clients.length > 0 && sum(data.estimated) > 0 && <Note tone="info">A "~" is the price list's figure: nothing was read back from the account for it. Every other figure is read back from the account or counted from the rows that came back.</Note>}
      </Section>

      <Section title="Month by month" description="Each month across every client.">
        <CostTable rows={history ?? []} cols={monthCols} getId={(m) => m.month} searchText={(m) => monthLong(m.month)} exportName="ranklens-api-usage-by-month" loading={!history} empty={{ icon: Gauge, title: "No month recorded yet" }} onRowClick={(m) => onMonth(m.month)} highlightId={month} openLabel="Look at this month" />
      </Section>

      <Sheet open={open != null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent width="max-w-2xl">
          {open && (
            <>
              <div className="border-b p-4 pr-12">
                <DialogTitle className="truncate">{open.name}</DialogTitle>
                <DialogDescription className="mt-1">What used the plans in {monthLong(month)}, biggest first.</DialogDescription>
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-4 scrollbar-thin">
                <CostTable rows={open.features} cols={featureCols} getId={(f) => `${f.source}|${f.feature}`} searchText={(f) => f.name} exportName="ranklens-api-usage-client-features" empty={{ icon: Gauge, title: "No Ahrefs, Mangools or Semrush use for this client" }} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
