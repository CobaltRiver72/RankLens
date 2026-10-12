// Work Plan → "From LinkMap": every suggestion and page change LinkMap has made for the client that is still undecided, newest
// first, each with Apply / Add to Work Plan / Dismiss (src/components/DecisionActions.tsx). Dismissed ones stay hidden and are
// remembered; added and applied ones leave the list. Hidden entirely while "Send to LinkMap" is off and nothing is waiting.

import * as React from "react";
import { Send } from "lucide-react";
import { useDecisions } from "@/lib/linkmap/decisionsApp";
import { DecisionActions } from "@/components/DecisionActions";
import { cn } from "@/lib/utils";

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export function FromLinkmap({ projectId }: { projectId: string }) {
  const { states, on, error } = useDecisions(projectId);
  const pending = states.filter((s) => s.state === "pending");
  const [open, setOpen] = React.useState(true);
  if (!pending.length && !error) return null;
  if (on === false && !pending.length) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft" aria-label="From LinkMap">
      <div className="flex flex-wrap items-center gap-2">
        <Send className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">From LinkMap</h3>
        <span className="text-xs text-muted-foreground">{pending.length} waiting for you</span>
        <button type="button" className="ml-auto text-xs underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">Suggestions and estimates, not facts. Nothing changes until you click.</p>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {open && (
        <ul className="space-y-1.5">
          {pending.map(({ d }) => (
            <li key={d.key} className={cn("rounded-md border bg-muted/30 p-2 text-xs [overflow-wrap:anywhere]", d.stale && "opacity-80")}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="rounded bg-background px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">{d.kind === "page-change" ? d.changeType || "page" : d.kind === "gbp" ? "profile" : "link"}</span>
                {d.ownerOnly && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" title="Only you decide this. RankLens never changes a Google Business Profile.">Owner only</span>}
                <span className="font-medium">{d.what}</span>
                <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{ago(d.scoredAt)}</span>
              </div>
              {d.why && <p className="mt-0.5 text-muted-foreground">{d.why}</p>}
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {d.kind === "page-change" ? `${d.pageUrl}${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : d.kind === "gbp" ? `Business profile gap${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : `Planned link ${d.itemId}`}
                {d.evidence.length ? ` · ${d.kind === "gbp" ? "given" : "seen on"} ${d.evidence.slice(0, 2).join(d.kind === "gbp" ? " · " : ", ")}` : ""}
              </p>
              <DecisionActions d={d} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
