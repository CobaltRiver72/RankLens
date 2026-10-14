// ---------------------------------------------------------------------------
// Costs (docs/COSTS-PLAN.md §5): what SEO management costs each month, on what, per client, and what RankLens and CloudPush save against buying the same tools.
// Internal: it names vendors and it is never part of a client's report. Every figure says whether RankLens measured it or it was entered.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { monthsEndingAt } from "@/lib/costs/model";
import { costReport, type CostClient } from "@/lib/costs/client";
import type { CostReport } from "@/lib/costs/report";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { useScreenTab } from "@/store/appState";
import { Overview } from "@/views/costs/Overview";
import { Ledger } from "@/views/costs/Ledger";
import { Comparison } from "@/views/costs/Comparison";
import { Platforms } from "@/views/costs/Platforms";
import { Spend } from "@/views/costs/Spend";
import { monthLong, selectClass } from "@/views/costs/ui";

type Tab = "overview" | "spend" | "ledger" | "platforms" | "comparison";
const TABS: { v: Tab; label: string }[] = [
  { v: "overview", label: "Overview" },
  { v: "spend", label: "DataForSEO spend" },
  { v: "ledger", label: "Ledger" },
  { v: "platforms", label: "Platforms" },
  { v: "comparison", label: "Comparison" },
];

export function Costs() {
  const [tab, setTab] = useScreenTab<Tab>("overview", TABS.map((t) => t.v));
  const thisMonth = React.useMemo(() => new Date().toISOString().slice(0, 7), []);
  const months = React.useMemo(() => monthsEndingAt(thisMonth, 24).reverse(), [thisMonth]);
  const [month, setMonth] = React.useState(thisMonth);
  const [data, setData] = React.useState<{ report: CostReport; problems: string[]; clients: CostClient[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [key, setKey] = React.useState(0);
  const refresh = React.useCallback(() => setKey((k) => k + 1), []);

  // The report is needed on every tab (the Add cost form lists the clients), and again after any change.
  React.useEffect(() => {
    let live = true;
    costReport(month)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [month, key]);

  const tabs = (
    <div className={tabsListClass} role="tablist" aria-label="Costs">
      {TABS.map((t) => (
        <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} data-state={tab === t.v ? "active" : "inactive"} onClick={() => setTab(t.v)} className={tabsTriggerClass}>
          {t.label}
        </button>
      ))}
    </div>
  );

  return (
    <FillView>
      <PageHeader
        title="Costs"
        subtitle="What SEO management costs each month, on what, per client, and what RankLens and CloudPush save against buying the same tools. Internal: it never goes in a client's report."
        actions={
          tab === "overview" ? (
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Month
              <select className={selectClass} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLong(m)}
                    {m === thisMonth ? " (so far)" : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : undefined
        }
      />
      {tabs}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {tab === "overview" &&
        (data ? <Overview report={data.report} problems={data.problems} clients={data.clients} onChanged={refresh} /> : error ? null : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />)}
      {tab === "spend" && <Spend clients={data?.clients ?? []} refreshKey={key} />}
      {tab === "ledger" && <Ledger clients={data?.clients ?? []} refreshKey={key} onChanged={refresh} />}
      {tab === "platforms" && <Platforms refreshKey={key} onChanged={refresh} />}
      {tab === "comparison" && <Comparison refreshKey={key} onChanged={refresh} />}
    </FillView>
  );
}
