// Link Plan → LinkMap → Site plan (docs/LINKMAP-API-CONTRACT.md §10): LinkMap's plan for which pages to keep, improve, merge or delete with a 301.
//
// One CARD per page, not a table. Green = approve, red = reject; click to flip. Nothing is applied until the owner clicks, and nothing is ever applied
// to a site: an approved page becomes ONE Work Plan item ("301 <page> → <target>, and change these links"). A page with clicks or backlinks to lose
// (RankLens's own check) wears a red warning band and needs a second click to approve. "Copy redirect list" gives `from → to` per approved 301;
// "Verify redirects" traces each one once it's live (free, plain HTTP).
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, ArrowRight, Check, ClipboardCopy, Loader2, ShieldCheck, X } from "lucide-react";
import { db } from "@/lib/db";
import { lmRequest, lmResults, lmSitePlan, lmVerifyRedirects, type SitePlanView } from "@/lib/linkmap/client";
import { NEEDS_TARGET, cardState, chainWarnings, decisionRow, workInputOf, workItemIdOf, type SitePlanCard } from "@/lib/siteplan/plan";
import { foldKey } from "@/lib/gsc/pageWindows";
import { buildWorkItem } from "@/lib/work/model";
import { monthKey, todayIso } from "@/lib/work/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const path = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : null);
const ev = (c: SitePlanCard, k: string, w: string) => num(((c.evidence[k] as Record<string, unknown> | undefined) ?? {})[w]);

