// The answer drawer: one prompt on one platform. The answer with the client and its competitors highlighted, the sources in rank order
// (the client's own pages marked), the searches the AI ran (fan-out), the samples side by side, the history, and the platform's own
// "check" link where it gives one. API answers (Claude, Perplexity) carry "API answer: may differ from the app".

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiCell, type AiAnswerRun, type AiCell } from "@/lib/ai/client";
import { nameVariants } from "@/lib/ai/identity";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ResultLink } from "@/components/ResultLink";
import { cn } from "@/lib/utils";

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The answer text with the client's names marked green and each competitor's amber. Plain text: nothing from an answer is ever rendered as HTML. */
function Highlighted({ text, client, competitors }: { text: string; client: string[]; competitors: string[] }) {
  const terms = [...client.map((t) => ({ t, k: "me" })), ...competitors.map((t) => ({ t, k: "them" }))].filter((x) => x.t.length >= 4).sort((a, b) => b.t.length - a.t.length);
  if (!terms.length) return <>{text}</>;
  const re = new RegExp(`(${terms.map((x) => esc(x.t)).join("|")})`, "gi");
  const kind = (s: string) => terms.find((x) => x.t.toLowerCase() === s.toLowerCase())?.k;
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className={cn("rounded px-0.5", kind(part) === "me" ? "bg-emerald-200 text-emerald-950 dark:bg-emerald-500/30 dark:text-emerald-50" : "bg-amber-200 text-amber-950 dark:bg-amber-500/30 dark:text-amber-50")}>
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

function Sample({ run, project, clientDomain }: { run: AiAnswerRun; project: Project; clientDomain: string | null }) {
  const a = run.answer;
  const clientTerms = React.useMemo(() => [...nameVariants(project.name), ...(project.aiAliases?.client ?? []), ...(clientDomain ? [clientDomain] : [])], [project.name, project.aiAliases?.client, clientDomain]);
  if (run.status === "error") return <p className="text-xs text-rose-600">This run failed: {run.error}</p>;
  if (!a) return <p className="text-xs text-muted-foreground">Waiting for the answer ({run.status}).</p>;
  const named = a.competitors.filter((c) => c.mentioned).map((c) => c.name);
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className={cn("rounded-full px-2 py-0.5 font-semibold", a.mentioned ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900")}>{a.mentioned ? `Named${a.rank ? `, position #${a.rank}` : ""}` : "Not named"}</span>
        {a.mentioned && a.sentiment && <span className={cn("rounded-full px-2 py-0.5 font-semibold", a.sentiment === "positive" ? "bg-emerald-100 text-emerald-900" : a.sentiment === "negative" ? "bg-rose-100 text-rose-900" : "bg-muted text-muted-foreground")} title="How the sentence naming the client reads (read by a small model call)">{a.sentiment === "unclear" ? "tone unclear" : `${a.sentiment} tone`}</span>}
        <span className="text-muted-foreground">{a.cited ? "Site cited" : "Site not cited"}</span>
        {run.model && <span className="text-muted-foreground">model {run.model}</span>}
        {run.askedLocation && <span className="text-muted-foreground">asked from: {run.askedLocation}</span>}
        {run.checkUrl && (
          <a href={run.checkUrl} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
            Check it yourself
          </a>
        )}
      </p>
      {a.markdown ? (
        <div className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/20 p-3 text-[13px] leading-relaxed [overflow-wrap:anywhere] scrollbar-thin">
          <Highlighted text={a.markdown} client={clientTerms} competitors={named} />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The full text is kept for the newest 4 cycles. {a.snippet ? `The sentence naming the client: "${a.snippet}"` : ""}</p>
      )}
      {a.named.length > 0 && (
        <div>
          <h5 className="text-xs font-semibold">Named, in order</h5>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-xs">
            {a.named.map((n, i) => (
              <li key={i} className={cn(n.who === "client" && "font-semibold text-emerald-700 dark:text-emerald-300")}>
                {n.who === "client" ? `${n.name} (you)` : n.name}
              </li>
            ))}
          </ol>
        </div>
      )}
      {a.sources.length > 0 && (
        <div>
          <h5 className="text-xs font-semibold">Sources it used</h5>
          <ol className="mt-1 space-y-0.5 text-xs">
            {a.sources.slice(0, 12).map((s) => {
              const mine = !!clientDomain && (s.domain === clientDomain || s.domain.endsWith(`.${clientDomain}`));
              return (
                <li key={`${s.rank}-${s.domain}`} className="flex min-w-0 flex-wrap gap-x-2">
                  <span className="w-5 shrink-0 tabular-nums text-muted-foreground">#{s.rank}</span>
                  <span className={cn("min-w-0 [overflow-wrap:anywhere]", mine && "font-semibold text-emerald-700 dark:text-emerald-300")}>
                    {s.domain}
                    {mine ? " (your site)" : ""}
                  </span>
                  <ResultLink url={s.url} domain={s.domain} className="text-[11px]" />
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {a.fanOut.length > 0 && (
        <div>
          <h5 className="text-xs font-semibold">Searches the AI ran</h5>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {a.fanOut.map((q, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {q}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function AnswerDrawer({ project, promptId, platform, onClose }: { project: Project; promptId: string; platform: PlatformId; onClose: () => void }) {
  const [data, setData] = React.useState<AiCell | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sel, setSel] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    aiCell(project.id, promptId, platform).then(
      (d) => live && (setData(d), setSel(d.runs.find((r) => r.kind === "cycle")?.id ?? d.runs[0]?.id ?? null)),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, promptId, platform]);
  const pl = platformOf(platform);
  // The newest cycle's samples side by side; older cycles below as history.
  const cycles = React.useMemo(() => {
    const m = new Map<number, AiAnswerRun[]>();
    for (const r of data?.runs ?? []) m.set(r.cycleAt, [...(m.get(r.cycleAt) ?? []), r]);
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [data]);
  const current = data?.runs.find((r) => r.id === sel) ?? null;
  const latest = cycles[0]?.[1] ?? [];
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-2xl">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{data?.prompt?.text ?? "Prompt"}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{pl?.label}{pl?.what ? `: ${pl.what}` : ""}</p>
          {pl?.caveat && <p className="mt-1 text-xs font-medium text-amber-700">{pl.caveat}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 py-3 scrollbar-thin">
          {error ? (
            <p className="text-sm text-rose-600">{error}</p>
          ) : !data ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading…</p>
          ) : data.runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No runs of this prompt on this platform yet.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Samples">
                <span className="text-xs text-muted-foreground">Latest cycle ({when(cycles[0][0])}):</span>
                {latest.map((r) => (
                  <button key={r.id} type="button" role="tab" aria-selected={sel === r.id} onClick={() => setSel(r.id)} className={cn("rounded-md border px-2 py-1 text-xs", sel === r.id ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>
                    Sample {r.sample}
                    {r.answer ? (r.answer.mentioned ? " · named" : " · not named") : ` · ${r.status}`}
                  </button>
                ))}
              </div>
              {current && <Sample run={current} project={project} clientDomain={data.clientDomain} />}
              {cycles.length > 1 && (
                <div>
                  <h5 className="text-xs font-semibold">History</h5>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {cycles.slice(1, 13).map(([at, runs]) => {
                      const done = runs.filter((r) => r.answer);
                      const hits = done.filter((r) => r.answer!.mentioned).length;
                      return (
                        <li key={at} className="flex flex-wrap gap-x-3">
                          <span className="w-28 shrink-0 text-muted-foreground">{when(at)}</span>
                          <span className="tabular-nums">
                            named in {hits} of {done.length}
                          </span>
                          {done.some((r) => r.answer!.cited) && <span className="text-muted-foreground">site cited</span>}
                          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setSel(runs[0].id)}>
                            Open
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
