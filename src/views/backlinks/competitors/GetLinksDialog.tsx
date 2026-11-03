// ---------------------------------------------------------------------------
// Backlinks → Competitors → Get links: pull one competitor's links from an API now (docs/BACKLINKS-PLAN.md §2.B; moved out of Compare).
//
// The price is looked up (free, nothing is called at the provider) whenever the choice changes, and is on the button that spends it; the
// button asks once more before it spends, inside the server's daily ceiling. A source with no key on the server is listed and disabled.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { pullEstimate, pullNow, pullRefusal, pullSources, type PullEstimate, type PullSource } from "@/lib/market/backlinks";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { SOURCE_IDS, SOURCE_LABEL, SOURCE_PRICE, said } from "./shared";

const ROWS = [250, 1000, 2500, 5000, 10000, 20000];

/** The price in a few words, for the button that spends it (the long wording stays on the Price line above it). */
const shortCost = (e: PullEstimate) =>
  e.dataforseoUsd != null ? `up to ${fmtMoney(e.dataforseoUsd)}` : e.ahrefsUnits != null ? `about ${fmtInt(e.ahrefsUnits)} Ahrefs units` : e.semrushUnits != null ? `${fmtInt(e.semrushUnits)} Semrush units` : e.mangoolsRows != null ? `${fmtInt(e.mangoolsRows)} Mangools rows, no dollars` : e.label;

