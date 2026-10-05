// ---------------------------------------------------------------------------
// Imports → Backlinks: every way links come in, in one place.
//
//   whose:  this client, or one of its competitors (kept apart, for Backlinks → Compare)
//   how:    export files (Ahrefs, Semrush, Mangools; Search Console for the client),
//           or a fetch through an API (DataForSEO, Ahrefs, Semrush) with a saved key.
//
// A fetch shows its cost first (Estimate), spends on the second click, inside
// the server's daily limit, and says how many it got of how many exist.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Link2, Loader2, Upload } from "lucide-react";
import { db } from "@/lib/db";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { importOwnFromApi, ownFetchEstimate, type ApiSource } from "@/lib/backlinks/apiImport";
import { pullEstimate, pullNow, pullSources } from "@/lib/market/backlinks";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";

const SOURCE_LABEL: Record<ApiSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush" };
const ROWS = [250, 1000, 2500, 5000, 10000, 20000];

export function BacklinkImports({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const own = project ? projectDomain(project) : undefined;
  const [whose, setWhose] = React.useState("client");
  const [other, setOther] = React.useState("");
  const [dialog, setDialog] = React.useState(false);
  const [sources, setSources] = React.useState<Record<ApiSource, boolean> | null>(null);
  const [source, setSource] = React.useState<ApiSource>("dataforseo");
  const [limit, setLimit] = React.useState(1000);
  const [perDomain, setPerDomain] = React.useState(false);
  const [estimate, setEstimate] = React.useState<{ label: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    void pullSources().then(setSources, () => setSources(null));
  }, [dialog]);
  React.useEffect(() => {
    setEstimate(null);
    setNote(null);
  }, [whose, other, source, limit, perDomain, projectId]);
  React.useEffect(() => {
    if (sources && !sources[source]) {
      const first = (Object.keys(SOURCE_LABEL) as ApiSource[]).find((s) => sources[s]);
      if (first) setSource(first);
    }
  }, [sources, source]);

  const competitor = whose === "client" ? null : whose === "__other__" ? normalizeDomain(other) ?? null : whose;
  const target = competitor ?? own ?? null;

  async function go() {
    if (!target) return;
    setNote(null);
    setBusy(true);
    try {
      if (!estimate) {
        setEstimate(competitor ? await pullEstimate(projectId, competitor, source, perDomain, limit) : await ownFetchEstimate(target, source, perDomain, limit));
        return;
      }
      setEstimate(null);
      if (competitor) {
        const r = await pullNow(projectId, competitor, source, perDomain, limit);
        if (!r.ok) setNote({ ok: false, text: `Not fetched: ${r.stopped ?? r.message ?? "refused"}.` });
        else {
          if (project && !(project.competitorDomains ?? []).includes(competitor)) await db.project.update(project.id, { competitorDomains: [...(project.competitorDomains ?? []), competitor], updatedAt: Date.now() });
          setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "referring domains" : "links"} for ${competitor} from ${SOURCE_LABEL[source]}${totalText(r)}${spentText(r.spent)}. See Backlinks → Compare.${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}` });
        }
      } else {
        const { fetched, summary } = await importOwnFromApi(projectId, target, source, perDomain, limit);
        if (!summary) setNote({ ok: false, text: fetched.stopped ? `Not fetched: ${fetched.stopped}.` : `${SOURCE_LABEL[source]} found no links for ${target}.` });
        else setNote({ ok: true, text: `${fmtInt(fetched.rows.length)} ${fetched.report === "refdomains" ? "referring domains" : "links"} from ${SOURCE_LABEL[source]}${totalText(fetched)}${spentText(fetched.spent)}, imported for ${target}: now ${fmtInt(summary.uniqueLinks)} links from ${fmtInt(summary.refDomains)} referring domains across every source.${fetched.stopped ? ` Stopped early: ${fetched.stopped}.` : ""}` });
      }
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Backlinks">
      <div className="flex items-start gap-2">
        <Link2 className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <div>
          <h2 className="text-sm font-semibold">Backlinks</h2>
          <p className="text-xs text-muted-foreground">Upload exports from Ahrefs, Semrush or Mangools, or fetch through an API with a saved key. For this client, or for a competitor (kept apart, compared in Backlinks → Compare).</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="bi-whose" className="font-medium">
          Whose links
        </label>
        <select id="bi-whose" value={whose} onChange={(e) => setWhose(e.target.value)} className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2">
          <option value="client">This client{own ? ` (${own})` : ""}</option>
          {(project?.competitorDomains ?? []).map((d) => (
            <option key={d} value={d}>
              Competitor: {d}
            </option>
          ))}
          <option value="__other__">Another competitor…</option>
        </select>
        {whose === "__other__" && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="their domain, e.g. rival.com" className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2" aria-label="Competitor domain" />}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-2 rounded-md border bg-background p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Export files</h3>
          <p className="text-xs text-muted-foreground">CSV, Excel or ZIP from Ahrefs, Semrush or Mangools{competitor ? "" : ", or Search Console's Links report"}. Several at once.</p>
          <Button size="sm" variant="outline" onClick={() => setDialog(true)} disabled={!competitor && whose !== "client"}>
            <Upload className="mr-1 h-3.5 w-3.5" /> Upload files
          </Button>
        </div>

        <div className="min-w-0 space-y-2 rounded-md border bg-background p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fetch through an API</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select value={source} onChange={(e) => setSource(e.target.value as ApiSource)} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2" aria-label="API">
              {(Object.keys(SOURCE_LABEL) as ApiSource[]).map((s) => (
                <option key={s} value={s} disabled={sources ? !sources[s] : false}>
                  {SOURCE_LABEL[s]}
                  {sources && !sources[s] ? " (no key yet)" : ""}
                </option>
              ))}
            </select>
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2" aria-label="Rows">
              {ROWS.map((n) => (
                <option key={n} value={n}>
                  up to {fmtInt(n)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              <input type="checkbox" className="h-4 w-4" checked={perDomain} onChange={(e) => setPerDomain(e.target.checked)} />
              one per referring domain
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={estimate ? "default" : "outline"} className="h-auto min-h-8 max-w-full whitespace-normal text-left" onClick={() => void go()} disabled={busy || !target || (sources ? !sources[source] : false)}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {estimate ? `Yes, fetch (${estimate.label})` : `Estimate for ${target ?? "…"}`}
            </Button>
            {estimate && (
              <Button size="sm" variant="ghost" onClick={() => setEstimate(null)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      </div>
      {note && <p className={cn("text-xs", note.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600")}>{note.text}</p>}

      <ImportBacklinksDialog open={dialog} onOpenChange={setDialog} projectId={projectId} initialOwner={competitor ?? "client"} />
    </section>
  );
}

function totalText(r: { total?: number | null; pageCap?: number | null }) {
  if (r.total != null) return ` (of ${fmtInt(r.total)} it knows about)`;
  return r.pageCap ? ` (${fmtInt(r.pageCap)} a request on this plan, fetched page by page)` : "";
}
function spentText(s?: { dataforseoUsd?: number | null; ahrefsUnits?: number | null; semrushUnits?: number | null }) {
  if (!s) return "";
  if (s.dataforseoUsd != null) return `, $${s.dataforseoUsd.toFixed(3)}`;
  if (s.ahrefsUnits != null) return `, ${fmtInt(s.ahrefsUnits)} Ahrefs units`;
  if (s.semrushUnits != null) return `, ${fmtInt(s.semrushUnits)} Semrush units`;
  return "";
}
