// ---------------------------------------------------------------------------
// What LinkMap said (docs/LINKMAP-API-CONTRACT.md §5): a planned or live link's score in the kit sheet, a value / ROI cell in
// the Link Plan, and a keyword's target page changes in Rank Tracker.
//
// Everything is a SUGGESTION and an ESTIMATE until "Did it work?" has calibrated the weights on real results: it says so
// while `estimate` is true. A result made without Jev says "Jev not run" and its numbers are upper bounds. RankLens only
// stores and shows LinkMap's formula; applying a suggestion is the user's, in the app. Text has already passed the same
// hard rules as everything RankLens writes (server/lmGuard.mjs) before it gets here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { lmPageResult, lmPlacementResult, lmRequest, lmResults, type LmFactor, type LmResult, type PageScore, type PlacementScore, type SubjectState } from "@/lib/linkmap/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const FACTOR_LABEL: Record<string, string> = {
  neighborhood: "Neighbourhood",
  anchorFit: "Anchor fit",
  blockFit: "Block fit",
  placement: "Where on the page",
  follow: "Follow",
  entityOverlap: "Shared topics",
  assertion: "States what the business is",
  independence: "Independent source",
};
const VERDICT_TEXT = { buy: "Worth buying", "improve-first": "Improve first", skip: "Skip" } as const;
const VERDICT_TONE = {
  buy: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100",
  "improve-first": "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100",
  skip: "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100",
} as const;

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const score = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));

/** "0.49" or "≤ 0.49" when it is an upper bound: some factors were not judged. */
export function valueText(p: PlacementScore): string {
  return p.value == null ? "not scored" : `${p.upperBound ? "≤ " : ""}${score(p.value)}`;
}
export function roiText(p: PlacementScore): string | null {
  const v = p.roi?.valuePer100Usd;
  return v == null ? null : `${p.roi?.upperBound || p.upperBound ? "≤ " : ""}${score(v)} per $100`;
}

/** What to say beside a number: estimate, upper bound, Jev not run. */
export function Caveats({ p }: { p: { estimate?: boolean; upperBound?: boolean; jev?: { run: boolean } } }) {
  const parts = [p.jev && p.jev.run === false ? "Jev not run" : null, p.upperBound ? "upper bound" : null, p.estimate !== false ? "estimate" : null].filter(Boolean);
  if (!parts.length) return null;
  return <span className="text-[11px] text-muted-foreground">({parts.join(" · ")})</span>;
}

function factorLine(name: string, f: LmFactor): string {
  const notJudged = f.notRun || f.notJudged || f.score == null;
  const what =
    (f.verdict as string | undefined) ??
    (f.where as string | undefined) ??
    (f.rel as string | undefined) ??
    (name === "entityOverlap" ? `${((f.shared as string[] | undefined) ?? []).length} shared` : name === "assertion" ? (f.statesWhatTheBusinessIs ? "yes" : f.statesWhatTheBusinessIs === false ? "no" : null) : name === "independence" ? (f.countsAsNew === true ? "counts as new" : f.countsAsNew === false ? "does not count as new" : null) : null);
  return `${what ?? (notJudged ? "not judged" : "")}${notJudged && what ? " (not judged)" : ""}`.trim();
}

