// AI Visibility → Sources → "Already in the AI databases": the monthly LLM Mentions pull. Which answers in DataForSEO's database of Google
// AI Overview and ChatGPT answers (all of them, US / English, not only the prompts tracked here) already name or cite the client's web
// address, and which sites the AIs cite most for its topics. Off until switched on in Settings; "Run it now" shows the most it can cost first.

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiMentions, aiMentionsPreview, aiMentionsRun, type AiMentions, type AiMentionsPreview } from "@/lib/ai/client";
import { Button } from "@/components/ui/button";

const PLATFORM = { google: "Google AI Overviews", chatgpt: "ChatGPT" } as Record<string, string>;
const money = (n: number) => `$${n.toFixed(2)}`;

export function Discovery({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiMentions | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [plan, setPlan] = React.useState<AiMentionsPreview | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const load = React.useCallback(() => aiMentions(project.id).then(setData, (e) => setError(e instanceof Error ? e.message : String(e))), [project.id]);
  React.useEffect(() => {
    setData(null);
    void load();
  }, [load, project.aiTracking?.mentions]);
  if (error) return <p className="text-xs text-rose-600">{error}</p>;
  if (!data) return null;
  async function look() {
    setBusy(true);
    setError(null);
    try {
      setPlan(await aiMentionsPreview(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = await aiMentionsRun(project.id);
      setPlan(null);
      setNote(r.run?.stopped ? `Stopped: ${r.run.stopped}` : r.run?.skipped ? `Skipped: ${r.run.skipped}` : `Pulled ${r.run?.pulled ?? 0} lookups (${money(r.run?.costUsd ?? 0)}).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">Already in the AI databases</h3>
      {!data.on ? (
        <p className="text-xs text-muted-foreground">
          Monthly discovery is off. Switched on, it asks DataForSEO's database of Google AI Overview and ChatGPT answers (every question, not only your prompts) which already name or cite this client. It costs about {money(data.cost)} a month.{" "}
          <button type="button" className="underline" onClick={goSettings}>
            Settings
          </button>{" "}
          has the switch.
        </p>
      ) : (
        <>
          {data.pulledAt ? (
            <>
              <p className="text-xs text-muted-foreground">Pulled {new Date(data.pulledAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}. US / English only; these are counts of answers in the database, not rankings.</p>
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {Object.entries(data.domain ?? {}).map(([id, d]) => (
                  <li key={id} className="rounded-full bg-muted px-2 py-0.5">
                    {PLATFORM[id] ?? id}: {d.total} answer{d.total === 1 ? "" : "s"} name or cite the site
                  </li>
                ))}
              </ul>
              {(data.questions ?? []).length > 0 && (
                <div className="text-xs">
                  <p className="font-medium">Questions whose answers name or cite the client</p>
                  <ul className="mt-1 space-y-1">
                    {data.questions!.slice(0, 12).map((q, i) => (
                      <li key={i} className="rounded-md border bg-muted/30 p-2 [overflow-wrap:anywhere]">
                        {q.question}
                        <span className="block text-muted-foreground">
                          {PLATFORM[q.platform] ?? q.platform}
                          {q.cited ? " · site cited" : " · named"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(data.topSources ?? []).length > 0 && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Sites the AIs cite for this client's topics:</span> {data.topSources!.slice(0, 12).map((s) => `${s.domain} (${s.mentions})`).join(" · ")}
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Nothing pulled yet. The first pull runs by itself, or run it now.</p>
          )}
          {!plan ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void look()}>
              Run it now…
            </Button>
          ) : !plan.domain ? (
            <p className="text-xs text-amber-700">This client has no web address to look up.</p>
          ) : (
            <div className="space-y-1 rounded-md border bg-background p-2 text-xs">
              <p className="font-medium">
                This asks DataForSEO {plan.requests} times (the site on Google and ChatGPT, then the sites cited for {plan.topics.length} topic{plan.topics.length === 1 ? "" : "s"}): at most {money(plan.maxUsd)}.
              </p>
              <div className="flex gap-1.5">
                <Button size="sm" disabled={busy} onClick={() => void go()}>
                  {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, pull it
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPlan(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {note && <p className="text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
        </>
      )}
    </section>
  );
}
