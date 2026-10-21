// Costs → Overview: the month's total and its 12-month trend, by category, vendor, feature and client, measured against entered, and the money saved.
// Every figure says where it came from; shared costs are split evenly across the active clients, and a client's cost is its own plus its share.

import * as React from "react";
import { Wallet } from "lucide-react";
import { formatMoney, type Money } from "@/lib/costs/model";
import type { CostReport } from "@/lib/costs/report";
import { costSettings, costSettingsSave, type CostClient } from "@/lib/costs/client";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field, CheckRow, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Toolbar } from "@/components/ui/toolbar";
import { EmptyState } from "@/components/EmptyState";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { CostTable, TwoLines, monthLong, type CostCol } from "./ui";
import { Trend } from "./Trend";

const weight = (m: Money) => Object.values(m).reduce((a, b) => a + b, 0);

function againstLast(r: CostReport): { text: string; sub: string } {
  // A month that is not over, set against a whole one, read as a big saving ("-78% on September" on the 9th). Not a comparison until it is complete.
  if (r.partial) return { text: "so far", sub: `not comparable with ${monthLong(r.previous.month)} yet: this month is still running` };
  const ch = r.previous.change;
  const cur = Object.keys(ch).filter((c) => ch[c].amount !== 0);
  if (!cur.length) return { text: "the same", sub: `as ${monthLong(r.previous.month)}` };
  return {
    text: cur.map((c) => `${ch[c].amount > 0 ? "+" : "-"}${formatMoney({ [c]: Math.abs(ch[c].amount) })}`).join(" "),
    sub: `on ${monthLong(r.previous.month)}${cur.length === 1 && ch[cur[0]].pct != null ? ` (${Math.abs(Math.round(ch[cur[0]].pct as number))}%)` : ""}`,
  };
}

type CategoryRow = CostReport["byCategory"][number];
type VendorRow = CostReport["byVendor"][number];
type FeatureRow = CostReport["byFeature"][number];
type ClientRow = CostReport["perClient"][number];
type SavingRow = CostReport["savings"]["rows"][number];

/** The same three money columns for the rows that have a total, a measured and an entered part. */
function moneyCols<T extends { total: Money; measured: Money; entered: Money }>(): CostCol<T>[] {
  const col = (id: "total" | "measured" | "entered", header: string): CostCol<T> => ({
    id,
    header,
    width: "number",
    right: true,
    cell: (r) => formatMoney(r[id]),
    value: (r) => weight(r[id]),
    csv: (r) => formatMoney(r[id]),
  });
  return [col("total", "Total"), col("measured", "Measured"), col("entered", "Entered")];
}

const CATEGORY_COLS: CostCol<CategoryRow>[] = [{ id: "category", header: "Category", width: "text", cell: (c) => c.label, value: (c) => c.label }, ...moneyCols<CategoryRow>()];
const VENDOR_COLS: CostCol<VendorRow>[] = [{ id: "vendor", header: "Vendor", width: "text", cell: (v) => <span title={v.vendor}>{v.vendor}</span>, value: (v) => v.vendor }, ...moneyCols<VendorRow>()];

const FEATURE_COLS: CostCol<FeatureRow>[] = [
  { id: "what", header: "What", width: "primary", cell: (f) => <TwoLines top={f.label} bottom={f.how} title={`${f.label}: ${f.how}`} />, value: (f) => f.label },
  { id: "vendor", header: "Vendor", width: "status", cell: (f) => f.vendor, value: (f) => f.vendor },
  { id: "cost", header: "Cost", width: "number", right: true, cell: (f) => formatMoney(f.total), value: (f) => weight(f.total), csv: (f) => formatMoney(f.total) },
];

const CLIENT_COLS: CostCol<ClientRow>[] = [
  {
    id: "client",
    header: "Client",
    width: "primary",
    cell: (c) => (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate" title={c.client.name}>
          {c.client.name}
        </span>
        {c.excluded && <Chip variant="neutral">Left out of shares</Chip>}
      </span>
    ),
    value: (c) => c.client.name,
  },
  { id: "own", header: "Its own costs", width: "number", right: true, cell: (c) => formatMoney(c.own), value: (c) => weight(c.own), csv: (c) => formatMoney(c.own) },
  { id: "share", header: "Share of shared", width: "number", right: true, cell: (c) => formatMoney(c.share), value: (c) => weight(c.share), csv: (c) => formatMoney(c.share) },
  { id: "total", header: "Total", width: "number", right: true, cell: (c) => <span className="font-medium">{formatMoney(c.total)}</span>, value: (c) => weight(c.total), csv: (c) => formatMoney(c.total) },
];

