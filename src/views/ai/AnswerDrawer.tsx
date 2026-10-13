// The answer drawer: one prompt on one platform. One line on what the answer did ("Named 3rd of 3, after …"), the answer shown the way
// the AI's app shows it (src/components/AnswerText.tsx) with the client and its competitors highlighted, the sources in rank order
// (the client's own pages marked), the searches the AI ran (fan-out), the samples side by side, the history, and the platform's own
// "check" link where it gives one. API answers (Claude, Perplexity) carry "API answer: may differ from the app".

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiCell, type AiAnswerRun, type AiCell } from "@/lib/ai/client";
import { nameVariants } from "@/lib/ai/identity";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { AnswerText, shortUrl, type Mark } from "@/components/AnswerText";
import { safeHref } from "@/lib/safeHref";
import { cn } from "@/lib/utils";

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const isGoogleCard = (url?: string) => !!url && /^https?:\/\/(www\.)?google\.[a-z.]+\/(searchviewer|maps)\b/i.test(url);

/** One line that says what the answer did: "Named 3rd of 3, after Naples Ceramic Coatings and Ceramic Pro Naples." */
function summary(a: NonNullable<AiAnswerRun["answer"]>): string {
  const names = a.named.map((n) => n.name);
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  if (a.mentioned && a.rank) {
    if (a.rank === 1) return names.length > 1 ? `Named first of ${names.length} businesses.` : "Named, the only business in the answer.";
    const before = names.slice(0, a.rank - 1);
    return `Named ${ordinal(a.rank)} of ${names.length}, after ${before.length > 3 ? `${list(before.slice(0, 3))} and ${before.length - 3} more` : list(before)}.`;
  }
  if (a.mentioned) return "Named.";
  if (!names.length) return "Not named. The answer names no business.";
  return `Not named. It names ${names.length} ${names.length === 1 ? "business" : "businesses"}${names.length ? `, first ${names[0]}` : ""}.`;
}

function Sample({ run, project, clientDomain }: { run: AiAnswerRun; project: Project; clientDomain: string | null }) {
  const a = run.answer;
  const marks = React.useMemo<Mark[]>(() => {
    const me = [...nameVariants(project.name), ...(project.aiAliases?.client ?? []), ...(clientDomain ? [clientDomain] : [])].map((term) => ({ term, kind: "me" as const }));
    const them = [...(a?.named ?? []).filter((n) => n.who && n.who !== "client").flatMap((n) => [n.name, n.who as string]), ...(a?.competitors ?? []).filter((c) => c.mentioned).map((c) => c.name)];
    return [...me, ...[...new Set(them)].map((term) => ({ term, kind: "them" as const }))];
  }, [project.name, project.aiAliases?.client, clientDomain, a]);
  if (run.status === "error") return <p className="text-xs text-rose-600">This run failed: {run.error}</p>;
  if (!a) return <p className="text-xs text-muted-foreground">Waiting for the answer ({run.status}).</p>;
  const mineUrl = (domain: string) => !!clientDomain && (domain === clientDomain || domain.endsWith(`.${clientDomain}`));
  return (
    <div className="space-y-4 text-sm">
      <div className={cn("rounded-lg border px-4 py-3", a.mentioned ? "border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10" : "border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10")}>
        <p className="text-[15px] font-semibold">{summary(a)}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span>{a.cited ? "Your site is one of its sources" : "Your site is not one of its sources"}</span>
          {a.mentioned && a.sentiment && <span title="How the sentence naming the client reads (read by a small model call)">{a.sentiment === "unclear" ? "tone unclear" : `${a.sentiment} tone`}</span>}
          {run.model && <span>model {run.model}</span>}
          {run.askedLocation && <span>asked from {run.locationMode === "coordinate" ? "the shop's map pin" : run.askedLocation}</span>}
          {run.checkUrl && (
            <a href={run.checkUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">
              Check it yourself
            </a>
          )}
        </p>
      </div>
      {a.markdown ? (
        <article className="rounded-xl border bg-card px-5 py-4 shadow-soft" aria-label="The answer">
          <AnswerText markdown={a.markdown} marks={marks} />
        </article>
      ) : (
        <p className="text-xs text-muted-foreground">The full text is kept for 13 months, and a client's first round for good. {a.snippet ? `The sentence naming the client: "${a.snippet}"` : ""}</p>
      )}
      {a.named.length > 0 && (
        <section>
          <h5 className="text-xs font-semibold">Businesses it named, in order</h5>
          <ol className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
            {a.named.map((n, i) => (
              <li key={i} className={cn("rounded-full border px-2.5 py-1", n.who === "client" ? "border-emerald-300 bg-emerald-100 font-semibold text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-50" : n.who ? "border-amber-300 bg-amber-50 text-amber-950 dark:bg-amber-500/15 dark:text-amber-50" : "bg-muted/40")} title={n.who && n.who !== "client" ? `Tracked competitor: ${n.who}` : undefined}>
                <span className="tabular-nums text-muted-foreground">{i + 1}.</span> {n.who === "client" ? `${n.name} (you)` : n.name}
              </li>
            ))}
          </ol>
          <p className="mt-1 text-[11px] text-muted-foreground">Green: you. Amber: a tracked competitor. Grey: a business you don't track.</p>
        </section>
      )}
      {a.sources.length > 0 && (
        <section>
          <h5 className="text-xs font-semibold">Sources it used</h5>
          <ol className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
            {a.sources.slice(0, 12).map((s) => {
              const mine = mineUrl(s.domain);
              const card = isGoogleCard(s.url);
              const href = safeHref(s.url) ?? safeHref(s.domain);
              const body = (
                <>
                  <span className="block truncate font-medium">{s.title || (card ? "Google listing" : s.domain)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {card ? "Google business listing" : s.url ? shortUrl(s.url) : s.domain}
                    {mine ? " · your site" : ""}
                  </span>
                </>
              );
              return (
                <li key={`${s.rank}-${s.domain}-${s.url ?? ""}`} className={cn("flex min-w-0 gap-2 rounded-lg border px-3 py-2 text-xs", mine && "border-emerald-300 bg-emerald-50 dark:bg-emerald-500/10")}>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{s.rank}</span>
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 flex-1 hover:underline" title={href}>
                      {body}
                    </a>
                  ) : (
                    <span className="min-w-0 flex-1">{body}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {a.fanOut.length > 0 && (
        <section>
          <h5 className="text-xs font-semibold">Searches the AI ran to write this</h5>
          <ul className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
            {a.fanOut.map((q, i) => (
              <li key={i} className="rounded-full bg-muted px-2.5 py-1 [overflow-wrap:anywhere]">
                {q}
              </li>
            ))}
          </ul>
        </section>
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
  const latest = [...(cycles[0]?.[1] ?? [])].sort((x, y) => x.sample - y.sample);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-3xl">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{data?.prompt?.text ?? data?.runs[0]?.promptText ?? "Prompt"}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{pl?.label}{pl?.what ? `: ${pl.what}` : ""}{!data?.prompt && promptId.startsWith("kw:") ? ". The keyword exactly as typed." : ""}</p>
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
