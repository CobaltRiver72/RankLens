// A keyword's map competitors (docs/COMP-GAP-PLAN.md, Part G): the businesses on Google Maps the owner compares the client's
// Business Profile with. RankLens suggests the top of the newest good map check (the client's own listing left out); the owner ticks. Kept in
// its own component so the Competitors sheet only mounts it. Saving writes only the keyword's `mapCompetitors`; nothing is read or bought.

import * as React from "react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { projectDomain } from "@/lib/projectDomain";
import { rosterKey } from "@/lib/rank/types";
import { MAX_MAP_COMPETITORS, suggestMapCompetitors, topMapsPick, withMapCompetitors, type MapSuggestion } from "@/lib/rank/mapCompetitors";
import type { GbpMapItem } from "@/lib/gbp/types";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { clientCid } from "@/lib/client/listingId";

const identityOf = (p: Project) => ({ domain: projectDomain(p) ?? null, names: [p.business?.gmbName, p.business?.legalName, p.name].filter(Boolean) as string[], cid: clientCid(p) });

export function MapCompetitorsSection({ project, keyword, open }: { project: Project; keyword: TrackedKeyword; open: boolean }) {
  const [check, setCheck] = React.useState<MarketCheck | null | undefined>(undefined);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const chosen = keyword.mapCompetitors ?? [];
  const chosenKey = chosen.map((c) => c.cid).join(",");

  React.useEffect(() => {
    setPicked(chosen.map((c) => c.cid));
    setError(null);
  }, [keyword.id, chosenKey]);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setCheck(undefined);
    latestMapsChecks(project.id).then(
      (cs) => live && setCheck(cs.filter((c) => c.keyword === rosterKey(keyword.query)).sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null),
      (e) => live && (setCheck(null), setError(`The stored Google Maps check could not be read. Reload to try again. (${e instanceof Error ? e.message : String(e)})`)),
    );
    return () => {
      live = false;
    };
  }, [open, project.id, keyword.query]);

  const { suggestions, skippedNoCid } = React.useMemo(() => (check ? suggestMapCompetitors(check.items as unknown as GbpMapItem[], identityOf(project)) : { suggestions: [] as MapSuggestion[], skippedNoCid: 0 }), [check, project]);
  const top5 = topMapsPick(suggestions, 5);
  const known = new Map<string, { cid: string; name: string; domain?: string; position?: number }>([...chosen.map((c) => [c.cid, c] as const), ...suggestions.map((s) => [s.cid, s] as const)]);
  const offered = [...new Set([...suggestions.map((s) => s.cid), ...chosen.map((c) => c.cid)])];
  const dirty = picked.join(",") !== chosenKey;
  const toggle = (cid: string) => setPicked((p) => (p.includes(cid) ? p.filter((x) => x !== cid) : p.length >= MAX_MAP_COMPETITORS ? p : [...p, cid]));

  async function save() {
    setError(null);
    try {
      const now = Date.now();
      const mapCompetitors = withMapCompetitors(keyword.mapCompetitors, picked.map((cid) => known.get(cid) ?? { cid }), "user", now, identityOf(project));
      await db.trackedKeyword.update(keyword.id, { mapCompetitors, updatedAt: now });
    } catch (e) {
      setError(`That was not saved. Try again. (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        The businesses on Google Maps to compare your Google Business Profile with (categories, services, reviews, photos, posts). You choose; nothing is bought by choosing. They are read first when Google Business Profile tracking is on
        {keyword.tier === "money" ? "." : ", but only for main keywords: this one isn't marked as one."}
      </p>
      {check === undefined && <p className="text-xs text-muted-foreground">Reading the stored map check…</p>}
      {check === null && !offered.length && <p className="text-xs text-muted-foreground">No Google Maps check is stored for this keyword yet: switch on “Google Maps rank” in SERP Tracker → Tracking setup.</p>}
      {top5.length > 0 && (
        <Button size="sm" variant="outline" className="mb-2" onClick={() => setPicked(top5.map((s) => s.cid))} disabled={picked.join(",") === top5.map((s) => s.cid).join(",")} title={top5.map((s) => s.name).join(", ")}>
          Use the top {top5.length} on Google Maps
        </Button>
      )}
      <ul className="space-y-1">
        {offered.map((cid) => {
          const s = suggestions.find((x) => x.cid === cid);
          const by = chosen.find((c) => c.cid === cid);
          const k = known.get(cid);
          return (
            <li key={cid}>
              <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={picked.includes(cid)} onChange={() => toggle(cid)} aria-label={`Map competitor: ${k?.name ?? cid}`} />
                <span className="min-w-0 flex-1 truncate">{k?.name ?? cid}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {s ? `Google Maps #${s.position}` : "not in the top 10 now"}
                  {s?.rating != null ? ` · ${s.rating.toFixed(1)}★${s.reviews != null ? ` (${s.reviews})` : ""}` : ""}
                  {by ? ` · chosen by ${by.chosenBy === "claude" ? "Claude" : "you"}` : ""}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {skippedNoCid > 0 && <p className="mt-1 text-xs text-muted-foreground">{skippedNoCid} listing{skippedNoCid === 1 ? "" : "s"} in the top 10 have no Google id, so they can't be read and are left out.</p>}
      {/* The save bar: the unsaved note on the left, Save on the right. */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span>{dirty && <Chip variant="warning">Unsaved changes</Chip>}</span>
        <Button size="sm" onClick={() => void save()} disabled={!dirty}>
          Save map competitors
        </Button>
      </div>
      {error && (
        <div className="mt-2">
          <Note tone="bad">{error}</Note>
        </div>
      )}
    </div>
  );
}
