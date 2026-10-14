// Costs → Overview: the month's total and its 12-month trend, by category, vendor, feature and client, measured against entered, and the money saved.
// Every figure says where it came from; shared costs are split evenly across the active clients, and a client's cost is its own plus its share.

import * as React from "react";
import { Loader2 } from "lucide-react";
import { formatMoney } from "@/lib/costs/model";
import type { CostReport } from "@/lib/costs/report";
import { costSettings, costSettingsSave, type CostClient } from "@/lib/costs/client";
import { Section, SourceChip, Stat, TableBox, monthLong, monthShort, td, tdn, th, thn } from "./ui";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { columnAt } from "@/lib/charts/chartMath";

function againstLast(r: CostReport): { text: string; sub: string } {
  // A month that is not over, set against a whole one, read as a big saving ("-78% on September" on the 9th). Not a comparison until it is complete.
  if (r.partial) return { text: "so far", sub: `a month still running: not comparable with ${monthLong(r.previous.month)} yet` };
  const ch = r.previous.change;
  const cur = Object.keys(ch).filter((c) => ch[c].amount !== 0);
  if (!cur.length) return { text: "the same", sub: `as ${monthLong(r.previous.month)}` };
  return {
    text: cur.map((c) => `${ch[c].amount > 0 ? "+" : "-"}${formatMoney({ [c]: Math.abs(ch[c].amount) })}`).join(" "),
    sub: `on ${monthLong(r.previous.month)}${cur.length === 1 && ch[cur[0]].pct != null ? ` (${Math.abs(Math.round(ch[cur[0]].pct as number))}%)` : ""}`,
  };
}

function Trend({ r }: { r: CostReport }) {
  // Bars are drawn in one currency (dollars when there are any): money in another currency is never added into them.
  const present = new Set(r.trend.flatMap((t) => Object.keys(t.total)));
  const cur = present.has("USD") || !present.size ? "USD" : ([...present].sort()[0] as string);
  const peak = Math.max(0, ...r.trend.map((t) => t.total[cur] ?? 0));
  const others = r.trend.some((t) => Object.keys(t.total).some((c) => c !== cur));
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys pick a month: its column stands out and the tooltip gives
  // its total, measured and entered.
  const ptr = useChartPointer<HTMLDivElement>({
    count: r.trend.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return columnAt(r.trend.length, b.width ? (cx - b.left) / b.width : 0);
    },
  });
  const act = ptr.active != null ? r.trend[ptr.active] : null;
  const anchor = (() => {
    if (ptr.active == null || !ptr.ref.current) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    const t = r.trend[ptr.active];
    const h = peak ? Math.max((t.total[cur] ?? 0) ? 3 : 0, Math.round(((t.total[cur] ?? 0) / peak) * 100)) : 0;
    return { x: b.left + ((ptr.active + 0.5) / r.trend.length) * b.width, y: b.bottom - (h / 100) * (b.height - 16) - 16 };
  })();
  return (
    <div className="space-y-1">
      <div
        ref={ptr.ref}
        tabIndex={0}
        {...ptr.handlers}
        className="flex h-28 touch-pan-y items-end gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="img"
        aria-label={`Spending in ${cur} over the last 12 months. Use the arrow keys to read each month.`}
      >
        {r.trend.map((t, i) => {
          const total = t.total[cur] ?? 0;
          const measured = t.measured[cur] ?? 0;
          const h = peak ? Math.max(total ? 3 : 0, Math.round((total / peak) * 100)) : 0;
          const mh = total ? (measured / total) * 100 : 0;
          return (
            <div key={t.month} className={`flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 transition-opacity ${ptr.active != null && ptr.active !== i ? "opacity-50" : ""}`}>
              <div className={`flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t ${t.month === r.month ? "ring-2 ring-ring" : ""}`} style={{ height: `${h}%` }}>
                <div className="bg-amber-400/70" style={{ height: `${100 - mh}%` }} />
                <div className="bg-sky-500/80" style={{ height: `${mh}%` }} />
              </div>
              <div className="text-[10px] text-muted-foreground">{monthShort(t.month)}</div>
            </div>
          );
        })}
      </div>
      {act && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox
            title={monthLong(act.month)}
            rows={[
              { label: "Total", value: formatMoney(act.total), strong: true },
              { label: "Measured", value: formatMoney(act.measured), swatchClass: "bg-sky-500/80" },
              { label: "Entered", value: formatMoney(act.entered), swatchClass: "bg-amber-400/70" },
            ]}
            footer={act.month === r.month ? "The month shown above." : undefined}
          />
        </FloatingTooltip>
      )}
      <p className="text-xs text-muted-foreground">
        <span className="mr-3 inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-sky-500/80" /> measured</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-amber-400/70" /> entered</span>
        {peak > 0 && <span className="ml-3">Tallest month: {formatMoney({ [cur]: peak })}.</span>}
        {others && <span className="ml-3">Money in other currencies is in the tables, not in the bars.</span>}
      </p>
    </div>
  );
}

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
    <details className="rounded-lg border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Which clients share the shared costs</summary>
      <p className="mt-2 text-xs text-muted-foreground">A tick means the client carries a share. Sample projects and "My First Project" are always left out.</p>
      <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
        {clients.map((c) => {
          const always = c.excluded && !left?.includes(c.id);
          return (
            <label key={c.id} className="flex min-w-0 items-center gap-2 text-sm">
              <input type="checkbox" disabled={busy || !left || always} checked={!c.excluded} onChange={() => void toggle(c.id)} />
              <span className="truncate" title={c.name}>
                {c.name}
                {always && <span className="text-xs text-muted-foreground"> (always left out)</span>}
              </span>
            </label>
          );
        })}
      </div>
      {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
    </details>
  );
}

