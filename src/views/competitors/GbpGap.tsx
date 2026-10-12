// The Business profiles tab's "Gap" view (docs/COMP-GAP-PLAN.md, Part G): for one main keyword, your Google Business Profile against the map
// competitors you chose for it. Evidence, never a decision: each line names the businesses and the day each was read. Jev decides what to
// change (Decisions cards, owner only) and you change the profile; RankLens never writes to one. Cards, no tables: it reads on a phone.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MapPin } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { gbpGap, type GbpGapResponse } from "@/lib/gbp/client";
import { lmAskJevAgain, lmGbpResult, type GbpDecideResult, type SubjectState } from "@/lib/linkmap/client";
import { Button } from "@/components/ui/button";
import type { GapItem, GapMetric } from "@/lib/gbp/gap";
import { moneyKeywords } from "@/lib/rank/mapCompetitors";
import { EmptyState } from "@/components/EmptyState";
import { cn } from "@/lib/utils";

const AREA: Record<string, string> = { "main-category": "Main category", category: "Category", service: "Service", attribute: "Attribute", topic: "Review topic", reviews: "Reviews", photos: "Photos", posts: "Posts", hours: "Hours" };

function Items({ items, empty, limit = 12 }: { items: GapItem[]; empty: string; limit?: number }) {
  if (!items.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {items.slice(0, limit).map((i) => (
        <li key={i.label} className="rounded-md border bg-background p-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i.label}</span>
            <span className="shrink-0 tabular-nums text-xs text-muted-foreground">{i.count} of {i.of}</span>
            {i.clientHas != null && (
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", i.clientHas ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" : "bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100")}>{i.clientHas ? "You have it" : "You don't"}</span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{i.businesses.map((b) => `${b.name}${b.readOn ? ` (${b.readOn})` : ""}`).join(", ")}</p>
        </li>
      ))}
    </ul>
  );
}

const fmt = (m: GapMetric, v: number | null) => (v == null ? "—" : m.id === "rating" ? v.toFixed(1) : m.id === "replyRate" ? `${Math.round(v * 100)}%` : String(Math.round(v * 10) / 10));

