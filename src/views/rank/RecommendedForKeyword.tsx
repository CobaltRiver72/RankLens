// "Recommended for <service>" in a keyword's panel (Competitors tab): the same list as the Competitors page (src/lib/market/recommend.ts via GET /api/market/recommend), for the
// service this keyword belongs to. A site's Choose ticks it for this keyword (saved with "Save competitors", like the suggestions below); a business with only a Google listing is
// added to this keyword's Google Maps competitors straight away. Read-only until the owner clicks; nothing is chosen for them.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { keywordServiceOf } from "@/lib/rank/keywordService";
import { rosterKey } from "@/lib/rank/types";
import { pickService } from "@/lib/market/recommend";
import { useRecommend } from "@/lib/market/useRecommend";
import { serviceLabel } from "@/views/market/format";
import { chooseTargets } from "@/views/competitors/recommendedChoose";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";

const SHOWN = 8;

export function RecommendedForKeyword({ project, keyword, open, picked, onAdd }: { project: Project; keyword: TrackedKeyword; open: boolean; picked: string[]; onAdd: (domain: string) => void }) {
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(project.id).toArray(), [project.id]);
  const { data } = useRecommend(project.id, open);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const service = keywordServiceOf(keyword, services ?? []).service;
  const cur = data ? pickService(data, service) : undefined;
  const rows = (cur?.recommended ?? []).slice(0, SHOWN);
  if (!cur || rows.length === 0) return null;
  const listed = new Set((keyword.mapCompetitors ?? []).map((c) => c.cid));

  async function addListing(r: (typeof rows)[number]) {
    if (!r.cid) return;
    setBusy(r.entityId);
    setError(null);
    try {
      const res = await chooseTargets(project, [{ name: r.name, kind: "listing", domain: r.domain, cid: r.cid, keywords: [rosterKey(keyword.query)] }]);
      if (res.problems.length) setError(res.problems.join("; "));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mb-3 space-y-1.5">
      <p className="text-sm font-medium">Recommended for {serviceLabel(service)}</p>
      <p className="text-xs text-muted-foreground">The businesses that keep showing up across this service's keywords, not just this one. You choose.</p>
      <ul className="space-y-2">
        {rows.map((r) => {
          const taken = !!r.domain && r.domains.some((d) => picked.includes(d));
          return (
            <li key={r.entityId} className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{r.name}</span>
                {r.national && <Chip variant="tag">National brand</Chip>}
                {taken ? (
                  <span className="text-xs text-muted-foreground">· chosen for this keyword</span>
                ) : r.chosen ? (
                  <span className="text-xs text-muted-foreground">· chosen for the client</span>
                ) : null}
                {r.domain && !taken && (
                  <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => onAdd(r.domain!)} aria-label={`Choose ${r.domain} for this keyword`}>
                    Choose
                  </Button>
                )}
                {!r.domain && r.cid && !listed.has(r.cid) && (
                  <Button type="button" variant="link" size="xs" className="h-auto p-0" disabled={busy === r.entityId} onClick={() => void addListing(r)} aria-label={`Choose the Google listing of ${r.name} for this keyword`}>
                    Choose listing
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.reasons}</p>
            </li>
          );
        })}
      </ul>
      {error && <p className="text-xs text-bad">Couldn't add that listing. Try again. ({error})</p>}
    </div>
  );
}
