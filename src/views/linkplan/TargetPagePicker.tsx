// ---------------------------------------------------------------------------
// Plan a link → Target page: pick the kind of page first (Keyword targets, Services, Locations, Blog, Main pages, Other), then the page,
// from what RankLens already holds about the client's site (src/lib/linkplan/targetPages.ts). Free. Typing a URL still works.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { pageKey, targetPageGroups, type TargetGroup } from "@/lib/linkplan/targetPages";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pageJoinKey } from "@/lib/ga4/pageKey";
import { SAME_PAGE_TIP, pageNumberOwners, sameAsOf, samePageText } from "@/lib/ga4/pageOwner";
import { ga4Screens } from "@/views/ga4/api";
import { connectedOnly, useGa4Read } from "@/views/ga4/useGa4Read";
import { useGa4Period } from "@/views/ga4/usePeriod";

/** Pages listed before "Show all": the dialog stays short; search finds the rest. */
const SHOWN = 8;

export function TargetPagePicker({ projectId, value, onChange, autoFocus }: { projectId: string; value: string; onChange: (url: string) => void; autoFocus?: boolean }) {
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  const groups = React.useMemo(() => targetPageGroups({ sitePages: sitePages ?? [], services: services ?? [], keywords: keywords ?? [] }), [sitePages, services, keywords]);
  // Which pages bring leads (docs/GA4-PLAN.md F14): leads from Google per page over the screen's period, one request, only for a client with Analytics.
  const period = useGa4Period();
  const lr = useGa4Read(projectId, period ? `leads|${period.start}|${period.end}` : null, () => ga4Screens.leadsByPage({ client: projectId, start: period!.start, end: period!.end }), !!period);
  const leadsAnswer = connectedOnly(lr.data);
  const leadsByKey = React.useMemo(() => (leadsAnswer ? new Map(leadsAnswer.rows.map((r) => [r.page, r])) : null), [leadsAnswer]);
  const [group, setGroup] = React.useState<TargetGroup | null>(null);
  const [q, setQ] = React.useState("");
  const [all, setAll] = React.useState(false);
  const open = groups.find((g) => g.group === group) ?? null;
  const pages = React.useMemo(() => {
    if (!open) return [];
    const t = q.trim().toLowerCase();
    return t ? open.pages.filter((p) => p.path.toLowerCase().includes(t) || (p.note ?? "").toLowerCase().includes(t)) : open.pages;
  }, [open, q]);
  const shown = all || q.trim() ? pages : pages.slice(0, SHOWN);
  // Analytics counts a page once: when two entries are the same page (a different spelling), one carries the leads.
  const owners = React.useMemo(() => pageNumberOwners((open?.pages ?? []).map((p) => ({ url: p.url }))), [open]);
  const picked = value ? pageKey(value) : "";
  const loading = sitePages === undefined || services === undefined || keywords === undefined;

  return (
    <div className="space-y-2">
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kind of page">
          {groups.map((g) => (
            <Button
              key={g.group}
              type="button"
              size="xs"
              variant={group === g.group ? "secondary" : "outline"}
              aria-pressed={group === g.group}
              onClick={() => {
                setGroup(group === g.group ? null : g.group);
                setQ("");
                setAll(false);
              }}
            >
              {g.label} <span className="tabular-nums text-muted-foreground">{g.pages.length}</span>
            </Button>
          ))}
        </div>
      )}
      {open && (
        <div className="space-y-1.5 rounded-lg border p-2">
          {open.pages.length > SHOWN && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${open.pages.length} pages…`} className="h-8" aria-label="Search pages" />}
          <ul className="space-y-0.5">
            {shown.map((p) => (
              <li key={p.url}>
                <button
                  type="button"
                  onClick={() => onChange(p.url)}
                  className={cn("flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted", pageKey(p.url) === picked && "bg-accent text-accent-foreground")}
                >
                  <span className="min-w-0 flex-1 truncate font-medium" title={p.url}>
                    {p.path}
                  </span>
                  {p.note && <span className="min-w-0 max-w-[50%] truncate text-xs text-muted-foreground">{p.note}</span>}
                  {leadsByKey &&
                    (sameAsOf(owners, p.url) ? (
                      <span className="shrink-0 text-xs text-muted-foreground" title={SAME_PAGE_TIP}>
                        {samePageText(sameAsOf(owners, p.url)!)}
                      </span>
                    ) : (
                      <LeadsHint row={leadsByKey.get(pageJoinKey(p.url))} />
                    ))}
                  {p.guessed && <span className="shrink-0 text-xs text-muted-foreground">kind guessed</span>}
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-2 py-1 text-xs text-muted-foreground">No page matches “{q.trim()}”.</li>}
          </ul>
          {!q.trim() && pages.length > SHOWN && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 px-2 text-xs" onClick={() => setAll((v) => !v)}>
              {all ? `Show the first ${SHOWN}` : `Show all ${pages.length}`}
            </Button>
          )}
        </div>
      )}
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={groups.length ? "Pick a page above, or type its URL" : "https://client.com/service/"} autoFocus={autoFocus} aria-label="Target page URL" />
      {!loading && !groups.length && <p className="text-xs text-muted-foreground">No pages read for this client yet. Schema reads the site's sitemap (free); after that its pages show here by kind.</p>}
    </div>
  );
}

/** "4 leads" beside a page that brings them; "no leads" when it has visits and none; nothing when Analytics saw no visits to it. */
function LeadsHint({ row }: { row: { sessions: number; leads: number } | undefined }) {
  if (!row || row.sessions <= 0) return null;
  return row.leads > 0 ? (
    <span className="shrink-0 text-xs font-medium text-good tabular-nums" title="Leads from Google visits to this page in the report period (calls, forms, bookings).">
      {row.leads} {row.leads === 1 ? "lead" : "leads"}
    </span>
  ) : (
    <span className="shrink-0 text-xs text-muted-foreground" title="Visits from Google in the report period, none of them became a lead.">
      no leads
    </span>
  );
}
