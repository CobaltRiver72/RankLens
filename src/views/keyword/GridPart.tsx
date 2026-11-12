// Map grid for this keyword: its latest scan (the grid picture, the four numbers, the change since the scan before, who owns the map), with
// older scans to pick. Reads stored scans only: a new scan is bought on GMB → Map grid, which shows the price and asks twice.

import { noResultsHold, noResultsPageText, noResultsRetryText } from "@/lib/grid/noResults";
import * as React from "react";
import type { Project } from "@/lib/db";
import { PinMap } from "@/components/PinMap";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { StatGrid } from "@/components/ui/stat-card";
import { Reading } from "@/views/ai/parts";
import { Metric, gridMarkers } from "@/views/local/gridParts";
import { BAND_COLOR, deltaOf, sameGrid } from "@/lib/grid/metrics";
import { importLabel, scanLabel } from "@/lib/grid/import";
import type { GridScanRow } from "@/lib/grid/client";
import { confirmedHome } from "@/lib/serp/point";
import { MAP_H } from "@/lib/ui/sizes";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { useAppState } from "@/store/appState";
import { Part } from "./Part";
import { useGridScan, type KeywordReads } from "./useKeywordReads";

const scanWhen = (s: GridScanRow, all: readonly GridScanRow[]) => (all.some((o) => o.id !== s.id && fmtDate(o.startedAt) === fmtDate(s.startedAt)) ? fmtDateTime(s.startedAt) : fmtDate(s.startedAt));

export function GridPart({ project, query, reads }: { project: Project; query: string; reads: KeywordReads }) {
  const { setView } = useAppState();
  const home = confirmedHome(project);
  const finished = React.useMemo(() => (reads.grid.data ?? []).filter((s) => s.status === "done" || s.status === "partial"), [reads.grid.data]);
  const running = (reads.grid.data ?? []).find((s) => s.status === "running");
  // Google Maps lists no businesses for this keyword (the newest answer): a kept answer, said plainly instead of "not scanned yet".
  const noRes = noResultsHold(reads.grid.data ?? [], Date.now());
  const [sel, setSel] = React.useState("");
  React.useEffect(() => setSel((cur) => (cur && finished.some((s) => s.id === cur) ? cur : (finished[0]?.id ?? ""))), [finished]);
  const detail = useGridScan(project.id, sel || null);
  const d = detail.data;
  const prevOk = !!d?.previous && sameGrid(d.previous.scan, d.scan);
  const delta = d && prevOk ? deltaOf(d.previous!.metrics, d.metrics) : null;
  const markers = React.useMemo(() => gridMarkers(d, null, null, { size: d?.scan.size ?? 7, spacingMiles: d?.scan.spacingMiles ?? 1 }), [d]);
  const open = (
    <Button size="sm" variant="outline" onClick={() => setView("local", { tab: "grid", search: query })} title="GMB → Map grid shows the price of a scan and asks twice">
      Open Map grid
    </Button>
  );
  const pin = (
    <Button size="sm" variant="outline" onClick={() => setView("client")}>
      Client → Location
    </Button>
  );
  const emptyLine = !home
    ? { text: "Confirm the shop's pin first: the grid is centered on it.", action: pin }
    : !finished.length
      ? { text: running ? "A scan of this keyword is running." : noRes ? `${noResultsPageText(noRes.at)} ${noResultsRetryText(noRes.at)}` : "Not scanned yet: a scan costs a few cents and is started on GMB → Map grid.", action: open }
      : null;
  return (
    <Part id="grid" title="Map grid" description="Where the shop ranks on Google Maps from points around it, for this keyword." what="the stored map grid scans" reads={[reads.grid]} actions={open} empty={emptyLine}>
      {home && finished.length > 0 && (
        <>
          {noRes && !running && <Note tone="info">{noResultsPageText(noRes.at)} {noResultsRetryText(noRes.at)} The scan below is the last one that did find businesses.</Note>}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Scan">
              <Select value={sel} onChange={(e) => setSel(e.target.value)}>
                {finished.map((s) => (
                  <option key={s.id} value={s.id}>
                    {scanWhen(s, finished)}
                    {s.baseline ? " (baseline)" : ""} · {scanLabel(s)} · {s.metrics?.shareTop3 ?? "–"}% in the top 3
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {detail.error ? (
            <Note tone="bad" actions={<Button size="sm" variant="outline" onClick={detail.reload}>Try again</Button>}>
              Couldn't read that scan. Try again in a minute.
            </Note>
          ) : !d ? (
            <Reading what="the scan" />
          ) : (
            <>
              {d.scan.imported && (
                <Note tone="info">
                  Imported from {importLabel(d.scan).split(" · ")[0]}, scanned {fmtDateTime(d.scan.startedAt)}. It is that tool's grid, read once, so it never counts in a RankLens change since the last scan.
                </Note>
              )}
              <StatGrid cols={4}>
                <Metric label="Average rank" value={d.metrics.avgRank != null ? String(d.metrics.avgRank) : "—"} hint="where it was found (1 is best)" delta={delta?.avgRank} good="lower" />
                <Metric label="Average total rank" value={d.metrics.avgTotalRank != null ? String(d.metrics.avgTotalRank) : "—"} hint={`not found counts as ${(d.scan.depth ?? 20) + 1}`} delta={delta?.avgTotalRank} good="lower" />
                <Metric label="Share of top 3" value={d.metrics.shareTop3 != null ? `${d.metrics.shareTop3}%` : "—"} hint="of the points, ranked 1–3" delta={delta?.shareTop3} good="higher" unit=" pts" />
                <Metric label="Found at" value={d.metrics.foundAt != null ? `${d.metrics.foundAt}%` : "—"} hint={`of the points, in the top ${d.scan.depth ?? 20}`} delta={delta?.foundAt} good="higher" unit=" pts" />
              </StatGrid>
              <PinMap center={d.scan.center} zoom={12} height={MAP_H.section} fitKey={d.scan.id} markers={markers} label={`Map grid for ${query}: your rank from each of ${d.points.length} points around the shop`} />
              <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
                {([[BAND_COLOR.top3, "1–3"], [BAND_COLOR.top10, "4–10"], [BAND_COLOR.top20, `11–${d.scan.depth ?? 20}`], [BAND_COLOR.none, `not in the top ${d.scan.depth ?? 20}`]] as const).map(([c, t]) => (
                  <li key={t} className="flex items-center gap-1">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: c }} />
                    {t}
                  </li>
                ))}
              </ul>
              {!d.scan.imported && d.leaders.length > 0 && (
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold">Who owns the map</h3>
                  <ol className="space-y-0.5 text-sm">
                    {d.leaders.slice(0, 5).map((l, i) => (
                      <li key={l.key} className="flex min-w-0 gap-2">
                        <span className="w-6 shrink-0 tabular-nums text-muted-foreground">{i + 1}.</span>
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{l.name}</span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{l.shareTop3 != null ? `${l.shareTop3}% of the points in the top 3` : ""}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {scanLabel(d.scan)} · scanned {fmtDateTime(d.scan.startedAt)}.{delta ? " The numbers show the change since the scan before." : prevOk ? "" : " No earlier scan of the same grid to compare with."}
              </p>
            </>
          )}
        </>
      )}
    </Part>
  );
}
