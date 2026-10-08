// AI Visibility → Prompts: prompts down, platforms across. Each cell: "named in 2 of 3", the position, whether the site is cited,
// coloured by how visible the client is there. A click opens the answer drawer. Star a prompt to run it daily (up to 5).

import * as React from "react";
import { Link2, Loader2, Star } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiMatrix, type AiMatrix } from "@/lib/ai/client";
import { share } from "@/lib/ai/metrics";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { MAX_STARRED, PROMPT_KIND_LABEL, type PromptKind } from "@/lib/ai/types";
import { Button } from "@/components/ui/button";
import { AnswerDrawer } from "@/views/ai/AnswerDrawer";
import { cn } from "@/lib/utils";

const TONE = (s: number | null) =>
  s == null ? "bg-muted/40 text-muted-foreground" : s >= 0.67 ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100" : s > 0 ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" : "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100";

export function Prompts({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiMatrix | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [kind, setKind] = React.useState<PromptKind | "all">("all");
  const [open, setOpen] = React.useState<{ promptId: string; platform: PlatformId } | null>(null);
  const [mobilePlatform, setMobilePlatform] = React.useState<PlatformId | null>(null);
  React.useEffect(() => {
    let live = true;
    aiMatrix(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.aiTracking?.on, project.aiPrompts?.length]);

  const prompts = project.aiPrompts ?? [];
  const starred = prompts.filter((p) => p.starred).length;
  async function toggleStar(id: string) {
    const next = prompts.map((p) => (p.id === id ? { ...p, starred: !p.starred } : p));
    if (next.filter((p) => p.starred).length > MAX_STARRED) return setError(`At most ${MAX_STARRED} starred prompts run daily.`);
    setError(null);
    await db.project.update(project.id, { aiPrompts: next, updatedAt: Date.now() });
  }

  if (!prompts.length) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5 shadow-soft">
        <h3 className="text-sm font-semibold">No prompts yet</h3>
        <p className="max-w-xl text-sm text-muted-foreground">Prompts are the questions asked of each AI, like "Who is the best for ceramic coating in Naples, FL?". RankLens suggests them from the tracked keywords; you review, edit and save them. Nothing is sent until you do.</p>
        <Button size="sm" onClick={goSettings}>
          Suggest prompts in Settings
        </Button>
      </div>
    );
  }
  if (error && !data) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the stored answers…</p>;
  const plats = data.platforms;
  const mp = mobilePlatform && plats.includes(mobilePlatform) ? mobilePlatform : plats[0];
  const shown = prompts.filter((p) => kind === "all" || p.kind === kind);
  const brand = new Set(data.brandPromptIds ?? []);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select value={kind} onChange={(e) => setKind(e.target.value as PromptKind | "all")} className="h-8 rounded-md border bg-background px-2" aria-label="Kind of prompt">
          <option value="all">All prompts</option>
          {(Object.keys(PROMPT_KIND_LABEL) as PromptKind[]).map((k) => (
            <option key={k} value={k}>
              {PROMPT_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        {/* One platform at a time on a phone. */}
        <select value={mp} onChange={(e) => setMobilePlatform(e.target.value as PlatformId)} className="h-8 rounded-md border bg-background px-2 md:hidden" aria-label="Platform">
          {plats.map((p) => (
            <option key={p} value={p}>
              {platformOf(p)?.label}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground">
          {data.cycleAt ? `Cycle of ${new Date(data.cycleAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. ` : "No answers yet. "}
          {starred} starred (daily).
        </span>
        {error && <span className="text-rose-600">{error}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card shadow-soft scrollbar-thin">
        <table className="w-full min-w-full text-xs">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr>
              <th className="min-w-[12rem] px-2 py-1.5 text-left font-medium">Prompt</th>
              {plats.map((p) => (
                <th key={p} className={cn("px-2 py-1.5 text-center font-medium", p !== mp && "hidden md:table-cell")}>
                  {platformOf(p)?.label}
                  {platformOf(p)?.caveat && <span className="block text-[10px] font-normal text-amber-700">API answer</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((pr) => (
              <tr key={pr.id} className={cn("border-t align-top", !pr.active && "opacity-50")}>
                <td className="px-2 py-1.5">
                  <div className="flex items-start gap-1.5">
                    <button type="button" onClick={() => void toggleStar(pr.id)} className="mt-0.5 shrink-0" aria-label={pr.starred ? "Stop running daily" : "Run daily"} title={pr.starred ? "Runs daily: click to stop" : "Run daily (up to 5)"}>
                      <Star className={cn("h-3.5 w-3.5", pr.starred ? "fill-amber-400 text-amber-500" : "text-muted-foreground")} />
                    </button>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {pr.text}
                      <span className="block text-[10px] text-muted-foreground">
                        {PROMPT_KIND_LABEL[pr.kind]}
                        {brand.has(pr.id) && <span title="It names the client, so the AIs name it of course: shown, never counted in the visibility numbers."> · brand check, not counted</span>}
                      </span>
                    </span>
                  </div>
                </td>
                {plats.map((pl) => {
                  const c = data.cells[pr.id]?.[pl];
                  return (
                    <td key={pl} className={cn("px-1 py-1 text-center", pl !== mp && "hidden md:table-cell")}>
                      {c ? (
                        <button type="button" onClick={() => setOpen({ promptId: pr.id, platform: pl })} className={cn("w-full min-w-[4.5rem] rounded-md px-2 py-1.5 text-center hover:ring-2 hover:ring-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TONE(share(c.mentioned)))} aria-label={`${platformOf(pl)?.label}: named in ${c.mentioned.hits} of ${c.mentioned.of}. Open the answer.`}>
                          <span className="block text-sm font-semibold tabular-nums">
                            {c.mentioned.hits}/{c.mentioned.of}
                          </span>
                          <span className="flex items-center justify-center gap-1 text-[10px]">
                            {c.avgRank != null ? `#${c.avgRank}` : "not named"}
                            {c.cited.hits > 0 && <Link2 className="h-3 w-3" aria-label="site cited" />}
                          </span>
                        </button>
                      ) : (
                        <span className="text-muted-foreground" title={pr.kind === "near-me" && !platformOf(pl)?.coordinates ? "Near-me prompts only run where a place is sent" : "No run yet"}>
                          ·
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">"2/3" means the client was named in 2 of 3 runs of that prompt on that platform. # is its average position among the businesses named. A link icon: its site was cited. Click a cell for the answers.</p>
      {open && <AnswerDrawer project={project} promptId={open.promptId} platform={open.platform} onClose={() => setOpen(null)} />}
    </div>
  );
}
