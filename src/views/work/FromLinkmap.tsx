// Work Plan → "From LinkMap": every suggestion and page change LinkMap has made for the client that is still undecided, newest
// first, each with Apply / Add to Work Plan / Dismiss (src/components/DecisionActions.tsx). Dismissed ones stay hidden and are
// remembered; added and applied ones leave the list. Hidden entirely while "Send to LinkMap" is off and nothing is waiting.
// (Not mounted today: the Work Plan's "Ready to plan" card lists the same suggestions.)

import * as React from "react";
import { Send } from "lucide-react";
import { useDecisions } from "@/lib/linkmap/decisionsApp";
import { DecisionActions } from "@/components/DecisionActions";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { fmtAgo } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export function FromLinkmap({ projectId }: { projectId: string }) {
  const { states, on, error } = useDecisions(projectId);
  const pending = states.filter((s) => s.state === "pending");
  const [open, setOpen] = React.useState(true);
  if (!pending.length && !error) return null;
  if (on === false && !pending.length) return null;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-soft" aria-label="From LinkMap">
      <div className="flex flex-wrap items-center gap-2">
        <Send className="h-5 w-5 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">From LinkMap</h3>
        <span className="text-xs text-muted-foreground">{pending.length} waiting for you</span>
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Suggestions and estimates, not facts. Nothing changes until you click.</p>
      {error && <Note tone="bad">{error}</Note>}
      {open && (
        <ul className="divide-y border-y">
          {pending.map(({ d }) => (
            <li key={d.key} className={cn("space-y-2 py-3 [overflow-wrap:anywhere]", d.stale && "opacity-80")}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Chip>{d.kind === "page-change" ? d.changeType || "page" : d.kind === "gbp" ? "profile" : "link"}</Chip>
                {d.ownerOnly && (
                  <Chip variant="warning" title="Only you decide this. RankLens never changes a Google Business Profile.">
                    Owner only
                  </Chip>
                )}
                <span className="text-sm font-medium">{d.what}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{fmtAgo(d.scoredAt)}</span>
              </div>
              {d.why && <p className="text-sm text-muted-foreground">{d.why}</p>}
              <p className="text-xs text-muted-foreground">
                {d.kind === "page-change" ? `${d.pageUrl}${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : d.kind === "gbp" ? `Business profile gap${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : "A planned link"}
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