function Factors({ factors }: { factors: Record<string, LmFactor> }) {
  const rows = Object.entries(factors);
  if (!rows.length) return null;
  return (
    <ul className="grid gap-x-6 gap-y-0.5 text-xs sm:grid-cols-2">
      {rows.map(([name, f]) => (
        <li key={name} className="flex min-w-0 flex-wrap gap-x-2">
          <span className="min-w-0 font-medium">{FACTOR_LABEL[name] ?? name}</span>
          <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
            {factorLine(name, f)}
            {f.score != null ? ` · ${score(f.score)}` : ""}
            {f.by ? ` · by ${f.by}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Poll while a job is waiting or running: LinkMap works in the background on the Mac. */
function useSubject<P>(load: () => Promise<SubjectState<P>>, key: string) {
  const [state, setState] = React.useState<SubjectState<P> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  const refresh = React.useCallback(async () => {
    try {
      setState(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    setState(null);
    void refresh();
  }, [key, refresh]);
  const waiting = !!state?.pending;
  React.useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [waiting, refresh]);
  return { state, error, refresh };
}

function Header({ title, result, pending }: { title: string; result: LmResult<{ estimate?: boolean }> | null; pending: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {result && <span className="text-[11px] text-muted-foreground">scored {ago(result.scoredAt)}{result.linkmapVersion ? ` · LinkMap ${result.linkmapVersion}` : ""}</span>}
      {pending && (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> waiting for LinkMap
        </span>
      )}
    </div>
  );
}

function Withheld({ n }: { n: number }) {
  return n ? <p className="text-[11px] text-amber-700">{n} text{n === 1 ? "" : "s"} withheld: they broke one of RankLens's rules.</p> : null;
}

/** The kit sheet's "LinkMap score" for one Link Plan item: draft before it is live, live once it is. */
export function PlacementScoreCard({ projectId, itemId, live }: { projectId: string; itemId: string; live: boolean }) {
  const stage = live ? "live" : "draft";
  const { state, error, refresh } = useSubject<PlacementScore>(() => lmPlacementResult(projectId, itemId, stage), `${projectId}|${itemId}|${stage}`);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  async function again() {
    setBusy(true);
    setErr(null);
    try {
      await lmRequest(projectId, "score_placement", { itemId, stage });
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const r = state?.result;
  const p = r?.payload;
  const withheld = (r as unknown as { withheld?: unknown[] } | null | undefined)?.withheld?.length ?? 0;
  return (
    <section className="space-y-2" aria-label="LinkMap score">
      <Header title={`LinkMap score (${stage === "live" ? "the live link" : "the planned link"})`} result={r ?? null} pending={!!state?.pending} />
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {!state ? null : !state.on && !r ? (
        <p className="text-xs text-muted-foreground">Send to LinkMap is off for this client (Link Plan → LinkMap). Turn it on to have LinkMap score this link.</p>
      ) : !r ? (
        <p className="text-xs text-muted-foreground">{state.pending ? "Queued: LinkMap will score it when your Mac picks the job up." : state.failed ? `LinkMap couldn't score it: ${state.failed.error ?? "failed"}` : "Not scored yet."}</p>
      ) : (
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-lg font-semibold tabular-nums">{valueText(p!)}</span>
            {p!.verdict ? <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", VERDICT_TONE[p!.verdict])}>{VERDICT_TEXT[p!.verdict]}</span> : <span className="text-xs text-muted-foreground">no verdict</span>}
            {roiText(p!) && <span className="text-xs text-muted-foreground">ROI {roiText(p!)}{p!.roi?.priceUsd != null ? ` on $${p!.roi.priceUsd}` : ""}</span>}
            <Caveats p={p!} />
          </div>
          {p!.jev?.run === false && <p className="text-xs text-amber-700">Jev not run{p!.jev.reason ? `: ${p!.jev.reason}` : ""}: the numbers are upper bounds and there is no verdict until it is.</p>}
          {p!.factors && <Factors factors={p!.factors} />}
          {p!.reasons && p!.reasons.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
              {p!.reasons.map((x, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  {x}
                </li>
              ))}
            </ul>
          )}
          {p!.suggestions && p!.suggestions.length > 0 && (
            <div className="space-y-1 text-xs">
              <p className="font-medium">Suggestions (apply them in the kit yourself)</p>
              <ul className="space-y-1">
                {p!.suggestions.map((s, i) => (
                  <li key={i} className="rounded-md border bg-muted/30 p-2 [overflow-wrap:anywhere]">
                    <span className="font-medium">{s.what}</span>
                    {s.why ? <span className="text-muted-foreground"> — {s.why}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Withheld n={withheld} />
          {state.failed && <p className="text-xs text-rose-600">The latest attempt failed: {state.failed.error}</p>}
        </div>
      )}
      {state?.on && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void again()} disabled={busy || !!state.pending}>
            {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {r ? "Score again" : "Score with LinkMap"}
          </Button>
          {err && <span className="text-xs text-rose-600">{err}</span>}
        </div>
      )}
    </section>
  );
}

/** Rank Tracker → a keyword → its target page: what LinkMap says the page needs ("Page changes"). */
export function PageChangesCard({ projectId, pageUrl, keyword }: { projectId: string; pageUrl: string; keyword: string }) {
  const { state, error, refresh } = useSubject<PageScore>(() => lmPageResult(projectId, pageUrl, keyword), `${projectId}|${pageUrl}|${keyword}`);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  async function again() {
    setBusy(true);
    setErr(null);
    try {
      await lmRequest(projectId, "score_page", { pageUrl, keyword });
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const r = state?.result;
  const p = r?.payload;
  const withheld = (r as unknown as { withheld?: unknown[] } | null | undefined)?.withheld?.length ?? 0;
  return (
    <section className="space-y-2" aria-label="Page changes">
      <Header title="Page changes (LinkMap)" result={r ?? null} pending={!!state?.pending} />
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {!state ? null : !state.on && !r ? (
        <p className="text-xs text-muted-foreground">Send to LinkMap is off for this client (Link Plan → LinkMap). Turn it on to have LinkMap compare this page with the top competitors' pages.</p>
      ) : !r ? (
        <p className="text-xs text-muted-foreground">{state.pending ? "Queued: LinkMap will read the page when your Mac picks the job up." : state.failed ? `LinkMap couldn't read the page: ${state.failed.error ?? "failed"}` : "Not looked at yet."}</p>
      ) : (
        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground">
            {p!.consensusType ? `The top results are mostly ${p!.consensusType} pages. ` : ""}
            <Caveats p={p!} />
          </p>
          {p!.changes && p!.changes.length > 0 ? (
            <ul className="space-y-1.5">
              {p!.changes.map((c, i) => (
                <li key={i} className="rounded-md border bg-muted/30 p-2 [overflow-wrap:anywhere]">
                  {c.type && <span className="mr-1.5 rounded bg-background px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">{c.type}</span>}
                  <span className="font-medium">{c.what}</span>
                  {c.why ? <span className="text-muted-foreground"> — {c.why}</span> : null}
                  {c.evidence && c.evidence.length > 0 && <span className="mt-0.5 block text-[11px] text-muted-foreground">Seen on: {c.evidence.slice(0, 3).join(", ")}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">LinkMap found nothing to change on this page.</p>
          )}
          {p!.entityGaps && p!.entityGaps.length > 0 && (
            <p className="text-muted-foreground">
              Topics the competitors cover and this page doesn't:{" "}
              {p!.entityGaps
                .filter((g) => g.onPage === false)
                .slice(0, 10)
                .map((g) => `${g.entity}${g.inCompetitors != null ? ` (${g.inCompetitors})` : ""}`)
                .join(", ") || "none"}
              .
            </p>
          )}
          <Withheld n={withheld} />
        </div>
      )}
      {state?.on && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void again()} disabled={busy || !!state.pending}>
            {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {r ? "Look again" : "Ask LinkMap"}
          </Button>
          {err && <span className="text-xs text-rose-600">{err}</span>}
        </div>
      )}
    </section>
  );
}

/**
 * The client's latest score of every Link Plan item (the live stage when there is one, else the planned link's), and which
 * items are waiting for LinkMap. Read once, then again every 30 seconds while any job is waiting.
 */
export function useItemScores(projectId: string) {
  const [data, setData] = React.useState<{ scores: Map<string, PlacementScore>; scoring: Set<string> }>({ scores: new Map(), scoring: new Set() });
  const [waiting, setWaiting] = React.useState(false);
  const load = React.useCallback(async () => {
    if (!projectId) return;
    try {
      const r = await lmResults<PlacementScore>(projectId, "score_placement");
      const best = new Map<string, LmResult<PlacementScore>>();
      for (const x of r.results) {
        const [, , itemId] = x.subjectKey.split("|");
        const cur = best.get(itemId);
        if (!cur || x.scoredAt > cur.scoredAt) best.set(itemId, x);
      }
      const scoring = new Set(r.pending.map((p) => p.subjectKey.split("|")[2]));
      setData({ scores: new Map([...best].map(([k, v]) => [k, v.payload])), scoring });
      setWaiting(r.pending.length > 0);
    } catch {
      /* the queue isn't reachable: the column just stays empty */
    }
  }, [projectId]);
  React.useEffect(() => {
    void load();
  }, [load]);
  React.useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [waiting, load]);
  return data;
}

/** The Link Plan's value / ROI cell for one item, from the client's latest scores. */
export function ScoreCell({ p, scoring }: { p: PlacementScore | undefined; scoring: boolean }) {
  if (!p) return <span className="text-xs text-muted-foreground">{scoring ? "scoring…" : "—"}</span>;
  return (
    <div className="text-xs leading-tight">
      <div className="font-medium tabular-nums">{valueText(p)}</div>
      <div className="text-muted-foreground">{roiText(p) ?? (p.verdict ? VERDICT_TEXT[p.verdict] : "")}</div>
      <div className="whitespace-normal">
        <Caveats p={p} />
      </div>
    </div>
  );
}
