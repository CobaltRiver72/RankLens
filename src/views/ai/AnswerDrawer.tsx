// The answer drawer: one prompt on one platform. One line on what the answer did ("Named 3rd of 3, after …"), the answer shown the way
// the AI's app shows it (src/components/AnswerText.tsx) with the client and its competitors highlighted, the sources in rank order
// (the client's own pages marked), the searches the AI ran (fan-out), the samples side by side, the history, and the platform's own
// "check" link where it gives one. API answers (Claude, Perplexity) carry "API answer: may differ from the app".

import * as React from "react";
import type { Project } from "@/lib/db";
import { aiCell, type AiAnswerRun, type AiCell } from "@/lib/ai/client";
import { nameVariants } from "@/lib/ai/identity";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { AnswerText, shortUrl, type Mark } from "@/components/AnswerText";
import { safeHref } from "@/lib/safeHref";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { ReadError, Reading } from "./parts";

const when = (ms: number | null) => (ms ? fmtDate(ms) : "");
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
  if (run.status === "error")
    return (
      <Note tone="bad">
        This answer didn't come back, so there is nothing to read.
        {run.error ? <span className="block text-xs">Reason: {run.error}</span> : null}
      </Note>
    );
  if (!a) return <p className="text-xs text-muted-foreground">Waiting for the answer ({run.status}).</p>;
  const mineUrl = (domain: string) => !!clientDomain && (domain === clientDomain || domain.endsWith(`.${clientDomain}`));
  return (
    <div className="space-y-4 text-sm">
      <Note tone={a.mentioned ? "good" : "bad"}>
        <p className="text-sm font-semibold">{summary(a)}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
          <span>{a.cited ? "Your site is one of its sources" : "Your site is not one of its sources"}</span>
          {a.mentioned && a.sentiment && <span title="How the sentence naming the client reads (read by a small AI model)">{a.sentiment === "unclear" ? "tone unclear" : `${a.sentiment} tone`}</span>}
          {run.model && <span>model {run.model}</span>}
          {run.askedLocation && <span>asked from {run.locationMode === "coordinate" ? "the shop's map pin" : run.askedLocation}</span>}
          {run.checkUrl && (
            <a href={run.checkUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-2 hover:underline">
              Check it yourself
            </a>
          )}
        </p>
      </Note>
      {a.markdown ? (
        <Card className="p-4" aria-label="The answer">
          <AnswerText markdown={a.markdown} marks={marks} />
        </Card>
      ) : (
        <p className="text-xs text-muted-foreground">The full text is kept for 13 months, and a client's first round for good. {a.snippet ? `The sentence naming the client: "${a.snippet}"` : ""}</p>
      )}
      {a.named.length > 0 && (
        <section className="space-y-1.5">
          <h4 className="text-sm font-semibold">Businesses it named, in order</h4>
          <ol className="flex flex-wrap gap-1.5">
            {a.named.map((n, i) => (
              <li key={i} className="max-w-full">
                <Chip variant={n.who === "client" ? "good" : n.who ? "warning" : "neutral"} title={n.who && n.who !== "client" ? `Tracked competitor: ${n.who}` : undefined}>
                  {i + 1}. {n.who === "client" ? `${n.name} (you)` : n.who ? `${n.name} (competitor)` : n.name}
                </Chip>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">Green: you. Amber: a tracked competitor. Grey: a business you don't track.</p>
        </section>
      )}
      {a.sources.length > 0 && (
        <section className="space-y-1.5">
          <h4 className="text-sm font-semibold">Sources it used</h4>
          <ol className="grid gap-1.5 sm:grid-cols-2">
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
                <li key={`${s.rank}-${s.domain}-${s.url ?? ""}`} className={cn("flex min-w-0 gap-2 rounded-lg border px-3 py-2 text-xs", mine && "border-good/40 bg-good-soft")}>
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
        <section className="space-y-1.5">
          <h4 className="text-sm font-semibold">Searches the AI ran to write this</h4>
          <ul className="list-disc space-y-1 pl-4 text-sm [overflow-wrap:anywhere]">
            {a.fanOut.map((q, i) => (
              <li key={i}>{q}</li>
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
  const [tick, setTick] = React.useState(0);
  const [sel, setSel] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setError(null);
    aiCell(project.id, promptId, platform).then(
      (d) => live && (setData(d), setSel(d.runs.find((r) => r.kind === "cycle")?.id ?? d.runs[0]?.id ?? null)),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, promptId, platform, tick]);
  const pl = platformOf(platform);
  // The newest check's samples side by side; older checks below as history.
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
        <div className="border-b p-4 pr-12">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{data?.prompt?.text ?? data?.runs[0]?.promptText ?? "Question"}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {pl?.label}
            {pl?.what ? `: ${pl.what}` : ""}
            {!data?.prompt && promptId.startsWith("kw:") ? ". The keyword exactly as typed." : ""}
          </p>
          {pl?.caveat && <p className="mt-1 text-xs font-medium text-warning">{pl.caveat}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4 scrollbar-thin">
          {error ? (
            <ReadError what="this answer" onRetry={() => setTick((n) => n + 1)} />
          ) : !data ? (
            <Reading what="the answer" />
          ) : data.runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No answers to this question on this AI yet.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Latest check ({when(cycles[0][0])}):</span>
                <Segmented<string>
                  size="sm"
                  label="Samples"
                  value={sel ?? ""}
                  onChange={setSel}
                  options={latest.map((r) => ({ value: r.id, label: `Sample ${r.sample}${r.answer ? (r.answer.mentioned ? " · named" : " · not named") : ` · ${r.status}`}` }))}
                />
              </div>
              {current && <Sample run={current} project={project} clientDomain={data.clientDomain} />}
              {cycles.length > 1 && (
                <section className="space-y-1.5">
                  <h4 className="text-sm font-semibold">History</h4>
                  <ul className="text-sm">
                    {cycles.slice(1, 13).map(([at, runs]) => {
                      const done = runs.filter((r) => r.answer);
                      const hits = done.filter((r) => r.answer!.mentioned).length;
                      return (
                        <li key={at} className="flex flex-wrap items-center gap-x-3 border-t py-1.5 first:border-t-0">
                          <span className="w-28 shrink-0 text-xs text-muted-foreground">{when(at)}</span>
                          <span className="tabular-nums">
                            named in {hits} of {done.length}
                          </span>
                          {done.some((r) => r.answer!.cited) && <span className="text-xs text-muted-foreground">site cited</span>}
                          <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => setSel(runs[0].id)}>
                            Open
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
