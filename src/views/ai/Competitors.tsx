// AI Visibility → Competitors: who the AIs recommend instead of the client. Each tracked competitor's visibility per platform in the newest
// cycle ("named in 4 of 9 runs"), the prompts where they are named and the client isn't, and the names the answers used that nobody tracks.

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiCompetitors, type AiCompetitors } from "@/lib/ai/client";
import { rateText, share } from "@/lib/ai/metrics";
import { platformOf } from "@/lib/ai/platforms";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export function Competitors({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiCompetitors | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { map } = useCompetitorMap(project.id);
  React.useEffect(() => {
    let live = true;
    setData(null);
    aiCompetitors(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id]);
  if (error) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  const text = (id: string) => data.prompts.find((p) => p.id === id)?.text ?? id;
  if (!data.runs)
    return (
      <p className="text-sm text-muted-foreground">
        No answers yet. Competitors appear after the first cycle runs. <button type="button" className="underline" onClick={goSettings}>Settings</button> has the switch and the cost.
      </p>
    );
  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      <p className="text-xs text-muted-foreground">From the newest cycle ({data.runs} answers). A competitor is a business you track on SERP Tracker or Competitors; the answers are matched to it by name and web address (aliases are in Settings).</p>
      {data.competitors.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tracked competitor was named in the newest answers.</p>
      ) : (
        <ul className="space-y-3">
          {data.competitors.map((c) => (
            <li key={c.key} className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{c.name}</h3>
                <span className="text-xs text-muted-foreground">
                  named {c.mentions} times · {pct(c.share)} of all tracked mentions
                </span>
              </div>
              <CompetitorChips tags={footprintFor(map, { domain: c.key, name: c.name })?.tags} max={6} />
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {Object.entries(c.byPlatform).map(([id, r]) => (
                  <li key={id} className="rounded-full bg-muted px-2 py-0.5">
                    {platformOf(id)?.label ?? id}: {rateText(r!)}
                    {share(r!) != null ? ` (${pct(share(r!))})` : ""}
                  </li>
                ))}
              </ul>
              {c.ahead.length > 0 ? (
                <div className="text-xs">
                  <p className="font-medium">Named where you are not ({c.ahead.length})</p>
                  <ul className="mt-1 space-y-1">
                    {c.ahead.slice(0, 12).map((a) => (
                      <li key={`${a.promptId}|${a.platform}`} className="rounded-md border bg-muted/30 p-2 [overflow-wrap:anywhere]">
                        {text(a.promptId)}
                        <span className="block text-muted-foreground">
                          {platformOf(a.platform)?.label}: them {rateText(a.theirs)}, you {rateText(a.ours)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {c.ahead.length > 12 && <p className="mt-1 text-muted-foreground">and {c.ahead.length - 12} more.</p>}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No prompt where they are named and you are not.</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.alsoNamed.length > 0 && (
        <section className="space-y-1.5 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Also named, but not tracked</h3>
          <p className="text-xs text-muted-foreground">Businesses the answers named that are neither you nor a competitor you track. If one matters, track it as a competitor and it gets its own card here.</p>
          <ul className="flex flex-wrap gap-1.5 text-xs">
            {data.alsoNamed.map((n) => (
              <li key={n.name} className="rounded-full bg-muted px-2 py-0.5 [overflow-wrap:anywhere]">
                {n.name} · {n.count}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
