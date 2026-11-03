// ---------------------------------------------------------------------------
// Imports → Backlinks: every way links come in, in one place.
//
//   whose:  this client, or one of its competitors (kept apart, for Backlinks → Compare)
//   how:    export files (Ahrefs, Semrush, Mangools; Search Console for the client),
//           or a fetch through an API (DataForSEO, Ahrefs, Semrush; Mangools for competitors) with a saved key.
//
// A fetch shows its cost first (Estimate), spends on the second click, inside
// the server's daily limit, and says how many it got of how many exist.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Link2, Upload } from "lucide-react";
import { db } from "@/lib/db";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { BoughtNotSavedError, importOwnFromApi, ownFetchEstimate, saveFetchedOwn, type ApiFetchResult, type ApiSource } from "@/lib/backlinks/apiImport";
import { pullEstimate, pullNow, pullSources, type PullSource } from "@/lib/market/backlinks";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Chip } from "@/components/ui/chip";
import { ICON } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools" };
/** Mangools runs in the background and pulls a competitor's links (one request every 11 seconds): a client's own links come from a LinkMiner export. */
const COMPETITORS_ONLY: PullSource[] = ["mangools"];
const ROWS = [250, 1000, 2500, 5000, 10000, 20000];
/** One paid pull of a competitor per API per day (the server refuses a second: marketApi PULL_EVERY_MS). */
const PULL_EVERY_MS = 24 * 3_600_000;
const TOOLS = ["ahrefs", "semrush", "mangools", "dataforseo"] as const;
const TOOL_LABEL: Record<string, string> = { ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools", dataforseo: "DataForSEO", gsc: "Search Console" };

/** What is already in RankLens for the client or a competitor, one line per tool: its newest import (date, rows, file or API). */
interface Had {
  tool: string;
  at: number;
  asOf: string | null;
  rows: number;
  api: boolean;
}
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const hoursWords = (ms: number) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`);

function useHad(projectId: string, competitor: string | null, tick: number): Had[] | null {
  const own = useLiveQuery(() => db.backlinkImport.where("projectId").equals(competitor ? "" : projectId).toArray(), [projectId, competitor, tick]);
  const [comp, setComp] = React.useState<Had[] | null>(null);
  React.useEffect(() => {
    if (!competitor) return setComp(null);
    let live = true;
    setComp(null);
    fetch(`/api/market/backlinks/imports?client=${encodeURIComponent(projectId)}&competitor=${encodeURIComponent(competitor)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { imports?: { tool: string; at: number; asOf: string | null; rows: number; source: string }[] }) => live && setComp((b.imports ?? []).map((i) => ({ tool: i.tool, at: i.at, asOf: i.asOf, rows: i.rows, api: i.source === "api" }))))
      .catch(() => live && setComp([]));
    return () => {
      live = false;
    };
  }, [projectId, competitor, tick]);
  if (competitor) return comp;
  return own ? own.map((i) => ({ tool: i.tool, at: i.importedAt, asOf: i.asOf, rows: i.rowCount, api: !i.fileName })) : null;
}

/** "Ahrefs ✓ 29 Oct · 1,451" … "Mangools — not yet": what the client or competitor already has, so nobody goes back to the Competitors page to check. */
function HadStrip({ had, competitor }: { had: Had[] | null; competitor: string | null }) {
  if (!had) return <p className="text-xs text-muted-foreground">Reading what is already in RankLens…</p>;
  const tools = competitor ? [...TOOLS] : [...TOOLS, "gsc"];
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">Already in RankLens for {competitor ?? "this client"}</p>
      <div className="flex flex-wrap gap-1.5">
        {tools.map((t) => {
          const newest = had.filter((h) => h.tool === t).sort((a, b) => b.at - a.at)[0];
          return (
            <Chip key={t} variant={newest ? "good" : "neutral"} title={newest ? `Newest: ${day(newest.at)}, ${fmtInt(newest.rows)} rows, ${newest.api ? "through the API" : "from a file"}${newest.asOf ? `; links as of ${newest.asOf}` : ""}` : "Nothing from this tool yet"}>
              {TOOL_LABEL[t] ?? t} {newest ? `✓ ${day(newest.at)} · ${fmtInt(newest.rows)}` : "· not yet"}
            </Chip>
          );
        })}
      </div>
    </div>
  );
}