const wouldCostText = (s: SavingRow) => (s.wouldCost ? (s.wouldCost.low === s.wouldCost.high ? formatMoney({ [s.currency]: s.wouldCost.low }) : `${formatMoney({ [s.currency]: s.wouldCost.low })}–${formatMoney({ [s.currency]: s.wouldCost.high })}`) : s.left ? `Left out: ${s.left}` : "Left out");
const pricedText = (s: SavingRow) => (s.per === "flat" ? "Flat" : `Per ${s.per}${s.quantity != null ? ` × ${s.quantity}` : ""}`);
const SAVING_COLS: CostCol<SavingRow>[] = [
  { id: "tool", header: "Instead of", width: "primary", cell: (s) => <TwoLines top={s.tool} bottom={s.wouldCost || !s.left ? s.replaces : `${s.replaces} · left out: ${s.left}`} title={s.tool} />, value: (s) => s.tool },
  { id: "priced", header: "Priced", width: "status", cell: (s) => pricedText(s), value: (s) => pricedText(s) },
  {
    id: "would",
    header: "Would cost",
    width: "status",
    right: true,
    cell: (s) => (s.wouldCost ? wouldCostText(s) : <span className="text-muted-foreground">Left out</span>),
    value: (s) => (s.wouldCost ? s.wouldCost.high : null),
    csv: (s) => wouldCostText(s),
  },
  { id: "source", header: "Source", width: "text", cell: (s) => <TwoLines top={s.source} bottom={s.checkedOn ? `Checked ${fmtDate(s.checkedOn)}` : undefined} title={s.source} />, value: (s) => s.source },
];

/** Which projects carry a share: the owner's own list on top of the sample projects, which are always left out. */
function SharesSetting({ clients, onChanged }: { clients: CostClient[]; onChanged: () => void }) {
  const [left, setLeft] = React.useState<string[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    costSettings()
      .then((s) => live && setLeft(s.excludedClients))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);
  const toggle = async (id: string) => {
    if (!left) return;
    const next = left.includes(id) ? left.filter((x) => x !== id) : [...left, id];
    setBusy(true);
    setError(null);
    try {
      await costSettingsSave(next);
      setLeft(next);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-4">
      <details>
        <summary className="cursor-pointer text-sm font-semibold">Which clients share the shared costs</summary>
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted-foreground">A tick means the client carries a share. Sample projects and "My First Project" are always left out.</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {clients.map((c) => {
              const always = c.excluded && !left?.includes(c.id);
              return (
                <CheckRow
                  key={c.id}
                  checked={!c.excluded}
                  disabled={busy || !left || always}
                  onChange={() => void toggle(c.id)}
                  label={
                    <span className="block truncate" title={c.name}>
                      {c.name}
                    </span>
                  }
                  help={always ? "Always left out" : undefined}
                />
              );
            })}
          </div>
          {error && <Note tone="bad">Couldn't save the list: {error}. Try again.</Note>}
        </div>
      </details>
    </Card>
  );
}

