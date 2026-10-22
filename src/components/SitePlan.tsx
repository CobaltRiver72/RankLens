// Link Plan → LinkMap → Site plan (docs/LINKMAP-API-CONTRACT.md §10): LinkMap's plan for which pages to keep, improve, merge or delete with a 301.
//
// One row per page, not a table. Green = approve, red = reject; click to flip. Nothing is applied until the owner clicks, and nothing is ever applied
// to a site: an approved page becomes ONE Work Plan item ("301 <page> → <target>, and change these links"). A page with clicks or backlinks to lose
// (RankLens's own check) carries a red warning and needs a second click to approve. "Copy redirect list" gives `from → to` per approved 301;
// "Verify redirects" traces each one once it's live (free, plain HTTP).
import { assertWorkUnlocked } from "@/lib/onboarding/lockCache";
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, ArrowRight, Check, ClipboardCopy, Loader2, X } from "lucide-react";
import { db } from "@/lib/db";
import { lmRequest, lmResults, lmSitePlan, lmVerifyRedirects, type SitePlanView } from "@/lib/linkmap/client";
import { NEEDS_TARGET, cardState, chainWarnings, decisionRow, workInputOf, workItemIdOf, type SitePlanCard } from "@/lib/siteplan/plan";
import { foldKey } from "@/lib/gsc/pageWindows";
import { buildWorkItem } from "@/lib/work/model";
import { monthKey, todayIso } from "@/lib/work/store";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";

const path = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? fmtInt(v) : null);
const ev = (c: SitePlanCard, k: string, w: string) => num(((c.evidence[k] as Record<string, unknown> | undefined) ?? {})[w]);