/** `initialWhose`: "client" or a competitor's domain to start on (the Backlinks page opens it for the competitor on screen). `bare`: no card frame (inside a side panel). */
export function BacklinkImports({ projectId, initialWhose = "client", bare = false }: { projectId: string; initialWhose?: string; bare?: boolean }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const own = project ? projectDomain(project) : undefined;
  const [whose, setWhose] = React.useState(initialWhose);
  React.useEffect(() => setWhose(initialWhose), [initialWhose]);
  const [other, setOther] = React.useState("");
  const [dialog, setDialog] = React.useState(false);
  const [sources, setSources] = React.useState<Record<PullSource, boolean> | null>(null);
  const [source, setSource] = React.useState<PullSource>("dataforseo");
  const [limit, setLimit] = React.useState(1000);
  const [perDomain, setPerDomain] = React.useState(false);
  const [estimate, setEstimate] = React.useState<{ label: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  // Own links that were fetched and paid for but not saved in this browser: kept here so saving can be tried again at no cost (lost on a page reload).
  const [unsaved, setUnsaved] = React.useState<{ target: string; source: ApiSource; fetched: ApiFetchResult } | null>(null);

  const competitor = whose === "client" ? null : whose === "__other__" ? normalizeDomain(other) ?? null : whose;
  const target = competitor ?? own ?? null;
  // Read again after a fetch or an upload, so the strip says what just came in.
  const [tick, setTick] = React.useState(0);
  const had = useHad(projectId, competitor, tick);
  // This competitor already pulled from this API within a day: the price button waits (the server refuses it anyway).
  const pulledToday = competitor ? (had ?? []).filter((h) => h.api && h.tool === source && Date.now() - h.at < PULL_EVERY_MS).sort((a, b) => b.at - a.at)[0] ?? null : null;

  React.useEffect(() => {
    void pullSources().then(setSources, () => setSources(null));
  }, [dialog]);
  React.useEffect(() => {
    setEstimate(null);
    setNote(null);
  }, [whose, other, source, limit, perDomain, projectId]);
  React.useEffect(() => {
    if (sources && (!sources[source] || (!competitor && COMPETITORS_ONLY.includes(source)))) {
      const first = (Object.keys(SOURCE_LABEL) as PullSource[]).find((s) => sources[s] && (competitor || !COMPETITORS_ONLY.includes(s)));
      if (first) setSource(first);
    }
  }, [sources, source, competitor]);

  // The price is free to look up; it is shown on the paid button, which asks once more before anything is spent.
  async function seePrice() {
    if (!target) return;
    setNote(null);
    setBusy(true);
    try {
      setEstimate(competitor ? await pullEstimate(projectId, competitor, source, perDomain, limit) : await ownFetchEstimate(target, source as ApiSource, perDomain, limit));
    } catch (e) {
      setNote({ ok: false, text: `Couldn't work out the price. ${e instanceof Error ? e.message : ""}`.trim() });
    } finally {
      setBusy(false);
    }
  }

  async function fetchLinks() {
    if (!target) return;
    setNote(null);
    setBusy(true);
    try {
      setEstimate(null);
      if (competitor) {
        const r = await pullNow(projectId, competitor, source, perDomain, limit, (pr) => setProgress(`Pulling in the background: page ${fmtInt(Math.min(pr.pages + 1, pr.expectedPages))} of up to ${fmtInt(pr.expectedPages)}, ${fmtInt(pr.rows)} links so far. It can take a few minutes.`));
        if (!r.ok) setNote({ ok: false, text: `Not fetched: ${r.stopped ?? r.message ?? "refused"}.` });
        else {
          if (project && !(project.competitorDomains ?? []).includes(competitor)) await db.project.update(project.id, { competitorDomains: [...(project.competitorDomains ?? []), competitor], updatedAt: Date.now() });
          setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "referring domains" : "links"} for ${competitor} from ${SOURCE_LABEL[source]}${totalText(r)}${spentText(r.spent)}. See Backlinks → Compare.${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}${r.keptAsPartial && r.message ? ` Not made current: ${r.message}` : ""}` });
        }
      } else {
        const { fetched, summary } = await importOwnFromApi(projectId, target, source as ApiSource, perDomain, limit);
        if (!summary) setNote({ ok: false, text: fetched.stopped ? `Not fetched: ${fetched.stopped}.` : `${SOURCE_LABEL[source]} found no links for ${target}.` });
        else setNote({ ok: true, text: `${fmtInt(fetched.rows.length)} ${fetched.report === "refdomains" ? "referring domains" : "links"} from ${SOURCE_LABEL[source]}${totalText(fetched)}${spentText(fetched.spent)}, imported for ${target}: now ${fmtInt(summary.uniqueLinks)} links from ${fmtInt(summary.refDomains)} referring domains across every source.${fetched.stopped ? ` Stopped early: ${fetched.stopped}.` : ""}` });
      }
    } catch (e) {
      // The money is spent: say so, and keep the rows for a free retry of the save, never "Not fetched" (which invites paying again).
      if (e instanceof BoughtNotSavedError) {
        setUnsaved({ target: e.target, source: e.source, fetched: e.fetched });
        setNote({ ok: false, text: `Bought but not saved. ${e.message} Press "Save again" (it costs nothing); don't fetch again.` });
      } else setNote({ ok: false, text: `Not fetched. ${e instanceof Error ? e.message : ""}`.trim() });
    } finally {
      setBusy(false);
      setProgress(null);
      setTick((n) => n + 1);
    }
  }

  async function saveAgain() {
    if (!unsaved) return;
    setNote(null);
    setBusy(true);
    try {
      const summary = await saveFetchedOwn(projectId, unsaved.target, unsaved.source, unsaved.fetched);
      setNote({ ok: true, text: `${fmtInt(unsaved.fetched.rows.length)} links saved for ${unsaved.target}${summary ? `: now ${fmtInt(summary.uniqueLinks)} links from ${fmtInt(summary.refDomains)} referring domains across every source` : ""}. Nothing more was charged.` });
      setUnsaved(null);
    } catch (e) {
      setNote({ ok: false, text: `Still not saved: ${e instanceof Error ? e.message : String(e)}. The links are still held here: try again, or reload to start over (a reload loses them and they would have to be bought again).` });
    } finally {
      setBusy(false);
      setTick((n) => n + 1);
    }
  }

  const keyMissing = sources ? !sources[source] : false;

  return (
    <Card className={bare ? "space-y-4 border-0 p-0 shadow-none" : "space-y-4 p-4"} aria-label="Backlinks">
      <div className="flex items-start gap-2">
        <Link2 className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Backlinks</h3>
          <p className="text-xs text-muted-foreground">Upload exports from Ahrefs, Semrush or Mangools, or fetch through an API with a saved key. For this client, or for a competitor (kept apart, compared in Backlinks → Compare).</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Whose links">
          <Select value={whose} onChange={(e) => setWhose(e.target.value)} className="w-full">
            <option value="client">This client{own ? ` (${own})` : ""}</option>
            {[...new Set([...(project?.competitorDomains ?? []), ...(initialWhose !== "client" && initialWhose !== "__other__" ? [initialWhose] : [])])].map((d) => (
              <option key={d} value={d}>
                Competitor: {d}
              </option>
            ))}
            <option value="__other__">Another competitor…</option>
          </Select>
        </Field>
        {whose === "__other__" && (
          <Field label="Competitor's domain">
            <Input value={other} onChange={(e) => setOther(e.target.value)} placeholder="their domain, e.g. rival.com" />
          </Field>
        )}
      </div>
      {(competitor || whose === "client") && <HadStrip had={had} competitor={competitor} />}

      <div className="space-y-2 border-t pt-4">
        <h4 className="text-sm font-medium">Export files</h4>
        <p className="text-xs text-muted-foreground">CSV, Excel or ZIP from Ahrefs, Semrush or Mangools{competitor ? "" : ", or Search Console's Links report"}. Several at once.</p>
        <Button variant="outline" onClick={() => setDialog(true)} disabled={!competitor && whose !== "client"}>
          <Upload /> Upload files
        </Button>
      </div>

      <div className="space-y-3 border-t pt-4">
        <h4 className="text-sm font-medium">Fetch through an API</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="API">
            <Select value={source} onChange={(e) => setSource(e.target.value as ApiSource)} className="w-full">
              {(Object.keys(SOURCE_LABEL) as PullSource[]).filter((s) => competitor || !COMPETITORS_ONLY.includes(s)).map((s) => (
                <option key={s} value={s} disabled={sources ? !sources[s] : false}>
                  {SOURCE_LABEL[s]}
                  {s === "mangools" ? " (backlink rows from your plan, no dollars)" : ""}
                  {sources && !sources[s] ? " (no key yet)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Rows">
            <Select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="w-full">
              {ROWS.map((n) => (
                <option key={n} value={n}>
                  up to {fmtInt(n)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <CheckRow checked={perDomain} onChange={setPerDomain} label="One link per referring domain" />
        <div className="flex flex-wrap items-center gap-2">
          {pulledToday ? (
            <span className="text-xs text-muted-foreground">
              Pulled from {SOURCE_LABEL[source]} {hoursWords(Date.now() - pulledToday.at)} ago ({fmtInt(pulledToday.rows)} links). Once a day: the next pull opens in {hoursWords(pulledToday.at + PULL_EVERY_MS - Date.now())}.
            </span>
          ) : estimate ? (
            <ConfirmCost label="Fetch" cost={estimate.label} busy={busy} disabled={!target || keyMissing} onConfirm={fetchLinks} />
          ) : (
            <Button variant="outline" onClick={() => void seePrice()} disabled={busy || !target || keyMissing}>
              {busy ? "Working out the price…" : `See the price for ${target ?? "…"}`}
            </Button>
          )}
          {keyMissing && <span className="text-xs text-muted-foreground">Add a {SOURCE_LABEL[source]} key first: Imports → Keys and tokens → API connections.</span>}
        </div>
      </div>
      {busy && progress && <p className="text-xs text-muted-foreground">{progress}</p>}
      {note && <Note tone={note.ok ? "good" : "bad"}>{note.text}</Note>}
      {unsaved && !busy && (
        <Button variant="outline" onClick={() => void saveAgain()}>
          Save again (no cost): {fmtInt(unsaved.fetched.rows.length)} links for {unsaved.target}
        </Button>
      )}

      <ImportBacklinksDialog open={dialog} onOpenChange={(v) => (setDialog(v), !v && setTick((n) => n + 1))} projectId={projectId} initialOwner={competitor ?? "client"} />
    </Card>
  );
}

function totalText(r: { total?: number | null; pageCap?: number | null }) {
  if (r.total != null) return ` (of ${fmtInt(r.total)} it knows about)`;
  return r.pageCap ? ` (${fmtInt(r.pageCap)} a request on this plan, fetched page by page)` : "";
}
function spentText(s?: { dataforseoUsd?: number | null; ahrefsUnits?: number | null; semrushUnits?: number | null; mangoolsRows?: number | null }) {
  if (!s) return "";
  if (s.dataforseoUsd != null) return `, ${fmtMoney(s.dataforseoUsd)}`;
  if (s.ahrefsUnits != null) return `, ${fmtInt(s.ahrefsUnits)} Ahrefs units`;
  if (s.semrushUnits != null) return `, ${fmtInt(s.semrushUnits)} Semrush units`;
  if (s.mangoolsRows != null) return `, ${fmtInt(s.mangoolsRows)} Mangools backlink rows`;
  return "";
}
