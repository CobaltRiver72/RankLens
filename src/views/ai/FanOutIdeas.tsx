// The searches the AIs ran while answering the client's prompts (their "fan-out"): content ideas. "Add to Work Plan" shows what it adds
// and asks for a click; nothing is added by itself, and adding twice adds nothing.

import * as React from "react";
import { Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { ideaItemId, ideaWorkInput, type FanOut } from "@/lib/ai/ideas";
import { buildWorkItem } from "@/lib/work/model";
import { monthKey, todayIso } from "@/lib/work/store";
import { Button } from "@/components/ui/button";

export function FanOutIdeas({ project, fanOut, clientDomain }: { project: Project; fanOut: FanOut[]; clientDomain: string | null }) {
  const [ask, setAsk] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [added, setAdded] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  if (!fanOut.length)
    return (
      <section className="space-y-1 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Searches the AIs ran</h3>
        <p className="text-xs text-muted-foreground">None yet. ChatGPT reports the searches it ran to build an answer; they appear here once it has.</p>
      </section>
    );
  async function add(f: FanOut) {
    setBusy(true);
    setError(null);
    try {
      const input = ideaWorkInput(f, clientDomain);
      const have = (await db.workItem.where("projectId").equals(project.id).toArray()).find((w) => w.dedupeKey === input.dedupeKey);
      if (!have) await db.workItem.put(buildWorkItem({ ...input, projectId: project.id }, ideaItemId(project.id, f.query), { now: Date.now(), today: todayIso(), month: monthKey(new Date()) }));
      setAdded((a) => new Set(a).add(f.query));
      setAsk(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">Searches the AIs ran</h3>
      <p className="text-xs text-muted-foreground">While answering your prompts, the AI searches the web for these. Each is a question the topic breaks down into: a content idea if the client has no page that answers it.</p>
      <ul className="space-y-1.5">
        {fanOut.slice(0, 20).map((f) => (
          <li key={f.query} className="rounded-md border bg-muted/30 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{f.query}</span>
              <span className="text-muted-foreground">
                ran {f.count} time{f.count === 1 ? "" : "s"} · {f.prompts} prompt{f.prompts === 1 ? "" : "s"}
              </span>
              <span className="ml-auto">
                {added.has(f.query) ? (
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">In the Work Plan.</span>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsk(ask === f.query ? null : f.query)}>
                    Add to Work Plan
                  </Button>
                )}
              </span>
            </div>
            {ask === f.query && (
              <div className="mt-2 space-y-1 rounded-md border bg-background p-2">
                <p className="font-medium">This adds one item to the Work Plan (this month, planned):</p>
                <p className="[overflow-wrap:anywhere]">{ideaWorkInput(f, clientDomain).title}</p>
                <div className="flex gap-1.5">
                  <Button size="sm" disabled={busy} onClick={() => void add(f)}>
                    {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, add it
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </section>
  );
}