const ACTION: Record<string, { label: string; tone: string }> = {
  delete_301: { label: "Delete + 301", tone: "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100" },
  merge: { label: "Merge + 301", tone: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" },
  improve: { label: "Improve", tone: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100" },
  keep: { label: "Keep", tone: "bg-muted text-muted-foreground" },
};
const VERDICT: Record<string, string> = { ok: "Live: one 301, target answers 200", temporary: "Not a 301 (temporary)", "wrong-target": "Goes to another page", "not-redirected": "Not redirected yet", chain: "A chain: more than one redirect", "target-not-200": "Target doesn't answer 200", loop: "Redirect loop", error: "Couldn't be checked" };

export function SitePlan({ projectId, on }: { projectId: string; on: boolean }) {
  const [view, setView] = React.useState<SitePlanView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  /** A red page: the first click arms it, the second approves. */
  const [armed, setArmed] = React.useState<string | null>(null);
  const [ask, setAsk] = React.useState(false);
  const [pagesText, setPagesText] = React.useState("");
  const [pattern, setPattern] = React.useState("");
  const [reason, setReason] = React.useState("");
  const rows = useLiveQuery(() => db.lmDecision.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];

  const load = React.useCallback(async () => {
    try {
      setView(await lmSitePlan(projectId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);
  React.useEffect(() => {
    setView(null);
    setArmed(null);
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  // The state is read live from this browser's own answers (so a click shows at once); the cards' content and the live checks come from the server.
  const cards = React.useMemo(() => {
    const local = (view?.cards ?? []).map((c) => {
      const row = rows.find((r) => r.key === c.key);
      const w = work.find((x) => x.dedupeKey === c.key);
      return { ...c, ...cardState({ action: c.action, target: c.target }, row, w, c.verification), workItemId: w?.id };
    });
    // The chain checks again with the answers held here, so an approval just made counts at once (the server's view can lag a few seconds).
    const warned = chainWarnings(local, work);
    return local.map((c) => ({ ...c, warnings: warned.get(c.urlKey) ?? [] }));
  }, [view, rows, work]);
  const approved = cards.filter((c) => NEEDS_TARGET.has(c.action) && c.target && !c.warnings.length && ["approved", "done", "verified"].includes(c.state));
  const lines = approved.map((c) => `${c.url} → ${c.target}`);

  async function approve(c: SitePlanCard) {
    const existing = work.find((w) => w.dedupeKey === c.key);
    let changes: { what: string; why?: string }[] = [];
    if (c.action === "improve") {
      try {
        const r = await lmResults<{ page?: string; changes?: { what: string; why?: string }[] }>(projectId, "score_page");
        changes = r.results.filter((x) => foldKey(x.payload.page ?? `https://${x.subjectKey.split("|")[2] ?? ""}`) === c.urlKey).flatMap((x) => x.payload.changes ?? []);
      } catch {
        /* the item stands without them */
      }
    }
    const now = Date.now();
    const status = existing ? (existing.status === "dropped" ? "planned" : existing.status) : "planned";
    const row = buildWorkItem({ ...workInputOf(c, changes), projectId, status }, existing?.id ?? workItemIdOf(projectId, c.key), { now, today: todayIso(), month: monthKey(new Date()) });
    await db.workItem.put(existing ? { ...existing, ...row, createdAt: existing.createdAt, doneOn: existing.doneOn, status } : row);
    await db.lmDecision.put(decisionRow(projectId, c, "approved", "operator", now));
  }
  async function reject(c: SitePlanCard) {
    const w = work.find((x) => x.dedupeKey === c.key);
    if (w && (w.status === "done")) throw new Error("The work for this page is already done, so it can't be rejected here.");
    if (w && (w.status === "planned" || w.status === "doing")) await db.workItem.put({ ...w, status: "dropped", updatedAt: Date.now() });
    await db.lmDecision.put(decisionRow(projectId, c, "rejected", "operator", Date.now()));
  }

  async function flip(c: (typeof cards)[number]) {
    setError(null);
    setNote(null);
    if (c.action === "keep") return;
    try {
      if (c.state === "approved" || c.state === "done" || c.state === "verified") {
        setArmed(null);
        await reject(c);
        return;
      }
      if (c.warnings.length) throw new Error(c.warnings[0]);
      if (c.risk.red && armed !== c.key) {
        setArmed(c.key);
        return;
      }
      setArmed(null);
      await approve(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function plan() {
    setBusy("plan");
    setError(null);
    try {
      const pages = pagesText.split(/\s+/).map((x) => x.trim()).filter(Boolean);
      const r = await lmRequest(projectId, "site_plan", { ...(pages.length ? { pages } : {}), ...(pattern.trim() ? { pattern: pattern.trim() } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setNote(r.created ? "Asked. LinkMap picks it up when your Mac is on, and the cards appear here." : "That set of pages is already queued.");
      setAsk(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function verify() {
    setBusy("verify");
    setError(null);
    try {
      const r = await lmVerifyRedirects(projectId);
      setNote(r.checked ? `Checked ${r.checked} redirect${r.checked === 1 ? "" : "s"}.` : "Nothing approved to check yet.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const counts = cards.reduce<Record<string, number>>((n, c) => ({ ...n, [c.state]: (n[c.state] ?? 0) + (c.action === "keep" ? 0 : 1) }), {});
  const waiting = view?.pending.length ?? 0;
  if (!on && !cards.length) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft" aria-label="Site plan">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">Site plan</h3>
        <span className="text-xs text-muted-foreground">Which pages to keep, improve, merge or delete with a 301. Click a card: green approves it, red rejects it.</span>
        {on && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAsk((a) => !a)} aria-expanded={ask}>
            Plan these pages…
          </Button>
        )}
      </div>
      {ask && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs">
          <label className="block">
            <span className="font-medium">Pages (one address per line)</span>
            <textarea value={pagesText} onChange={(e) => setPagesText(e.target.value)} rows={3} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" placeholder="https://client.com/area-we-serve/estero-fl/ceramic-coatings/" />
          </label>
          <label className="block">
            <span className="font-medium">or a pattern</span>
            <input value={pattern} onChange={(e) => setPattern(e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" placeholder="/area-we-serve/*/*/" />
          </label>
          <label className="block">
            <span className="font-medium">Why (optional)</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" placeholder="Too many thin city pages" />
          </label>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void plan()} disabled={busy === "plan" || (!pagesText.trim() && !pattern.trim())}>
              {busy === "plan" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Ask LinkMap
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-muted-foreground">RankLens spends nothing on this. LinkMap plans it on your Mac and posts the cards back; nothing changes on the site.</p>
        </div>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
      {waiting > 0 && <p className="text-xs text-muted-foreground">{waiting} plan{waiting === 1 ? " is" : "s are"} waiting for LinkMap (it runs when your Mac is on).</p>}
      {cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            {counts.pending ?? 0} to decide · {(counts.approved ?? 0) + (counts.done ?? 0) + (counts.verified ?? 0)} approved · {counts.rejected ?? 0} rejected
          </span>
          {lines.length > 0 && (
            <>
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(lines.join("\n")).then(() => setNote(`Copied ${lines.length} redirect${lines.length === 1 ? "" : "s"}: one per line, from → to.`))}>
                <ClipboardCopy className="mr-1 h-3 w-3" aria-hidden />Copy redirect list ({lines.length})
              </Button>
              <Button size="sm" variant="outline" disabled={busy === "verify"} onClick={() => void verify()}>
                {busy === "verify" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Verify redirects
              </Button>
            </>
          )}
        </div>
      )}
      <ul className="grid gap-2 sm:grid-cols-2" aria-label="Pages in the plan">
        {cards.map((c) => {
          const a = ACTION[c.action];
          const decided = c.state === "approved" || c.state === "done" || c.state === "verified";
          const flippable = c.action !== "keep";
          const first = c.inlinksToFix.slice(0, 3);
          return (
            <li key={c.key} className={cn("rounded-lg border p-0 text-xs", decided && "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10", c.state === "rejected" && "border-rose-500 bg-rose-50 dark:bg-rose-500/10", c.action === "keep" && "opacity-80")}>
              <button
                type="button"
                disabled={!flippable}
                onClick={() => void flip(c)}
                aria-pressed={decided}
                aria-label={`${a.label}: ${path(c.url)}. ${decided ? "Approved. Click to reject." : c.state === "rejected" ? "Rejected. Click to approve." : "Click to approve."}`}
                className={cn("block w-full rounded-t-lg p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", flippable && "hover:bg-black/5 dark:hover:bg-white/5")}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", a.tone)}>{a.label}</span>
                  {decided && <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-300"><Check className="h-3 w-3" aria-hidden />{c.state === "verified" ? "Approved · verified live" : c.state === "done" ? "Approved · done" : "Approved"}</span>}
                  {c.state === "rejected" && <span className="inline-flex items-center gap-0.5 font-semibold text-rose-700 dark:text-rose-300"><X className="h-3 w-3" aria-hidden />Rejected</span>}
                  {c.state === "pending" && flippable && <span className="text-muted-foreground">Click to approve</span>}
                  {c.estimate && <span className="ml-auto text-[11px] text-muted-foreground">estimate</span>}
                </div>
                <p className="mt-1.5 font-mono text-[12px] font-medium [overflow-wrap:anywhere]">{path(c.url)}</p>
                {c.target && NEEDS_TARGET.has(c.action) && (
                  <p className="mt-0.5 flex items-start gap-1 font-mono text-[12px] text-muted-foreground [overflow-wrap:anywhere]">
                    <ArrowRight className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                    {path(c.target)}
                  </p>
                )}
                <p className="mt-1.5 [overflow-wrap:anywhere]">{c.reason}</p>
                {c.changedSince && <p className="mt-1 font-medium text-amber-700 dark:text-amber-300">The plan changed after you {c.changedSince} this: please decide again.</p>}
              </button>
              {c.risk.red && (
                <div role="alert" className={cn("border-y border-rose-500 bg-rose-600 px-3 py-2 text-white", armed === c.key && "ring-2 ring-inset ring-white")}>
                  <p className="flex items-start gap-1.5 font-semibold">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    {decided ? "Careful: this page has something to lose." : armed === c.key ? "Click the card again to approve it anyway." : "This page has something to lose. Approving takes a second click."}
                  </p>
                  <p className="mt-0.5 [overflow-wrap:anywhere]">{c.risk.reasons.join(" ")}</p>
                </div>
              )}
              {c.warnings.length > 0 && (
                <p className="border-b bg-amber-100 px-3 py-2 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100">{c.warnings[0]} It can't be approved until the plan is fixed.</p>
              )}
              <div className="space-y-1.5 p-3 pt-2">
                <p className="text-muted-foreground">
                  {(() => {
                    const line = [
                    ev(c, "impressions", "d90") && `${ev(c, "impressions", "d90")} impr · ${ev(c, "clicks", "d90") ?? 0} clicks (90 days)`,
                    ev(c, "impressions", "lifetime") && `${ev(c, "impressions", "lifetime")} impr · ${ev(c, "clicks", "lifetime") ?? 0} clicks (lifetime)`,
                    typeof c.evidence.bestPosition === "number" && `best position ${c.evidence.bestPosition}`,
                    typeof (c.evidence.backlinks as Record<string, unknown> | undefined)?.referringDomains === "number" && `${(c.evidence.backlinks as Record<string, unknown>).referringDomains} referring domains`,
                  ]
                      .filter(Boolean)
                      .join(" · ");
                    return line ? `LinkMap's numbers: ${line}` : "No numbers sent with this one.";
                  })()}
                </p>
                {c.inlinksToFix.length > 0 && (
                  <details>
                    <summary className="cursor-pointer font-medium">{c.inlinksToFix.length} link{c.inlinksToFix.length === 1 ? "" : "s"} to change</summary>
                    <ul className="mt-1 space-y-1">
                      {(first.length === c.inlinksToFix.length ? first : c.inlinksToFix).map((l, i) => (
                        <li key={i} className="[overflow-wrap:anywhere]">
                          on <span className="font-mono">{path(l.from)}</span>: “{l.anchor}” → <span className="font-mono">{path(l.newTarget)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {c.observation && (
                  <p className={cn(c.observation.warning ? "rounded bg-amber-100 p-2 font-medium text-amber-950 dark:bg-amber-500/20 dark:text-amber-100" : "text-muted-foreground", c.observation.state === "live" && "font-medium text-emerald-700 dark:text-emerald-300")}>
                    {c.observation.warning
                      ? `LinkMap's crawl on ${new Date(c.observation.crawledAt).toLocaleDateString()} no longer sees this change (it did before). Nothing was reopened: please check the page.`
                      : c.observation.state === "live"
                        ? `LinkMap's crawl saw the links changed (${new Date(c.observation.crawledAt).toLocaleDateString()}).`
                        : `LinkMap's last crawl (${new Date(c.observation.crawledAt).toLocaleDateString()}): ${({ partial: "some of the links are changed", not_yet: "not changed yet", cannot_check: "couldn't check the page", reverted: "the change isn't there" } as Record<string, string>)[c.observation.state] ?? c.observation.state}.`}
                  </p>
                )}
                {c.verification && (
                  <p className={cn("font-medium", c.verification.verdict === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                    Redirect check: {VERDICT[c.verification.verdict] ?? c.verification.verdict}
                    {c.verification.verdict !== "ok" && <span className="font-normal"> — {c.verification.detail}</span>}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {cards.length === 0 && on && <p className="text-xs text-muted-foreground">No plan yet. Press “Plan these pages…” and LinkMap will decide, for each page, whether it stays, is improved, merged, or deleted with a 301.</p>}
    </section>
  );
}
