// "Did it bring customers?" for one change (docs/GA4-PLAN.md F11): visits from Google and leads on the changed page (or the whole site) in the
// 28, 56 and 90 days before the change against the same number of days after it, beside the rankings and clicks the screen already shows.
// A window not over yet is compared per day and says "so far"; a window that starts before Analytics does says "Analytics from <date>", never
// a fake zero. One request, when this block is mounted (the screens mount it only once a result is opened). Absent for a client without Analytics.

import { Loader2 } from "lucide-react";
import { useGa4 } from "@/lib/ga4/client";
import { changeRatio, ratio } from "@/lib/ga4/numbers";
import { pageJoinKey } from "@/lib/ga4/pageKey";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { ga4Screens, type ChangeWindow } from "./api";
import { GA4_WORDS, fmtCount } from "./bits";
import { connectedOnly, useGa4Read } from "./useGa4Read";

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const pct = (r: number | null) => (r === null ? "" : `${r > 0 ? "+" : ""}${Math.round(r * 100)}%`);
const per = (n: number) => (n >= 10 ? Math.round(n).toLocaleString("en-US") : (Math.round(n * 10) / 10).toString());

/** How one window reads: the numbers on each side, whether to compare per day, and the words. Pure. */
export function readWindow(w: ChangeWindow) {
  const late = w.before.startsLater;
  // Days of the "before" window Analytics actually covers (it may start inside it, or after it).
  const beforeDays = late && late > w.before.start ? Math.max(0, late > w.before.end ? 0 : dayDiff(late, w.before.end)) : w.days;
  const partialBefore = beforeDays < w.days;
  const afterDays = w.afterDays;
  const noBefore = beforeDays === 0;
  const noAfter = !w.after;
  const perDay = (partialBefore || !w.complete) && !noBefore && !noAfter;
  const vBefore = perDay ? ratio(w.before.sessions, beforeDays) : w.before.sessions;
  const vAfter = w.after ? (perDay ? ratio(w.after.sessions, afterDays) : w.after.sessions) : 0;
  const lBefore = perDay ? ratio(w.before.leads, beforeDays) : w.before.leads;
  const lAfter = w.after ? (perDay ? ratio(w.after.leads, afterDays) : w.after.leads) : 0;
  return { perDay, noBefore, noAfter, partialBefore, beforeDays, vBefore, vAfter, lBefore, lAfter, visitsChange: noBefore || noAfter ? null : changeRatio(vBefore, vAfter), leadsChange: noBefore || noAfter ? null : changeRatio(lBefore, lAfter), late };
}

function cellText(n: number, perDay: boolean): string {
  return perDay ? `${per(n)} a day` : fmtCount(n);
}

export function ChangeLeads({ projectId, day, pageUrl, className }: { projectId: string | null; day: string | null | undefined; pageUrl?: string | null; className?: string }) {
  const ga = useGa4(projectId);
  const key = pageUrl ? pageJoinKey(pageUrl) : "";
  const r = useGa4Read(projectId, day ? `change|${day}|${key}` : null, () => ga4Screens.changeLeads({ client: projectId as string, day: day as string, page: key || undefined }), !!projectId && !!day);
  if (!ga.connected) return null;
  const a = connectedOnly(r.data);
  if (!a) {
    if (r.error) return <p className={cn("text-xs text-muted-foreground", className)}>Visits and leads could not be read: {r.error}</p>;
    return (
      <div className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)} role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Reading visits and leads…
      </div>
    );
  }
  const rows = a.windows.map((w) => ({ w, x: readWindow(w) }));
  const late = rows.find((r2) => r2.x.late)?.x.late ?? null;
  return (
    <section className={cn("space-y-1.5", className)} aria-label="Visits and leads from Google, before and after">
      <h3 className="text-sm font-semibold">Visits and leads from Google{a.page ? "" : ", the whole site"}</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[20rem] text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted-foreground">
              <th className="py-1 pr-2 font-medium">Window</th>
              <th className="px-2 py-1 font-medium" title={GA4_WORDS.visits.tip}>Visits</th>
              <th className="px-2 py-1 font-medium" title={GA4_WORDS.leads.tip}>Leads</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ w, x }) => (
              <tr key={w.days} className="border-t align-top">
                <td className="py-1.5 pr-2">
                  <div className="font-medium">{w.days} days</div>
                  <div className="text-[11px] text-muted-foreground">{x.noAfter ? "not started" : w.complete ? "complete" : `so far, ${w.afterDays} of ${w.days} days`}</div>
                </td>
                {([["vBefore", "vAfter", "visitsChange"], ["lBefore", "lAfter", "leadsChange"]] as const).map(([b, af, ch]) => (
                  <td key={ch} className="px-2 py-1.5 tabular-nums">
                    {x.noBefore ? (
                      <span className="text-muted-foreground" title="Analytics starts after this window began">no Analytics before</span>
                    ) : x.noAfter ? (
                      <span className="text-muted-foreground">{cellText(x[b], false)} → nothing yet</span>
                    ) : (
                      <>
                        {cellText(x[b], x.perDay)} → {cellText(x[af], x.perDay)}
                        {x[ch] !== null && <span className="ml-1 text-xs text-muted-foreground">{pct(x[ch])}</span>}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        The days before the change against the same number after it, visits from Google search. A window not over yet is compared per day. {late ? `Analytics from ${fmtDate(late)}: nothing earlier is counted as zero. ` : ""}Beside it, not proof: other changes and the season move visits and leads too.
        {a.leadEvents.length === 0 ? " No lead events are set for this client, so leads read 0." : ""}
      </p>
    </section>
  );
}
