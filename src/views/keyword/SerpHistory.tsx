// The Google history of one keyword, in the Google part of the Keyword page: the paid SERP checks (DataForSEO) as a chart (computer and phone,
// "not in the top N" at the bottom, Maps optional), a list of every stored check to pick one from (newest to start), that check's results read
// the way "Google results now" reads the latest, and "Check again" for this keyword (price first, then the same background job as the SERP
// Tracker drawer's Check again). It reads the vault's serpCheck rows, the same ones SERP Explorer and the drawer's Checks tab show.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { checksSince } from "@/lib/market/client";
import { projectDomain } from "@/lib/projectDomain";
import { mapsIdentity } from "@/lib/rank/mapsPosition";
import { keywordDevices } from "@/lib/rank/schedule";
import { rosterKey } from "@/lib/rank/types";
import { failedChecks, currentSearches, historyOf, HIST_DEVICE_NAME, mapsPoints, previousCheck, type HistoryCheck } from "@/lib/keyword/serpHistory";
import { fmtDateTime } from "@/lib/ui/format";
import { CheckAgain } from "@/views/serp/CheckAgain";
import { DeviceBlock } from "./DeviceBlock";
import { googleOfCheck } from "./derive";
import { SerpHistoryChart } from "./SerpHistoryChart";
import { useRead } from "./useRead";

/** This keyword's stored checks (every casing it was typed in), newest read live: a check that lands is here at once. */
export function useKeywordChecks(projectId: string, query: string) {
  const key = rosterKey(query);
  return useLiveQuery(async () => {
    // The distinct keywords of the client come from the index alone (no check is read); only this keyword's checks are then loaded.
    const keys = (await db.serpCheck.where("[projectId+keyword]").between([projectId, ""], [projectId, "￿"]).uniqueKeys()) as unknown as [string, string][];
    const mine = keys.filter((k) => rosterKey(k[1]) === key);
    return mine.length ? db.serpCheck.where("[projectId+keyword]").anyOf(mine).toArray() : [];
  }, [projectId, key]);
}

// The position comes before the depth and the place, so a phone that cuts the line short still says where the client stood.
const optionText = (h: HistoryCheck) => `${fmtDateTime(h.at)} · ${HIST_DEVICE_NAME[h.device]} · ${h.position != null ? `#${h.position}` : h.snippet ? "snippet" : "not found"} · top ${h.depth} · ${h.place}`;

export function SerpHistory({ project, query, tracked, onChecked }: { project: Project; query: string; tracked: TrackedKeyword | null; onChecked: () => void }) {
  const own = projectDomain(project) ?? null;
  const rows = useKeywordChecks(project.id, query);
  const history = React.useMemo(() => historyOf(rows ?? [], query, own), [rows, query, own]);
  const failed = React.useMemo(() => failedChecks(rows ?? [], query), [rows, query]);
  const maps = useRead(() => checksSince(project.id, "maps", 3650, query, 100), `serpHistoryMaps|${project.id}|${rosterKey(query)}`);
  const mapPoints = React.useMemo(() => mapsPoints(maps.data ?? [], mapsIdentity(project, own)), [maps.data, project, own]);
  // null = the newest check, which follows new checks as they land; a pick stays until "Show the newest check".
  const [picked, setPicked] = React.useState<string | null>(null);
  const chosen = (picked ? history.find((h) => h.id === picked) : null) ?? history[0] ?? null;
  const detail = React.useRef<HTMLDivElement>(null);
  const before = chosen ? previousCheck(history, chosen) : null;
  const g = React.useMemo(() => (chosen ? googleOfCheck(project, chosen.row, before?.row ?? null) : null), [project, chosen, before]);
  const searches = React.useMemo(() => currentSearches(rows ?? [], query, tracked ? keywordDevices(project, tracked) : undefined), [rows, query, tracked, project]);

  if (!history.length) return null;
  const pickFromChart = (id: string) => {
    setPicked(id);
    window.requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  return (
    <div className="min-w-0 space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Check history</h3>
          <p className="text-xs text-muted-foreground">
            {history.length} paid check{history.length === 1 ? "" : "s"} of this keyword, where the client stood in each (Search Console is on the chart above).
          </p>
        </div>
        <div className="min-w-0">
          <CheckAgain
            checks={searches}
            label="Check again"
            onDone={() => {
              setPicked(null);
              onChecked();
            }}
          />
        </div>
      </div>
      <SerpHistoryChart history={history} maps={mapPoints} selectedId={chosen?.id ?? null} onPick={pickFromChart} />
      <div ref={detail} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <Field label="Check" className="w-full sm:w-auto sm:min-w-[22rem] sm:max-w-full">
            <Select value={chosen?.id ?? ""} onChange={(e) => setPicked(e.target.value === history[0]?.id ? null : e.target.value)} className="w-full">
              {history.map((h) => (
                <option key={h.id} value={h.id}>
                  {optionText(h)}
                </option>
              ))}
            </Select>
          </Field>
          {chosen && chosen.id !== history[0]?.id && (
            <Button type="button" variant="link" size="sm" className="h-9 px-0" onClick={() => setPicked(null)}>
              Show the newest check
            </Button>
          )}
        </div>
        {g && <DeviceBlock g={g} own={own} dated />}
      </div>
      {failed > 0 && (
        <p className="text-xs text-muted-foreground">
          {failed} check{failed === 1 ? "" : "s"} of this keyword didn't answer (nothing came back): not listed, not drawn.
        </p>
      )}
    </div>
  );
}