function Metric({ m }: { m: GapMetric }) {
  return (
    <li className="rounded-md border bg-background p-2 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{m.label}</span>
        {m.behind && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-950 dark:bg-amber-500/20 dark:text-amber-100">You trail</span>}
      </div>
      <div className="mt-0.5 flex items-baseline gap-3 tabular-nums">
        <span>
          <span className="text-[11px] text-muted-foreground">You </span>
          <strong>{fmt(m, m.you)}</strong>
        </span>
        <span>
          <span className="text-[11px] text-muted-foreground">Their median </span>
          <strong>{fmt(m, m.median)}</strong>
        </span>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
        {m.per.filter((p) => p.value != null).map((p) => `${p.business.name}: ${fmt(m, p.value)}`).join(" · ") || "Not known for any of them yet."}
      </p>
    </li>
  );
}

function Block({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="rounded-xl border bg-card p-3 shadow-soft">
      <summary className="cursor-pointer text-sm font-semibold">{title}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/**
 * What Jev (through LinkMap) decided about this keyword's gap. Jev's switch lives in LinkMap, so with `jev: "not_run"` RankLens says
 * "Jev hasn't decided" and lets the owner ask again; a changed gap is asked again on its own. Jev's answers are owner-only cards in the
 * Work Plan (From LinkMap): nothing here changes a profile.
 */
function JevStatus({ project, keyword, fingerprint }: { project: Project; keyword: string; fingerprint: string }) {
  const [st, setSt] = React.useState<SubjectState<GbpDecideResult> | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    lmGbpResult(project.id, keyword).then(
      (r) => alive && setSt(r),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.id, keyword, fingerprint, n]);
  async function ask() {
    setBusy(true);
    setError("");
    try {
      await lmAskJevAgain(project.id, keyword);
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!st) return error ? <p className="text-xs text-destructive">{error}</p> : null;
  const answered = (st.result?.payload.decisions ?? []).length;
  const notRun = !!st.result && st.result.payload.jev === "not_run";
  return (
    <section className="rounded-xl border bg-card p-3 shadow-soft" aria-label="Jev's answer">
      <h3 className="text-sm font-semibold">Jev's answer</h3>
      {!st.on ? (
        <p className="mt-1 text-xs text-muted-foreground">Send to LinkMap is off for this client, so Jev isn't asked. Turn it on in the Work Plan's LinkMap panel.</p>
      ) : st.pending ? (
        <p className="mt-1 text-xs text-muted-foreground">{st.pending.status === "claimed" ? "LinkMap is working on it." : "Waiting for LinkMap (it picks the job up when the Mac is on)."}</p>
      ) : notRun ? (
        <p className="mt-1 text-sm">Jev hasn't decided: it wasn't run for this gap (Jev is off in LinkMap).</p>
      ) : st.result ? (
        <p className="mt-1 text-sm">
          Jev answered {answered} item{answered === 1 ? "" : "s"} on {new Date(st.result.scoredAt).toLocaleDateString()}. They are owner-only cards in the Work Plan → From LinkMap: you add one to the Work Plan or dismiss it, and you make the change on the profile yourself.
        </p>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">Not asked yet: it is asked when the gap is first worked out, and again when it changes.</p>
      )}
      {st.failed && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">The last try failed{st.failed.error ? `: ${st.failed.error}` : ""}.</p>}
      {st.on && !st.pending && (!st.result || notRun || st.failed) && (
        <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => void ask()}>
          Ask Jev again
        </Button>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </section>
  );
}

export function GbpGap({ project }: { project: Project }) {
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const money = React.useMemo(() => moneyKeywords(keywords ?? []), [keywords]);
  const [pick, setPick] = React.useState<string>("");
  const withChosen = money.filter((k) => (k.mapCompetitors ?? []).length);
  const current = pick && money.some((k) => k.query === pick) ? pick : (withChosen[0]?.query ?? money[0]?.query ?? "");
  const chosenKey = (money.find((k) => k.query === current)?.mapCompetitors ?? []).map((c) => c.cid).join(",");
  const [g, setG] = React.useState<(GbpGapResponse & { ok: true }) | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!current) return;
    let alive = true;
    setError("");
    setG(null);
    gbpGap(project.id, current).then(
      (r) => alive && setG(r),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.id, current, chosenKey]);

  if (!keywords) return <p className="text-sm text-muted-foreground">Reading the keywords…</p>;
  if (!money.length) return <EmptyState icon={MapPin} title="No main keywords yet" description="The gap is worked out for main keywords: mark a tracked keyword as a money keyword in Rank Tracker, then choose its map competitors." />;
  const x = g?.gap;
  return (
    <div className="space-y-3 pb-6">
      <p className="text-xs text-muted-foreground">
        For one main keyword: your Google Business Profile against the map-pack businesses you chose for it. These lines are evidence (which businesses, read on which day), not decisions. Jev's answers arrive as owner-only cards in the Work Plan; you change the profile, RankLens never does.
      </p>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Main keyword</span>
        <select value={current} onChange={(e) => setPick(e.target.value)} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2" aria-label="Main keyword">
          {money.map((k) => (
            <option key={k.id} value={k.query}>
              {k.query} · {(k.mapCompetitors ?? []).length} map competitor{(k.mapCompetitors ?? []).length === 1 ? "" : "s"}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!g && !error && <p className="text-sm text-muted-foreground">Working out the gap…</p>}
      {g && x && !g.mapCompetitors.length && (
        <EmptyState icon={MapPin} title="No map competitors chosen for this keyword" description="Open the keyword in Rank Tracker → Competitors → “Use the top 5 in the map pack”, then Save. Choosing spends nothing." />
      )}
      {g && x && g.mapCompetitors.length > 0 && (
        <>
          <section className="rounded-xl border bg-card p-3 shadow-soft" aria-label="Who is compared">
            <h3 className="text-sm font-semibold">Compared with {x.competitors.length} map competitor{x.competitors.length === 1 ? "" : "s"}</h3>
            <ul className="mt-1.5 space-y-0.5 text-xs">
              {x.competitors.map((b) => (
                <li key={b.cid ?? b.name} className="[overflow-wrap:anywhere]">
                  <span className="font-medium">{b.name}</span>
                  <span className="text-muted-foreground"> · {b.source === "profile" ? "daily profile snapshot" : "map check"}{b.readOn ? ` of ${b.readOn}` : ""}</span>
                </li>
              ))}
            </ul>
            {x.notRead.length > 0 && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Not read yet (not in a stored map check, and GBP tracking hasn't read them): {x.notRead.map((n) => n.name).join(", ")}.</p>}
            {!x.you && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Your own listing isn't in the stored map checks yet, so "you" is blank below. Confirm the shop's pin under Client → Location.</p>}
            {!g.gbpTracking && <p className="mt-1 text-xs text-muted-foreground">GBP tracking is off: categories, rating, reviews and photos come from the map checks. Services, attributes, review pace, replies and posts need tracking.</p>}
            {!g.main && <p className="mt-1 text-xs text-muted-foreground">This keyword isn't marked as a main (money) keyword.</p>}
          </section>

          {g.main && <JevStatus project={project} keyword={g.keyword} fingerprint={g.fingerprint} />}

          <section className="rounded-xl border bg-card p-3 shadow-soft" aria-labelledby="gbp-gap-lines">
            <h3 id="gbp-gap-lines" className="text-sm font-semibold">Where they differ from you</h3>
            {x.lines.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">Nothing stands out: on everything compared here you are level with them, or the data isn't there yet.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {x.lines.map((l) => (
                  <li key={l.id} className="rounded-md border bg-background p-2.5 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{AREA[l.area] ?? l.area}</span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
                    </div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                      {l.evidence.map((e) => (
                        <li key={e} className="[overflow-wrap:anywhere]">{e}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <Block title={`Main category (${x.mainCategory.of} of ${x.competitors.length} read)`}>
            <p className="mb-1.5 text-xs text-muted-foreground">Yours: {x.mainCategory.youUse ?? "not known"}</p>
            <Items items={x.mainCategory.items} empty="No main category known for any of them yet." />
          </Block>
          <Block title={`Extra categories (${x.extraCategories.length})`}>
            <Items items={x.extraCategories} empty="None of them lists extra categories (or they aren't read yet)." limit={20} />
          </Block>
          <Block title="Services">
            {x.services.known ? <Items items={x.services.items} empty="" limit={20} /> : <p className="text-xs text-muted-foreground">No profile snapshot lists services yet. They come from GBP tracking's daily profile read, when Google shows them for a business.</p>}
          </Block>
          <Block title="Attributes they have">
            {!x.attributes.clientKnown && <p className="mb-1.5 text-xs text-muted-foreground">Your own profile hasn't been read by GBP tracking, so "you don't" can't be said yet.</p>}
            <Items items={x.attributes.items} empty="No attributes known for any of them yet (GBP tracking reads them)." limit={20} />
          </Block>
          <Block title="What their customers mention">
            {x.topics.length === 0 ? (
              <p className="text-xs text-muted-foreground">No review topics yet (GBP tracking reads them from each profile).</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {x.topics.map((t) => (
                  <li key={t.topic} className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
                    <span className="min-w-0 flex-1">{t.topic}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{t.businesses} of {x.competitors.length} · {t.mentions} mentions{t.yourMentions != null ? ` · yours: ${t.yourMentions}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Block>
          <Block title="Reviews, photos, posts and hours" open>
            <ul className="grid gap-2 sm:grid-cols-2">
              {x.metrics.map((m) => (
                <Metric key={m.id} m={m} />
              ))}
            </ul>
          </Block>
        </>
      )}
    </div>
  );
}
