// "Competitors for this keyword": tick the ones that matter (the latest top 10 without the client's own site, directories marked, Claude's
// recommendations), add a domain, save. Lifted out of the SERP Tracker's keyword sheet (src/views/rank/CompetitorsSheet.tsx) so the Keyword
// page and the sheet draw the same box. Saving writes only the keyword's competitor list (and the client's own list, as before); nothing is bought.

import * as React from "react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import type { MarketCheck } from "@/lib/market/client";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { suggestCompetitors, topOrganicPick, withCompetitors } from "@/lib/rank/competitors";
import { rosterKey } from "@/lib/rank/types";
import { footprintFor, serviceOfKeyword } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";
import { RecommendedForKeyword } from "@/views/rank/RecommendedForKeyword";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

export function CompetitorPicker({ project, keyword, check, open = true }: { project: Project; keyword: TrackedKeyword; check: MarketCheck | null; open?: boolean }) {
  const own = projectDomain(project);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [extra, setExtra] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const chosenKey = (keyword.competitors ?? []).map((c) => c.domain).join(",");
  React.useEffect(() => {
    setPicked(keyword.competitors?.map((c) => c.domain) ?? []);
    setError(null);
    setExtra("");
  }, [keyword.id, chosenKey]);

  // Competitors by service (docs/MARKET-PLAN-2.md §1): who competes for this keyword's service, with chips for where they beat the client.
  const { map } = useCompetitorMap(project.id, open);
  const serviceGroup = React.useMemo(() => serviceOfKeyword(map, keyword.query, rosterKey), [map, keyword.query]);

  const chosen = keyword.competitors ?? [];
  const suggestions = check ? suggestCompetitors(check.items, { clientDomain: own, chosen: keyword.competitors, clientCompetitors: project.competitorDomains, top: 10 }) : [];
  const offered = [...new Set([...suggestions.map((s) => s.domain), ...(project.competitorDomains ?? []), ...picked])];
  const dirty = picked.join(",") !== chosenKey;
  const top5 = topOrganicPick(suggestions, 5);
  const toggle = (d: string) => setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  async function save() {
    setError(null);
    try {
      const now = Date.now();
      const competitors = withCompetitors(keyword.competitors, picked, "user", now, own);
      await db.transaction("rw", db.trackedKeyword, db.project, async () => {
        await db.trackedKeyword.update(keyword.id, { competitors, updatedAt: now });
        const known = project.competitorDomains ?? [];
        const added = competitors.map((c) => c.domain).filter((d) => !known.includes(d));
        if (added.length) await db.project.update(project.id, { competitorDomains: [...known, ...added], updatedAt: now });
      });
    } catch {
      setError("Couldn't save the competitors. Try again.");
    }
  }

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Tick the ones that matter. Suggestions are the latest top 10 without your own site; directories and social sites are marked.</p>
      {top5.length > 0 && (
        <Button size="sm" variant="outline" className="mb-2" onClick={() => setPicked(top5)} disabled={picked.join(",") === top5.join(",")} title={top5.join(", ")}>
          Use the top {top5.length} Google results
        </Button>
      )}
      <RecommendedForKeyword project={project} keyword={keyword} open={open} picked={picked} onAdd={(d) => setPicked((p) => (p.includes(d) ? p : [...p, d]))} />
      {offered.length === 0 && <p className="text-xs text-muted-foreground">No suggestions yet. Add a domain below.</p>}
      <ul className="space-y-1">
        {offered.map((d) => {
          const s = suggestions.find((x) => x.domain === d);
          const by = chosen.find((c) => c.domain === d);
          return (
            <li key={d}>
              <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={picked.includes(d)} onChange={() => toggle(d)} aria-label={`Competitor: ${d}`} />
                <span className="min-w-0 truncate">{d}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {s ? `#${s.position}` : "not in top 10"}
                  {s?.directory ? " · directory" : ""}
                  {by ? ` · chosen by ${by.chosenBy === "claude" ? "Claude" : "you"}` : ""}
                </span>
              </label>
              <CompetitorChips tags={footprintFor(map, { domain: d })?.tags} service={serviceGroup?.service} className="ml-6 mt-0.5" />
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add a domain, e.g. rival.com" className="min-w-[12rem] flex-1" aria-label="Add a competitor domain" />
        <Button
          variant="outline"
          onClick={() => {
            const d = normalizeDomain(extra);
            if (!d) return setError(`"${extra}" isn't a website address. Type one like rival.com.`);
            setPicked((p) => (p.includes(d) ? p : [...p, d]));
            setExtra("");
          }}
          disabled={!extra.trim()}
        >
          Add
        </Button>
        {dirty && picked.length > 0 && <span className="text-xs text-warning">Not saved yet</span>}
        <Button onClick={() => void save()} disabled={!dirty}>
          Save competitors
        </Button>
      </div>
      {error && (
        <Note tone="bad" className="mt-2">
          {error}
        </Note>
      )}
    </div>
  );
}
