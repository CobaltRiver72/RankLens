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
import { importOwnFromApi, ownFetchEstimate, type ApiSource } from "@/lib/backlinks/apiImport";
import { pullEstimate, pullNow, pullSources, type PullSource } from "@/lib/market/backlinks";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { ICON } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools" };
/** Mangools runs in the background and pulls a competitor's links (one request every 11 seconds): a client's own links come from a LinkMiner export. */
const COMPETITORS_ONLY: PullSource[] = ["mangools"];
const ROWS = [250, 1000, 2500, 5000, 10000, 20000];

export function BacklinkImports({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const own = project ? projectDomain(project) : undefined;
  const [whose, setWhose] = React.useState("client");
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

  const competitor = whose === "client" ? null : whose === "__other__" ? normalizeDomain(other) ?? null : whose;
  const target = competitor ?? own ?? null;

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
          setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "referring domains" : "links"} for ${competitor} from ${SOURCE_LABEL[source]}${totalText(r)}${spentText(r.spent)}. See Backlinks → Compare.${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}` });
        }
      } else {
        const { fetched, summary } = await importOwnFromApi(projectId, target, source as ApiSource, perDomain, limit);
        if (!summary) setNote({ ok: false, text: fetched.stopped ? `Not fetched: ${fetched.stopped}.` : `${SOURCE_LABEL[source]} found no links for ${target}.` });
        else setNote({ ok: true, text: `${fmtInt(fetched.rows.length)} ${fetched.report === "refdomains" ? "referring domains" : "links"} from ${SOURCE_LABEL[source]}${totalText(fetched)}${spentText(fetched.spent)}, imported for ${target}: now ${fmtInt(summary.uniqueLinks)} links from ${fmtInt(summary.refDomains)} referring domains across every source.${fetched.stopped ? ` Stopped early: ${fetched.stopped}.` : ""}` });
      }
    } catch (e) {
      setNote({ ok: false, text: `Not fetched. ${e instanceof Error ? e.message : ""}`.trim() });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const keyMissing = sources ? !sources[source] : false;

  return (
    <Card className="space-y-4 p-4" aria-label="Backlinks">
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
            {(project?.competitorDomains ?? []).map((d) => (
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
          {estimate ? (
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

      <ImportBacklinksDialog open={dialog} onOpenChange={setDialog} projectId={projectId} initialOwner={competitor ?? "client"} />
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