export function Overview({
  report: r,
  problems,
  clients,
  onChanged,
  month,
  months,
  thisMonth,
  onMonth,
}: {
  report: CostReport;
  problems: string[];
  clients: CostClient[];
  onChanged: () => void;
  month: string;
  months: string[];
  thisMonth: string;
  onMonth: (m: string) => void;
}) {
  const last = againstLast(r);
  const hasAny = Object.keys(r.totals).length > 0;
  return (
    <div className="space-y-6">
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

      <StatGrid cols={4}>
        <StatCard label={r.partial ? `${monthLong(r.month)} so far` : monthLong(r.month)} value={formatMoney(r.totals)} meta={r.partial ? "the month is not over" : undefined} title={formatMoney(r.totals)} />
        <StatCard label="Against last month" value={last.text} meta={last.sub} title={`${monthLong(r.previous.month)}: ${formatMoney(r.previous.totals)}`} />
        <StatCard label="Measured by RankLens" value={formatMoney(r.measured)} meta={`${formatMoney(r.entered)} entered by hand`} title="Counted by RankLens from its own records" />
        <StatCard label="Saved against other tools" value={r.savings.text} meta="a range, not an exact figure" title={r.savings.note} />
      </StatGrid>

      {!hasAny && (
        <EmptyState
          compact
          icon={Wallet}
          title={`Nothing on record for ${monthLong(r.month)} yet`}
          description="Measured costs fill in by themselves as RankLens works. Add what you pay by hand on the Ledger tab."
        />
      )}

      <Section title="The last 12 months" description="Measured and entered together, one month per bar.">
        <Card className="p-4">
          <Trend r={r} />
        </Card>
      </Section>

      <Section title="By category">
        <CostTable rows={r.byCategory} cols={CATEGORY_COLS} getId={(c) => c.category} searchText={(c) => c.label} exportName="ranklens-costs-by-category" empty={{ icon: Wallet, title: "No cost this month" }} />
      </Section>

      <Section title="By vendor">
        <CostTable rows={r.byVendor} cols={VENDOR_COLS} getId={(v) => `${v.vendor}|${v.category}`} searchText={(v) => v.vendor} exportName="ranklens-costs-by-vendor" empty={{ icon: Wallet, title: "No cost this month" }} />
      </Section>

      <Section
        title="What RankLens measured"
        description={
          r.dataforseo.total > 0 || r.byFeature.length
            ? `DataForSEO this month: ${formatMoney({ USD: r.dataforseo.total })}${r.dataforseo.logDays ? ` (the daily spend log, ${r.dataforseo.logDays} ${r.dataforseo.logDays === 1 ? "day" : "days"} recorded)` : " (what the features account for; the daily spend log has no day recorded this month)"}${r.dataforseo.notItemised > 0 ? `, of which ${formatMoney({ USD: r.dataforseo.notItemised })} no feature accounts for` : ""}.`
            : "Counted from RankLens's own records: the daily spend log, its stores and the Link Plan."
        }
      >
        <CostTable
          rows={r.byFeature}
          cols={FEATURE_COLS}
          getId={(f) => `${f.feature}|${f.vendor}`}
          searchText={(f) => `${f.label} ${f.vendor}`}
          density="twoLine"
          exportName="ranklens-costs-measured"
          empty={{ icon: Wallet, title: "Nothing measured this month" }}
        />
        {r.daily.days > 0 && (
          <p className="text-xs text-muted-foreground">
            Daily spend log for the month: DataForSEO {formatMoney({ USD: r.daily.dataforseoUsd })} (of which AI visibility {formatMoney({ USD: r.daily.aiUsd })}), Ahrefs {fmtInt(r.daily.ahrefsUnits)} units, Semrush {fmtInt(r.daily.semrushUnits)} units{r.daily.mangoolsRows > 0 ? `, Mangools ${fmtInt(r.daily.mangoolsRows)} backlink rows` : ""}. Units and rows are not dollars: the Ahrefs, Semrush and Mangools plans are entered on the Ledger.
          </p>
        )}
      </Section>

      <Section title="Cost per client" description={`A client's cost is its own lines plus its share of the shared ones (${formatMoney(r.sharedTotal)} this month), split evenly across the ${r.activeClients} active ${r.activeClients === 1 ? "client" : "clients"}.`}>
        <CostTable
          rows={r.perClient}
          cols={CLIENT_COLS}
          getId={(c) => c.client.id}
          searchText={(c) => c.client.name}
          exportName="ranklens-costs-per-client"
          empty={{ icon: Wallet, title: "No active client this month" }}
        />
        {Object.keys(r.sharedUnsplit).length > 0 && <Note tone="warning">Shared costs of {formatMoney(r.sharedUnsplit)} are not split: there is no active client this month.</Note>}
        <SharesSetting clients={clients} onChanged={onChanged} />
      </Section>

      <Section title="Money saved" description="What the tools RankLens and CloudPush stand in for would cost this month, less what we spent on the matching features: a range, never an exact figure.">
        <Note tone="neutral">
          The other tools would cost {Object.keys(r.savings.wouldCost).length ? Object.entries(r.savings.wouldCost).map(([c, v]) => `${formatMoney({ [c]: v.low })}–${formatMoney({ [c]: v.high })}`).join(" + ") : "nothing yet"}; we spent {formatMoney(r.savings.spent)} on the matching features.
          {r.savings.oldestCheckDays != null && ` The oldest price was checked ${r.savings.oldestCheckDays} days ago.`}
        </Note>
        <CostTable
          rows={r.savings.rows}
          cols={SAVING_COLS}
          getId={(s) => s.id}
          searchText={(s) => `${s.tool} ${s.replaces}`}
          density="twoLine"
          exportName="ranklens-costs-savings"
          empty={{ icon: Wallet, title: "No comparison price is set", description: "Add the tools you would otherwise buy on the Comparison tab." }}
        />
      </Section>

      <div className="space-y-2">
        {r.notes.map((n) => (
          <p key={n} className="text-xs text-muted-foreground">
            {n}
          </p>
        ))}
        {problems.map((p) => (
          <Note key={p} tone="warning">
            Could not count: {p}.
          </Note>
        ))}
      </div>
    </div>
  );
}