const ACTION: Record<string, { label: string; variant: "bad" | "warning" | "info" | "neutral" }> = {
  delete_301: { label: "Delete + 301", variant: "bad" },
  merge: { label: "Merge + 301", variant: "warning" },
  improve: { label: "Improve", variant: "info" },
  keep: { label: "Keep", variant: "neutral" },
};
/** How many pages show before "Show all": a client with 100 pages is not 100 rows at once. */
const FIRST_PAGES = 10;
/** Copy with a fallback for a page that may not use the clipboard (an insecure address). */
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = value;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}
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
  const [showAll, setShowAll] = React.useState(false);
  const rows = useLiveQuery(() => db.lmDecision.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];

  const load = React.useCallback(async () => {
    try {
      setView(await lmSitePlan(projectId));
      setError(null);
    } catch {
      setError("LinkMap's plan couldn't be read. Try again in a minute.");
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
    const input = workInputOf(c, changes);
    await assertWorkUnlocked(projectId, [input.kind]); // tracking first: a page edit is site work, a redirect is a fix
    const row = buildWorkItem({ ...input, projectId, status }, existing?.id ?? workItemIdOf(projectId, c.key), { now, today: todayIso(), month: monthKey(new Date()) });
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
      // These are RankLens's own plain sentences ("The work for this page is already done…"); anything else is a failed save.
      setError(e instanceof Error && e.message ? e.message : "That didn't save. Try again.");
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
    } catch {
      setError("LinkMap didn't take the request. Try again in a minute.");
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
    } catch {
      setError("The redirects couldn't be checked. Try again in a minute.");
    } finally {
      setBusy(null);
    }
  }

  const counts = cards.reduce<Record<string, number>>((n, c) => ({ ...n, [c.state]: (n[c.state] ?? 0) + (c.action === "keep" ? 0 : 1) }), {});
  const waiting = view?.pending.length ?? 0;
  const shown = showAll ? cards : cards.slice(0, FIRST_PAGES);
  if (!on && !cards.length) return null;
  return (
    <Section
      title="Site plan"
      description="Which pages to keep, improve, merge or delete with a 301. Click a page: green approves it, red rejects it."
      actions={
        on && (
          <Button size="sm" variant="outline" onClick={() => setAsk((a) => !a)} aria-expanded={ask}>
            Plan these pages…
          </Button>
        )
      }
    >
      {ask && (
        <Card className="space-y-3 p-4">
          <Field label="Pages (one address per line)">
            <Textarea value={pagesText} onChange={(e) => setPagesText(e.target.value)} rows={3} placeholder="https://client.com/area-we-serve/estero-fl/ceramic-coatings/" />
          </Field>
          <Field label="Or a pattern">
            <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="/area-we-serve/*/*/" />
          </Field>
          <Field label="Why (optional)">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Too many thin city pages" />
          </Field>
          <p className="text-xs text-muted-foreground">LinkMap does this on the Mac and posts the plan back. RankLens spends nothing, and nothing changes on the site.</p>
          <div className="flex items-center justify-end gap-2 border-t pt-3">
            <Button variant="ghost" onClick={() => setAsk(false)}>
              Cancel
            </Button>
            <Button onClick={() => void plan()} disabled={busy === "plan" || (!pagesText.trim() && !pattern.trim())}>
              {busy === "plan" && <Loader2 className="animate-spin" aria-hidden />}Ask LinkMap
            </Button>
          </div>
        </Card>
      )}
      {error && <Note tone="bad">{error}</Note>}
      {note && <Note tone="good">{note}</Note>}
      {waiting > 0 && <p className="text-xs text-muted-foreground">{waiting} plan{waiting === 1 ? " is" : "s are"} waiting for LinkMap (it runs when your Mac is on).</p>}
      {cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            {counts.pending ?? 0} to decide · {(counts.approved ?? 0) + (counts.done ?? 0) + (counts.verified ?? 0)} approved · {counts.rejected ?? 0} rejected
          </span>
          {lines.length > 0 && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await copyText(lines.join("\n"));
                  setNote(`Copied ${lines.length} redirect${lines.length === 1 ? "" : "s"}: one per line, from → to.`);
                }}
              >
                <ClipboardCopy aria-hidden />Copy redirect list ({lines.length})
              </Button>
              <Button size="sm" variant="outline" disabled={busy === "verify"} onClick={() => void verify()}>
                {busy === "verify" && <Loader2 className="animate-spin" aria-hidden />}Verify redirects
              </Button>
            </>
          )}
        </div>
      )}
      {cards.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-soft" aria-label="Pages in the plan">
          {shown.map((c) => {
            const a = ACTION[c.action];
            const decided = c.state === "approved" || c.state === "done" || c.state === "verified";
            const flippable = c.action !== "keep";
            const first = c.inlinksToFix.slice(0, 3);
            const numbers = [
              ev(c, "impressions", "d90") && `${ev(c, "impressions", "d90")} impr · ${ev(c, "clicks", "d90") ?? 0} clicks (90 days)`,
              ev(c, "impressions", "lifetime") && `${ev(c, "impressions", "lifetime")} impr · ${ev(c, "clicks", "lifetime") ?? 0} clicks (lifetime)`,
              typeof c.evidence.bestPosition === "number" && `best position ${c.evidence.bestPosition}`,
              typeof (c.evidence.backlinks as Record<string, unknown> | undefined)?.referringDomains === "number" && `${(c.evidence.backlinks as Record<string, unknown>).referringDomains} referring domains`,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={c.key} className={cn(decided && "bg-good-soft", c.state === "rejected" && "bg-bad-soft", c.action === "keep" && "opacity-80")}>
                {/* A div with a button role, not a <button>: a button cannot hold paragraphs. */}
                <div
                  role="button"
                  tabIndex={flippable ? 0 : -1}
                  aria-disabled={!flippable}
                  aria-pressed={decided}
                  aria-label={`${a.label}: ${path(c.url)}. ${decided ? "Approved. Click to reject." : c.state === "rejected" ? "Rejected. Click to approve." : "Click to approve."}`}
                  onClick={flippable ? () => void flip(c) : undefined}
                  onKeyDown={(e) => {
                    if (flippable && e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      void flip(c);
                    }
                  }}
                  className={cn("block w-full p-4 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", flippable && "cursor-pointer hover:bg-accent/50")}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip variant={a.variant}>{a.label}</Chip>
                    {decided && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-good">
                        <Check className={ICON.inline} aria-hidden />
                        {c.state === "verified" ? "Approved · verified live" : c.state === "done" ? "Approved · done" : "Approved"}
                      </span>
                    )}
                    {c.state === "rejected" && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-bad">
                        <X className={ICON.inline} aria-hidden />
                        Rejected
                      </span>
                    )}
                    {c.state === "pending" && flippable && <span className="text-xs text-muted-foreground">{c.risk.red ? (armed === c.key ? "Click again to approve it anyway" : "Click to approve (it asks twice)") : "Click to approve"}</span>}
                    {c.estimate && <span className="ml-auto text-[11px] text-muted-foreground">estimate</span>}
                  </div>
                  <p className="mt-2 font-mono text-xs font-medium [overflow-wrap:anywhere]">{path(c.url)}</p>
                  {c.target && NEEDS_TARGET.has(c.action) && (
                    <p className="mt-0.5 flex items-start gap-1 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      <ArrowRight className={cn(ICON.inline, "mt-0.5 shrink-0")} aria-hidden />
                      {path(c.target)}
                    </p>
                  )}
                  <p className="mt-2 [overflow-wrap:anywhere]">{c.reason}</p>
                  {c.changedSince && <p className="mt-1 text-xs font-medium text-warning">The plan changed after you {c.changedSince} this: please decide again.</p>}
                </div>
                {c.risk.red && (
                  <div className="px-4 pb-3">
                    <Note tone="bad">
                      <p className="flex items-start gap-1.5 font-medium">
                        <AlertTriangle className={cn(ICON.inline, "mt-0.5 shrink-0")} aria-hidden />
                        {decided ? "Careful: this page has something to lose." : armed === c.key ? "Click the page again to approve it anyway." : "This page has something to lose. Approving takes a second click."}
                      </p>
                      <p className="mt-0.5 text-xs">{c.risk.reasons.join(" ")}</p>
                    </Note>
                  </div>
                )}
                {c.warnings.length > 0 && (
                  <div className="px-4 pb-3">
                    <Note tone="warning">{c.warnings[0]} It can't be approved until the plan is fixed.</Note>
                  </div>
                )}
                <div className="space-y-2 px-4 pb-4 text-xs">
                  <p className="text-muted-foreground">{numbers ? `LinkMap's numbers: ${numbers}` : "No numbers sent with this one."}</p>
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
                  {c.observation &&
                    (c.observation.warning ? (
                      <Note tone="warning">{`LinkMap's crawl on ${fmtDate(c.observation.crawledAt)} no longer sees this change (it did before). Nothing was reopened: please check the page.`}</Note>
                    ) : (
                      <p className={cn(c.observation.state === "live" ? "font-medium text-good" : "text-muted-foreground")}>
                        {c.observation.state === "live"
                          ? `LinkMap's crawl saw the links changed (${fmtDate(c.observation.crawledAt)}).`
                          : `LinkMap's last crawl (${fmtDate(c.observation.crawledAt)}): ${({ partial: "some of the links are changed", not_yet: "not changed yet", cannot_check: "couldn't check the page", reverted: "the change isn't there" } as Record<string, string>)[c.observation.state] ?? c.observation.state}.`}
                      </p>
                    ))}
                  {c.verification && (
                    <p className={cn("font-medium", c.verification.verdict === "ok" ? "text-good" : "text-bad")}>
                      Redirect check: {VERDICT[c.verification.verdict] ?? c.verification.verdict}
                      {c.verification.verdict !== "ok" && <span className="font-normal"> — {c.verification.detail}</span>}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {cards.length > FIRST_PAGES && (
        <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer pages" : `Show all ${cards.length} pages`}
        </Button>
      )}
      {cards.length === 0 && on && <p className="text-xs text-muted-foreground">No plan yet. Press “Plan these pages…” and LinkMap will decide, for each page, whether it stays, is improved, merged, or deleted with a 301.</p>}
    </Section>
  );
}