export function GetLinksDialog({ open, onOpenChange, projectId, competitors, initialCompetitor, initialSource, onPulled }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; competitors: string[]; initialCompetitor?: string; /** The tool the dialog opens on (the coverage grid's Pull); else DataForSEO. */ initialSource?: PullSource; onPulled: () => void }) {
  const [sources, setSources] = React.useState<Record<PullSource, boolean> | null>(null);
  const [competitor, setCompetitor] = React.useState(initialCompetitor ?? competitors[0] ?? "");
  const [source, setSource] = React.useState<PullSource>("dataforseo");
  const [perDomain, setPerDomain] = React.useState(false);
  const [limit, setLimit] = React.useState(1000);
  const [estimate, setEstimate] = React.useState<{ key: string; value: PullEstimate } | null>(null);
  const [pricing, setPricing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string; detail?: string } | null>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    void pullSources().then(
      (v) => live && setSources(v),
      () => live && setSources(null),
    );
    return () => {
      live = false;
    };
  }, [open]);
  React.useEffect(() => {
    if (open && initialSource) setSource(initialSource);
  }, [open, initialSource]);
  // The competitor the dialog opens on: the one it was opened for, else the first of the list.
  React.useEffect(() => {
    if (open) setCompetitor((c) => initialCompetitor && competitors.includes(initialCompetitor) ? initialCompetitor : c && competitors.includes(c) ? c : (competitors[0] ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCompetitor, competitors.join("|")]);

  const key = `${competitor}|${source}|${perDomain}|${limit}`;
  const unavailable = sources ? !sources[source] : false;
  // The price, looked up when the choice changes (it is free): the first thing the dialog says about a pull.
  React.useEffect(() => {
    if (!open || !competitor || unavailable) return;
    let live = true;
    setPricing(true);
    const t = setTimeout(() => {
      pullEstimate(projectId, competitor, source, perDomain, limit).then(
        (v) => live && (setEstimate({ key, value: v }), setPricing(false)),
        (e) => {
          if (!live) return;
          const s = said("Couldn't work out the price. Try again in a minute.", e);
          setNote({ ok: false, text: s.text, detail: s.detail });
          setPricing(false);
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, unavailable, projectId]);
  const price = estimate?.key === key ? estimate.value : null;
  // One paid pull per competitor and API a day: said before the button, which is then off (the server would answer 429).
  const locked = price?.pulledToday ?? null;
  const running = !!price?.pullRunning;

  async function pull() {
    setNote(null);
    setBusy(true);
    try {
      const r = await pullNow(projectId, competitor, source, perDomain, limit, (pr) => alive.current && setProgress(`Getting links in the background: page ${fmtInt(Math.min(pr.pages + 1, pr.expectedPages))} of up to ${fmtInt(pr.expectedPages)}, ${fmtInt(pr.rows)} links so far. It can take a few minutes (Mangools allows one request every 11 seconds).`));
      if (!alive.current) return;
      const refused = pullRefusal(r);
      if (refused) {
        setNote({ ok: false, text: refused.text, detail: refused.detail });
        // The lock the server just answered with: the button goes off without waiting for the next price lookup.
        if (r.code === "pulled-today" && price) setEstimate({ key, value: { ...price, pulledToday: { lastPulledAt: "", rows: 0, nextPullAt: r.nextPullAt ?? "", message: refused.text } } });
        if (r.code === "pull-running" && price) setEstimate({ key, value: { ...price, pullRunning: true } });
      } else {
        const spent = r.spent?.dataforseoUsd != null ? fmtMoney(r.spent.dataforseoUsd) : r.spent?.ahrefsUnits != null ? `${r.spent.ahrefsUnits} Ahrefs units` : r.spent?.semrushUnits != null ? `${r.spent.semrushUnits} Semrush units` : r.spent?.mangoolsRows != null ? `${fmtInt(r.spent.mangoolsRows)} Mangools backlink rows` : "cost not reported";
        const of = r.total != null ? ` of ${fmtInt(r.total)} it knows about` : r.pageCap ? `, ${fmtInt(r.pageCap)} a request on this plan, fetched page by page` : "";
        setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "linking sites" : "links"} from ${SOURCE_LABEL[source]} for ${competitor} (${spent}${of}).${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}${r.keptAsPartial && r.message ? ` Not made current: ${r.message}` : ""}` });
        onPulled();
      }
    } catch (e) {
      const s = said("The pull failed. Try again in a minute.", e);
      if (alive.current) setNote({ ok: false, text: s.text, detail: s.detail });
    } finally {
      if (alive.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Get links</DialogTitle>
          <DialogDescription>Pull one competitor's backlinks from an API now. The price shows before anything is spent.</DialogDescription>
        </DialogHeader>
        {!competitors.length ? (
          <p className="text-sm text-muted-foreground">Choose competitors first (SERP Tracker → a keyword's Competitors), or import a competitor's export with Import backlinks.</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Competitor">
                <Select value={competitor} onChange={(e) => setCompetitor(e.target.value)} className="w-full">
                  {competitors.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Pull from" className="sm:col-span-2" help={sources && !sources[source] ? "No key yet: add it in Imports → Keys and tokens → API connections." : undefined}>
                <Select value={source} onChange={(e) => setSource(e.target.value as PullSource)} className="w-full">
                  {SOURCE_IDS.map((s) => (
                    <option key={s} value={s} disabled={sources ? !sources[s] : false}>
                      {SOURCE_PRICE[s]} · {SOURCE_LABEL[s]}
                      {sources && !sources[s] ? " (no key yet)" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="How many rows">
                <Select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="w-full">
                  {ROWS.map((n) => (
                    <option key={n} value={n}>
                      up to {fmtInt(n)} rows
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end pb-2">
                <CheckRow checked={perDomain} onChange={setPerDomain} label="One per linking site" />
              </div>
            </div>
            <p className="text-sm" aria-live="polite">
              <span className="text-muted-foreground">Price: </span>
              {unavailable ? <span className="text-muted-foreground">no key for {SOURCE_LABEL[source]} yet</span> : price ? <span className="font-medium">{price.label}</span> : <span className="text-muted-foreground">{pricing ? "working it out…" : "—"}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <ConfirmCost label="Get links" cost={price ? shortCost(price) : undefined} busy={busy} disabled={!competitor || unavailable || !price || pricing || !!locked || running} onConfirm={() => pull()} />
              {pricing && !unavailable && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> working out the price
                </span>
              )}
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
                Close
              </Button>
            </div>
            {locked && !busy && <Note tone="info">{locked.message}</Note>}
            {running && !locked && !busy && <Note tone="info">A pull of {competitor} from {SOURCE_LABEL[source]} is already running on the server. Its links appear in Compare when it finishes.</Note>}
            {busy && progress && <p className="text-xs text-muted-foreground">{progress}</p>}
            {note && (
              <Note tone={note.ok ? "good" : "bad"}>
                <span title={note.detail}>{note.text}</span>
              </Note>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
