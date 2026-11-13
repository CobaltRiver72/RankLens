// ---------------------------------------------------------------------------
// Costs (docs/COSTS-PLAN.md §5): what SEO management costs each month, on what, per client, and what RankLens and CloudPush save against buying the same tools.
// Internal: it names vendors and it is never part of a client's report. Every figure says whether RankLens measured it or it was entered.
// ---------------------------------------------------------------------------

import * as React from "react";
import { monthsEndingAt } from "@/lib/costs/model";
import { costReport, type CostClient } from "@/lib/costs/client";
import type { CostReport } from "@/lib/costs/report";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Note } from "@/components/ui/note";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { useScreenTab } from "@/store/appState";
import { Overview } from "@/views/costs/Overview";
import { Ledger } from "@/views/costs/Ledger";
import { Comparison } from "@/views/costs/Comparison";
import { Platforms } from "@/views/costs/Platforms";
import { Spend } from "@/views/costs/Spend";
import { ApiUse } from "@/views/costs/ApiUse";
import { AiCosts } from "@/views/costs/AiCosts";
import { Loading } from "@/views/costs/ui";

type Tab = "overview" | "spend" | "usage" | "ai" | "ledger" | "platforms" | "comparison";
const TABS: TabItem<Tab>[] = [
  { id: "overview", label: "Overview" },
  { id: "spend", label: "DataForSEO spend" },
  { id: "usage", label: "API usage" },
  { id: "ai", label: "AI costs" },
  { id: "ledger", label: "Ledger" },
  { id: "platforms", label: "Platforms" },
  { id: "comparison", label: "Comparison" },
];

export function Costs() {
  const [tab, setTab] = useScreenTab<Tab>("overview", TABS.map((t) => t.id));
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

  return (
    <ScrollView>
      <PageHeader title="Costs" subtitle="What SEO costs each month, per client, and what RankLens saves. Internal: it never goes in a client report." />
      <Tabs label="Costs" tabs={TABS} value={tab} onChange={setTab} />
      {error && <Note tone="bad">Couldn't read the costs: {error}. Reload to try again.</Note>}
      {tab === "overview" &&
        (data ? (
          <Overview report={data.report} problems={data.problems} clients={data.clients} onChanged={refresh} month={month} months={months} thisMonth={thisMonth} onMonth={setMonth} />
        ) : error ? null : (
          <Loading />
        ))}
      {tab === "spend" && <Spend clients={data?.clients ?? []} refreshKey={key} />}
      {tab === "usage" && <ApiUse refreshKey={key} month={month} months={months} thisMonth={thisMonth} onMonth={setMonth} />}
      {tab === "ai" && <AiCosts refreshKey={key} report={data?.report.month === month ? data.report : null} onRefresh={refresh} month={month} months={months} thisMonth={thisMonth} onMonth={setMonth} />}
      {tab === "ledger" && <Ledger clients={data?.clients ?? []} refreshKey={key} onChanged={refresh} />}
      {tab === "platforms" && <Platforms refreshKey={key} onChanged={refresh} />}
      {tab === "comparison" && <Comparison refreshKey={key} onChanged={refresh} />}
    </ScrollView>
  );
}
