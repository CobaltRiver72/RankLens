// Today's Focus, the Analytics part (docs/GA4-PLAN.md F5, F8, F12): the alerts ("the tracking stopped"), "Leads from Google" this period against the
// one before with the pages that bring them, and "Clicks but no leads" with a button that adds those pages to Issues. Each renders nothing for a
// client without Analytics, so its Today's Focus reads exactly as before.

import * as React from "react";
import { BarChart3, MousePointerClick, PhoneCall } from "lucide-react";
import { ga4, type Ga4Alert } from "@/lib/ga4/client";
import { useAppState } from "@/store/appState";
import { KpiCard } from "@/components/KpiCard";
import { StatGrid } from "@/components/ui/stat-card";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { ICON } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";
import { addNoLeadsIssues } from "@/lib/issues/store";
import { ga4Screens } from "./api";
import { Ga4Fine, GA4_WORDS, approxTip, fmtCount, fmtRate } from "./bits";
import { connectedOnly, useGa4Read } from "./useGa4Read";
import { useGa4Period } from "./usePeriod";

const pathOf = (key: string) => (key.includes("/") ? key.slice(key.indexOf("/")) : "/");

/** The Analytics alerts for this client, worst first, in the same card style as the other alerts. Nothing when there are none. */
export function Ga4AlertsCard({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  const r = useGa4Read(projectId, "alerts", () => ga4.alerts(projectId));
  const list: Ga4Alert[] = React.useMemo(() => [...(r.data?.alerts ?? [])].filter((a) => a.client === projectId).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "high" ? -1 : 1)), [r.data, projectId]);
  if (!list.length) return null;
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <BarChart3 className={`${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <h3 className="min-w-0 text-sm font-semibold">Google Analytics{list.length > 1 ? `: ${list.length} things to check` : ""}</h3>
        <Button type="button" variant="link" size="sm" className="-mr-3 ml-auto" onClick={() => setView("imports")}>
          Open Imports
        </Button>
      </div>
      <ul className="space-y-2">
        {list.slice(0, 5).map((a, i) => (
          <li key={`${a.kind}|${i}`} className="flex items-start gap-2 text-sm">
            <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.severity === "high" ? "bg-bad" : "bg-warning")} aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium">{a.title}</span> <span className="text-muted-foreground">{a.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** "Leads from Google": the four numbers against the period before, the pages that bring leads, and the pages with visits and no leads. */
export function Ga4Focus({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  const period = useGa4Period();
  const r = useGa4Read(projectId, period ? `focus|${period.start}|${period.end}` : null, () => ga4Screens.focus({ client: projectId, start: period!.start, end: period!.end }), !!period);
  const [added, setAdded] = React.useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const a = connectedOnly(r.data);
  if (!a || !period) return null;
  const t = a.totals;
  const p = a.previous;
  // The period before is only a fair comparison when Analytics already existed for all of it.
  const prevOk = !p.startsLater;
  const prev = (n: number | undefined) => (prevOk ? n : undefined);
  const hasNone = t.sessions === 0 && !a.noLeads.rows.length;
  const nl = a.noLeads;
  const addKey = `${projectId}|${period.start}|${period.end}`;
  async function addIssues() {
    setBusy(true);
    try {
      const res = await addNoLeadsIssues(projectId, nl.rows.map((x) => ({ page: x.page, visits: x.sessions })), { period: period!, leadEvents: a!.leadEvents });
      setAdded({ key: addKey, text: res.added ? `Added ${res.added} to Issues${res.already ? ` (${res.already} already there)` : ""}.` : "Those pages are already in Issues." });
    } catch {
      setAdded({ key: addKey, text: "Could not add them to Issues. Try again." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <StatGrid cols={4}>
        <KpiCard label={`${GA4_WORDS.leads.label} from Google`} value={t.leads} prev={prev(p.totals.leads)} format={fmtCount} />
        <KpiCard label="Visits from Google" value={t.sessions} prev={prev(p.totals.sessions)} format={fmtCount} />
        <KpiCard label="Lead rate" value={t.leadRate} prev={prev(p.totals.leadRate)} format={fmtRate} />
        <KpiCard label="Stayed" value={t.stayed} prev={prev(p.totals.stayed)} format={fmtRate} />
      </StatGrid>
      {a.approx.length > 0 && (
        <p className="text-xs text-muted-foreground" title={approxTip(a.approx)}>
          Visits and leads are approx.: some days are flagged by Google.
        </p>
      )}
      <Ga4Fine range={{ ...a.range, startsLater: a.range.startsLater }} />
      {!hasNone && (
        <div className="grid items-stretch gap-3 lg:grid-cols-2">
          <Card className="flex flex-col p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-good">
                <PhoneCall className="h-5 w-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold leading-tight">Pages that bring leads</h3>
                <p className="text-xs text-muted-foreground">Calls, forms and bookings from Google visits</p>
              </div>
            </div>
            <div className="mt-4 flex-1 space-y-1">
              {a.topPages.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{a.leadEvents.length ? "No leads from Google in this period." : "No lead events are chosen yet: pick them in Imports."}</p>
              ) : (
                a.topPages.map((x) => (
                  <button key={x.page} type="button" onClick={() => setView("pages", { search: pathOf(x.page) })} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent">
                    <span className="min-w-0 flex-1 truncate" title={x.page}>
                      {pathOf(x.page)}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{fmtInt(x.sessions)} visits</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-good">{fmtInt(x.leads)}</span>
                  </button>
                ))
              )}
            </div>
          </Card>
          {nl.leadsTracked && (
            <Card className="flex flex-col p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-warning">
                  <MousePointerClick className="h-5 w-5" aria-hidden />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold leading-tight">Clicks but no leads</h3>
                  <p className="text-xs text-muted-foreground">Visits from Google, and nobody got in touch</p>
                </div>
                <span className="ml-auto rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold tabular-nums">{nl.total}</span>
              </div>
              <div className="mt-4 flex-1 space-y-1">
                {nl.rows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Every page with {fmtInt(nl.min)}+ visits from Google brought a lead.</p>
                ) : (
                  nl.rows.slice(0, 5).map((x) => (
                    <button key={x.page} type="button" onClick={() => setView("pages", { search: pathOf(x.page) })} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent">
                      <span className="min-w-0 flex-1 truncate" title={x.page}>
                        {pathOf(x.page)}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{fmtInt(x.sessions)} visits</span>
                      <span className="shrink-0 text-sm tabular-nums text-warning">0</span>
                    </button>
                  ))
                )}
              </div>
              {nl.rows.length > 0 && (
                <div className="mt-3 space-y-2">
                  <Button type="button" variant="outline" size="sm" className="w-full" disabled={busy} onClick={() => void addIssues()}>
                    Add {nl.rows.length === 1 ? "this page" : `these ${nl.rows.length} pages`} to Issues
                  </Button>
                  {added?.key === addKey && <Note tone="info">{added.text}</Note>}
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
