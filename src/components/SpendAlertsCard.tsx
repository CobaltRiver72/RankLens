// What DataForSEO charged over what RankLens expected, in Today's Focus: "DataForSEO charged $0.42 more than expected for NVS Customs in October"
// (server/spendApi.mjs, GET /api/costs/spend/alerts). Also a day with money unexplained and a client over what its switches should cost.
// Renders NOTHING when there is nothing to say, or while the server's ledger is starting.

import * as React from "react";
import { DollarSign } from "lucide-react";
import { useAppState } from "@/store/appState";
import { spendAlerts } from "@/lib/spend/client";
import { Card } from "@/components/ui/card";

type Alert = Awaited<ReturnType<typeof spendAlerts>>["alerts"][number];

export function SpendAlertsCard({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  // Tagged with the client it answers for, so switching client never paints the last one's alarms.
  const [got, setGot] = React.useState<{ projectId: string; alerts: Alert[] } | null>(null);
  React.useEffect(() => {
    let live = true;
    spendAlerts(projectId).then(
      (r) => live && setGot({ projectId, alerts: r.alerts }),
      () => live && setGot({ projectId, alerts: [] }),
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  const alerts = got?.projectId === projectId ? got.alerts : [];
  if (!alerts.length) return null;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center gap-2">
        <DollarSign className="h-4 w-4 text-rose-600" aria-hidden />
        <h3 className="text-sm font-semibold">DataForSEO spend: {alerts.length} to look at</h3>
        <button type="button" className="ml-auto text-xs underline-offset-2 hover:underline" onClick={() => setView("costs")}>
          Open Costs
        </button>
      </div>
      <ul className="space-y-2">
        {alerts.slice(0, 6).map((a, i) => (
          <li key={`${a.month}|${a.kind}|${a.client ?? ""}|${i}`} className="flex items-start gap-2 text-sm">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-600" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{a.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
