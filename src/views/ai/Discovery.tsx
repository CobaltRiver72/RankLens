// AI Visibility → Sources → "Already in the AI databases": the monthly LLM Mentions pull. Which answers in DataForSEO's database of Google
// AI Overview and ChatGPT answers (all of them, US / English, not only the questions tracked here) already name or cite the client's web
// address, and which sites the AIs cite most for its topics. Off until switched on in Settings; "Check now" shows the most it can cost.

import * as React from "react";
import type { Project } from "@/lib/db";
import { aiMentions, aiMentionsPreview, aiMentionsRun, type AiMentions, type AiMentionsPreview } from "@/lib/ai/client";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { ReadError, Reading } from "./parts";

const PLATFORM = { google: "Google AI Overviews", chatgpt: "ChatGPT" } as Record<string, string>;

type Price = { state: "loading" } | { state: "error" } | { state: "ready"; plan: AiMentionsPreview };

export function Discovery({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiMentions | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [price, setPrice] = React.useState<Price>({ state: "loading" });
  const [priceTick, setPriceTick] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "good" | "warning" | "bad"; text: string } | null>(null);
  const load = React.useCallback(() => {
    setError(null);
    return aiMentions(project.id).then(setData, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [project.id]);
  React.useEffect(() => {
    setData(null);
    void load();
  }, [load, project.aiTracking?.mentions]);
  // The most a pull can cost is looked up when the button appears (a free preview: nothing is sent), never on the click.
  const on = !!data?.on;
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    setPrice({ state: "loading" });
    aiMentionsPreview(project.id).then(
      (plan) => live && setPrice({ state: "ready", plan }),
      () => live && setPrice({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [on, project.id, priceTick]);
  if (error && !data) return <ReadError what="the monthly discovery" onRetry={() => void load()} />;
  if (!data) return <Reading what="the monthly discovery" />;
  async function go() {
    setBusy(true);
    setNote(null);
    try {
      const r = await aiMentionsRun(project.id);
      const failed = r.run?.failed ?? r.run?.error;
      setNote(
        r.run?.stopped
          ? { tone: "warning", text: `Stopped: ${r.run.stopped}` }
          : r.run?.skipped
            ? { tone: "warning", text: `Skipped: ${r.run.skipped}` }
            : failed
              ? { tone: r.run?.pulled ? "warning" : "bad", text: `${r.run?.pulled ?? 0} lookups worked, then one failed: ${failed}${r.run?.pulled ? ". What it got is kept; the rest is asked again later." : ""}` }
              : { tone: "good", text: `Checked ${r.run?.pulled ?? 0} lookups (${fmtMoney(r.run?.costUsd ?? 0)}).` },
      );
      await load();
      setPriceTick((n) => n + 1);
    } catch {
      setNote({ tone: "bad", text: "Couldn't check the AI databases. Try again in a minute." });
    } finally {
      setBusy(false);
    }
  }
  const plan = price.state === "ready" ? price.plan : null;
  return (
    <Section title="Already in the AI databases">
      {!data.on ? (
        <p className="text-sm text-muted-foreground">
          Monthly discovery is off. Switched on, it asks DataForSEO's database of Google AI Overview and ChatGPT answers (every question, not only your tracked ones) which already name or cite this client. It costs about {fmtMoney(data.cost)} a month.{" "}
          <Button type="button" variant="link" size="xs" className="h-auto p-0 text-sm" onClick={goSettings}>
            Settings
          </Button>{" "}
          has the switch.
        </p>
      ) : (
        <>
          {data.pulledAt ? (
            <>
              <p className="text-sm text-muted-foreground">Checked {fmtDateTime(data.pulledAt)}. US / English only; these are counts of answers in the database, not rankings.</p>
              {data.partial && <Note tone="warning">This check stopped part way: only some of the lookups worked, so some counts are missing{data.lastFailure?.error ? ` (${data.lastFailure.error})` : ""}. The rest is asked again{data.lastFailure?.failsInRow && data.lastFailure.failsInRow >= 2 ? " when you check now (it stopped after two failures)" : " tomorrow"}.</Note>}
              <ul className="flex flex-wrap gap-1.5">
                {Object.entries(data.domain ?? {}).map(([id, d]) => (
                  <li key={id}>
                    <Chip variant="neutral">
                      {PLATFORM[id] ?? id}: {d.total} answer{d.total === 1 ? "" : "s"} name or cite the site
                    </Chip>
                  </li>
                ))}
              </ul>
              {(data.questions ?? []).length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">Questions whose answers name or cite the client</h4>
                  <ul>
                    {data.questions!.slice(0, 12).map((q, i) => (
                      <li key={i} className="border-t py-2 text-sm first:border-t-0 first:pt-0 [overflow-wrap:anywhere]">
                        {q.question}
                        <span className="block text-xs text-muted-foreground">
                          {PLATFORM[q.platform] ?? q.platform}
                          {q.cited ? " · site cited" : " · named"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(data.topSources ?? []).length > 0 && (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Sites the AIs cite for this client's topics:</span> {data.topSources!.slice(0, 12).map((s) => `${s.domain} (${s.mentions})`).join(" · ")}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing checked yet. The first check runs by itself, or check now.</p>
          )}
          {data.lastFailure && !data.partial && <Note tone="warning">The last check failed{data.lastFailure.error ? `: ${data.lastFailure.error}` : ""}. {data.lastFailure.failsInRow >= 2 ? "It stopped after two failures; check now to try again." : "It is tried again tomorrow."}</Note>}
          {plan && !plan.domain ? (
            <Note tone="warning">This client has no web address to look up.</Note>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <ConfirmCost
                label="Check now"
                size="sm"
                variant="outline"
                busy={busy}
                disabled={!plan}
                cost={plan ? `up to ${fmtMoney(plan.maxUsd)}` : price.state === "error" ? "cost not available" : "working out the cost…"}
                onConfirm={go}
              />
              {plan && (
                <span className="text-xs text-muted-foreground">
                  Asks DataForSEO {plan.requests} times: the site on Google and ChatGPT, then the sites cited for {plan.topics.length} topic{plan.topics.length === 1 ? "" : "s"}.
                </span>
              )}
            </div>
          )}
          {note && <Note tone={note.tone}>{note.text}</Note>}
        </>
      )}
    </Section>
  );
}
