// AI Visibility → Sources: the websites the AIs cite most for the client's topics (Yelp, Reddit, a dealer locator…), each marked "you're
// listed" or "not listed". A source the client isn't on is a citation or link target: "Add to Link Plan" plans one (after a click that
// shows what it adds). Also the client's own pages the AIs cited, and the searches the AIs ran (their fan-out), which are content ideas.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiSources, type AiSources } from "@/lib/ai/client";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { monthKey } from "@/lib/work/store";
import { useDomainEntities } from "@/lib/useBacklinks";
import { safeHref } from "@/lib/safeHref";
import { Button } from "@/components/ui/button";
import { FanOutIdeas } from "@/views/ai/FanOutIdeas";
import { Discovery } from "@/views/ai/Discovery";
import { cn } from "@/lib/utils";

const bare = (d: string) => d.trim().toLowerCase().replace(/^www\./, "");
const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);

export function Sources({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiSources | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [ask, setAsk] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<Set<string>>(new Set());
  const entities = useDomainEntities(project.id);
  const plan = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(project.id).toArray(), [project.id]) ?? [];
  React.useEffect(() => {
    let live = true;
    setData(null);
    aiSources(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id]);

  // Where the client already is: a site that links to it, or one it has a planned or live link on.
  const listedOn = React.useMemo(() => {
    const out = new Set<string>();
    for (const e of entities) out.add(bare(e.displayHost || e.domainKey));
    for (const i of plan) {
      if (i.status !== "live" && i.status !== "verified") continue; // a planned or ordered link is "planned", not "listed"
      if (i.vendorDomain) out.add(bare(i.vendorDomain));
      if (i.liveUrl) {
        try {
          out.add(bare(new URL(i.liveUrl).hostname));
        } catch {
          /* not an address */
        }
      }
    }
    return out;
  }, [entities, plan]);
  const planned = (domain: string) => plan.some((i) => i.status !== "cancelled" && i.status !== "live" && i.status !== "verified" && i.vendorDomain && bare(i.vendorDomain) === bare(domain));

  async function add(domain: string, citations: number) {
    if (!data?.clientDomain) return;
    setBusy(true);
    try {
      await addLinkPlanItem({
        projectId: project.id,
        month: monthKey(new Date()),
        targetPage: `https://${data.clientDomain}/`,
        anchorType: "branded",
        vendorDomain: domain,
        status: "planned",
        notes: `The AIs cite ${domain} ${citations} time${citations === 1 ? "" : "s"} for this client's topics and the client is not listed there. From AI Visibility → Sources.`,
        dedupeKey: `ai-source:${bare(domain)}`,
      });
      setDone((d) => new Set(d).add(domain));
      setAsk(null);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  if (!data.runs)
    return (
      <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
        <p className="text-sm text-muted-foreground">
          No answers yet. Sources appear after the first cycle runs. <button type="button" className="underline" onClick={goSettings}>Settings</button> has the switch and the cost.
        </p>
        <Discovery project={project} goSettings={goSettings} />
      </div>
    );
  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Sites the AIs cite</h3>
        <p className="text-xs text-muted-foreground">From {data.runs} answers in the last four months. "Listed" means the client's site is among the cited pages there, a site links to the client, or a link there is live. "Link planned" means one is in the Link Plan but not live yet.</p>
        <ul className="space-y-1.5">
          {data.leaderboard.slice(0, 30).map((s) => {
            const listed = s.clientCited || [...listedOn].some((h) => onDomain(h, bare(s.domain)));
            const isPlanned = !listed && planned(s.domain);
            const isOwn = !!data.clientDomain && onDomain(bare(s.domain), bare(data.clientDomain));
            return (
              <li key={s.domain} className="rounded-md border bg-muted/30 p-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{s.domain}</span>
                  <span className="text-muted-foreground">
                    cited {s.citations} time{s.citations === 1 ? "" : "s"} · {s.promptsCiting} prompt{s.promptsCiting === 1 ? "" : "s"}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", isOwn || listed ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100" : isPlanned ? "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100")}>
                    {isOwn ? "your site" : listed ? "you're listed" : isPlanned ? "link planned" : "not listed"}
                  </span>
                  {s.example && safeHref(s.example) && (
                    <a href={safeHref(s.example)!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-muted-foreground underline-offset-2 hover:underline">
                      example <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  )}
                  {!isOwn && !listed && !isPlanned && (
                    <span className="ml-auto">
                      {done.has(s.domain) ? (
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Added to the Link Plan.</span>
                      ) : (
                        <Button size="sm" variant="outline" disabled={busy || !data.clientDomain} onClick={() => setAsk(ask === s.domain ? null : s.domain)}>
                          Add to Link Plan
                        </Button>
                      )}
                    </span>
                  )}
                </div>
                {ask === s.domain && (
                  <div className="mt-2 space-y-1 rounded-md border bg-background p-2">
                    <p className="font-medium">This plans one link for this month:</p>
                    <p className="[overflow-wrap:anywhere]">
                      On {s.domain}, to {data.clientDomain} (the home page), branded anchor, status planned, with a note on why. Nothing is bought or sent.
                    </p>
                    <div className="flex gap-1.5">
                      <Button size="sm" disabled={busy} onClick={() => void add(s.domain, s.citations)}>
                        {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, plan it
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Your pages the AIs cited</h3>
        {data.citedPages.length === 0 ? (
          <p className="text-xs text-muted-foreground">No answer cited a page of the client's site yet.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {data.citedPages.map((p) => (
              <li key={p.url} className="flex flex-wrap gap-x-3 [overflow-wrap:anywhere]">
                <span className="min-w-0 font-medium">{p.url}</span>
                <span className="text-muted-foreground">
                  cited {p.citations} time{p.citations === 1 ? "" : "s"} · {p.prompts} prompt{p.prompts === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FanOutIdeas project={project} fanOut={data.fanOut} clientDomain={data.clientDomain} />

      <Discovery project={project} goSettings={goSettings} />
    </div>
  );
}