export function Overview({ report: r, problems, clients, onChanged }: { report: CostReport; problems: string[]; clients: CostClient[]; onChanged: () => void }) {
  const last = againstLast(r);
  const hasAny = Object.keys(r.totals).length > 0;
  const perClientRows = r.perClient;
  return (
    <div className="space-y-6 pb-6">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label={r.partial ? `${monthLong(r.month)} so far` : monthLong(r.month)} value={formatMoney(r.totals)} sub={r.partial ? "the month is not over" : undefined} title={formatMoney(r.totals)} />
        <Stat label="Against last month" value={last.text} sub={last.sub} title={`${monthLong(r.previous.month)}: ${formatMoney(r.previous.totals)}`} />
        <Stat label="Measured by RankLens" value={formatMoney(r.measured)} sub={`${formatMoney(r.entered)} entered by hand`} title="Counted by RankLens from its own records" />
        <Stat label="Saved against other tools" value={r.savings.text} sub="a range, not an exact figure" title={r.savings.note} />
      </div>

      {!hasAny && <p className="rounded-lg border bg-card px-3 py-3 text-sm text-muted-foreground">Nothing is on record for {monthLong(r.month)} yet. Measured costs fill in by themselves as RankLens works; add what you pay by hand on the Ledger tab.</p>}

      <Section title="The last 12 months" hint="Measured and entered together, one month per bar.">
        <div className="rounded-lg border bg-card p-3">
          <Trend r={r} />
        </div>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="By category">
          <TableBox>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Category</th><th className={thn}>Total</th><th className={thn}>Measured</th><th className={thn}>Entered</th></tr></thead>
              <tbody className="divide-y">
                {r.byCategory.map((c) => (
                  <tr key={c.category}><td className={td}>{c.label}</td><td className={tdn}>{formatMoney(c.total)}</td><td className={tdn}>{formatMoney(c.measured)}</td><td className={tdn}>{formatMoney(c.entered)}</td></tr>
                ))}
                {!r.byCategory.length && <tr><td className={td} colSpan={4}>Nothing yet.</td></tr>}
              </tbody>
            </table>
          </TableBox>
        </Section>
        <Section title="By vendor">
          <TableBox>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Vendor</th><th className={thn}>Total</th><th className={thn}>Measured</th><th className={thn}>Entered</th></tr></thead>
              <tbody className="divide-y">
                {r.byVendor.map((v) => (
                  <tr key={`${v.vendor}|${v.category}`}><td className={`${td} max-w-[14rem] truncate`} title={v.vendor}>{v.vendor}</td><td className={tdn}>{formatMoney(v.total)}</td><td className={tdn}>{formatMoney(v.measured)}</td><td className={tdn}>{formatMoney(v.entered)}</td></tr>
                ))}
                {!r.byVendor.length && <tr><td className={td} colSpan={4}>Nothing yet.</td></tr>}
              </tbody>
            </table>
          </TableBox>
        </Section>
      </div>

      <Section
        title="What RankLens measured"
        hint={
          r.dataforseo.total > 0 || r.byFeature.length
            ? `DataForSEO this month: ${formatMoney({ USD: r.dataforseo.total })}${r.dataforseo.logDays ? ` (the daily spend log, ${r.dataforseo.logDays} ${r.dataforseo.logDays === 1 ? "day" : "days"} recorded)` : " (what the features account for; the daily spend log has no day recorded this month)"}${r.dataforseo.notItemised > 0 ? `, of which ${formatMoney({ USD: r.dataforseo.notItemised })} no feature accounts for` : ""}.`
            : "Counted from RankLens's own records: the daily spend log, its stores and the Link Plan."
        }
      >
        <TableBox>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>What</th><th className={th}>Vendor</th><th className={thn}>Cost</th><th className={th}>How it was worked out</th></tr></thead>
            <tbody className="divide-y">
              {r.byFeature.map((f) => (
                <tr key={`${f.feature}|${f.vendor}`}><td className={td}>{f.label}</td><td className={td}>{f.vendor}</td><td className={tdn}>{formatMoney(f.total)}</td><td className={`${td} text-xs text-muted-foreground`}>{f.how}</td></tr>
              ))}
              {!r.byFeature.length && <tr><td className={td} colSpan={4}>Nothing measured this month.</td></tr>}
            </tbody>
          </table>
        </TableBox>
        {r.daily.days > 0 && (
          <p className="text-xs text-muted-foreground">
            Daily spend log for the month: DataForSEO {formatMoney({ USD: r.daily.dataforseoUsd })} (of which AI visibility {formatMoney({ USD: r.daily.aiUsd })}), Ahrefs {r.daily.ahrefsUnits.toLocaleString("en-US")} units, Semrush {r.daily.semrushUnits.toLocaleString("en-US")} units. Units are not dollars: the Ahrefs and Semrush plans are entered on the Ledger.
          </p>
        )}
      </Section>

      <Section title="Cost per client" hint={`A client's cost is its own lines plus its share of the shared ones (${formatMoney(r.sharedTotal)} this month), split evenly across the ${r.activeClients} active ${r.activeClients === 1 ? "client" : "clients"}.`}>
        <TableBox>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Client</th><th className={thn}>Its own costs</th><th className={thn}>Share of shared</th><th className={thn}>Total</th></tr></thead>
            <tbody className="divide-y">
              {perClientRows.map((c) => (
                <tr key={c.client.id} className={c.excluded ? "text-muted-foreground" : ""}>
                  <td className={`${td} max-w-[16rem] truncate`} title={c.client.name}>{c.client.name}{c.excluded && <span className="text-xs"> (left out of shares)</span>}</td>
                  <td className={tdn}>{formatMoney(c.own)}</td>
                  <td className={tdn}>{formatMoney(c.share)}</td>
                  <td className={`${tdn} font-medium`}>{formatMoney(c.total)}</td>
                </tr>
              ))}
              {!perClientRows.length && <tr><td className={td} colSpan={4}>No active client this month.</td></tr>}
            </tbody>
          </table>
        </TableBox>
        {Object.keys(r.sharedUnsplit).length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">Shared costs of {formatMoney(r.sharedUnsplit)} are not split: there is no active client this month.</p>}
        <SharesSetting clients={clients} onChanged={onChanged} />
      </Section>

      <Section title="Money saved" hint="What the tools RankLens and CloudPush stand in for would cost this month, less what was spent on the matching features. A range, never an exact figure.">
        <div className="rounded-lg border bg-card p-3 text-sm">
          <p className="text-base font-semibold">{r.savings.text}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The other tools would cost {Object.keys(r.savings.wouldCost).length ? Object.entries(r.savings.wouldCost).map(([c, v]) => `${formatMoney({ [c]: v.low })}–${formatMoney({ [c]: v.high })}`).join(" + ") : "nothing yet"}; we spent {formatMoney(r.savings.spent)} on the matching features.
            {r.savings.oldestCheckDays != null && ` The oldest price was checked ${r.savings.oldestCheckDays} days ago.`}
          </p>
        </div>
        <TableBox>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Instead of</th><th className={th}>Priced</th><th className={thn}>Would cost</th><th className={th}>Source</th></tr></thead>
            <tbody className="divide-y">
              {r.savings.rows.map((s) => (
                <tr key={s.id}>
                  <td className={td}><div className="font-medium">{s.tool}</div><div className="text-xs text-muted-foreground">{s.replaces}</div></td>
                  <td className={`${td} whitespace-nowrap text-xs`}>{s.per === "flat" ? "flat" : `per ${s.per}`}{s.quantity != null && s.per !== "flat" ? ` × ${s.quantity}` : ""}</td>
                  <td className={tdn}>{s.wouldCost ? (s.wouldCost.low === s.wouldCost.high ? formatMoney({ [s.currency]: s.wouldCost.low }) : `${formatMoney({ [s.currency]: s.wouldCost.low })}–${formatMoney({ [s.currency]: s.wouldCost.high })}`) : <span className="text-xs text-muted-foreground">left out: {s.left}</span>}</td>
                  <td className={`${td} text-xs text-muted-foreground`}>{s.source}{s.checkedOn ? ` · checked ${s.checkedOn}` : ""}</td>
                </tr>
              ))}
              {!r.savings.rows.length && <tr><td className={td} colSpan={4}>No comparison price is set: add the tools you would otherwise buy on the Comparison tab.</td></tr>}
            </tbody>
          </table>
        </TableBox>
      </Section>

      <div className="space-y-1 text-xs text-muted-foreground">
        {r.notes.map((n) => <p key={n}>{n}</p>)}
        {problems.map((p) => <p key={p} className="text-amber-700 dark:text-amber-300">Could not count: {p}.</p>)}
        <p className="flex items-center gap-2"><SourceChip source="measured" /> counted by RankLens <SourceChip source="entered" /> typed in by hand or by Claude from a document</p>
      </div>
    </div>
  );
}

export function Loading() {
  return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;
}
