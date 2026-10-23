// ---------------------------------------------------------------------------
// Backlinks → Competitors, the group (docs/BACKLINKS-PLAN.md §2.B, decision 5): Overview · Links · Link gap · Spam · Imports.
//
// The page that holds the group (src/views/Backlinks.tsx) owns where you are: the tab and the competitor picker are the place
// "competitors/<tab>?competitor=<domain>" in the address (src/lib/backlinks/nav.ts), so any of them opens in a new tab. This component shows
// that place and asks for another with `onPlace`. Every competitor link is read from the server's merged answer, each link once across tools.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Note } from "@/components/ui/note";
import { Tabs } from "@/components/ui/tabs";
import { ALL, useCompetitorList, useScope } from "./shared";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import type { PullSource } from "@/lib/market/backlinks";
import { GetLinksDialog } from "./GetLinksDialog";
import { ImportsTab } from "./Imports";
import { KeepFreshDialog } from "./KeepFreshDialog";
import { LinksTab } from "./Links";
import { OverviewTab } from "./Overview";
import { SpamTab } from "./Spam";

export type CompetitorsTab = "overview" | "links" | "gap" | "spam" | "imports";
export const COMPETITORS_TABS: { id: CompetitorsTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "links", label: "Links" },
  { id: "gap", label: "Link gap" },
  { id: "spam", label: "Spam" },
  { id: "imports", label: "Imports" },
];
const isTab = (t: string): t is CompetitorsTab => COMPETITORS_TABS.some((x) => x.id === t);

export interface CompetitorsPlace {
  tab: CompetitorsTab;
  /** "all" or one competitor's domain. */
  competitor: string;
}

export function CompetitorsGroup({ projectId, tab, competitor, onPlace }: { projectId: string; tab: string; competitor: string; onPlace: (next: { tab: string; competitor?: string }) => void }) {
  const current: CompetitorsTab = isTab(tab) ? tab : "overview";
  const pick = competitor || ALL;
  const [reload, setReload] = React.useState(0);
  const [getLinks, setGetLinks] = React.useState<{ competitor?: string; source?: PullSource } | null>(null);
  const [upload, setUpload] = React.useState<{ competitor: string; tool: "ahrefs" | "semrush" | "mangools" } | null>(null);
  const [keepFresh, setKeepFresh] = React.useState(false);
  const { scope, error } = useScope(projectId, reload);
  const competitors = useCompetitorList(projectId, scope);
  const refresh = React.useCallback(() => setReload((n) => n + 1), []);

  const go = React.useCallback((next: CompetitorsTab, c: string = pick) => onPlace({ tab: next, competitor: c === ALL ? undefined : c }), [onPlace, pick]);
  const openLinksOf = React.useCallback((c: string) => go("links", c), [go]);
  const onCompetitor = React.useCallback((c: string) => go(current, c), [go, current]);
  const hint = React.useMemo(() => {
    const hasData = new Map((scope?.competitors ?? []).map((c) => [c.competitor, c.hasData]));
    return (c: string) => (hasData.get(c) === false ? "no links yet" : undefined);
  }, [scope]);

  return (
    <div className="space-y-4">
      <Tabs label="Competitors" tabs={COMPETITORS_TABS} value={current} onChange={(t) => go(t)} />
      {error && (
        <Note tone="bad">
          <span title={error.detail}>{error.text}</span>
        </Note>
      )}
      <div className="min-w-0">
        {current === "overview" && <OverviewTab projectId={projectId} competitors={competitors} scope={scope} reload={reload} onOpen={openLinksOf} onGetLinks={(c) => setGetLinks({ competitor: c })} onKeepFresh={() => setKeepFresh(true)} onRefresh={refresh} />}
        {(current === "links" || current === "gap") && (
          <LinksTab
            key={current}
            projectId={projectId}
            mode={current === "gap" ? "gap" : "links"}
            competitor={pick}
            onCompetitor={onCompetitor}
            competitors={competitors}
            onSpamChanged={refresh}
            onOpenCompetitor={openLinksOf}
            pickerHint={hint}
            onGetLinks={(c) => setGetLinks({ competitor: c })}
          />
        )}
        {current === "spam" && <SpamTab projectId={projectId} competitor={pick} onCompetitor={onCompetitor} competitors={competitors} scope={scope} onSpamChanged={refresh} />}
        {current === "imports" && <ImportsTab projectId={projectId} competitor={pick} onCompetitor={onCompetitor} competitors={competitors} reload={reload} onPull={(c, tool) => setGetLinks({ competitor: c, source: tool })} onUpload={(c, tool) => setUpload({ competitor: c, tool })} />}
      </div>

      <GetLinksDialog open={!!getLinks} onOpenChange={(o) => !o && setGetLinks(null)} projectId={projectId} competitors={competitors} initialCompetitor={getLinks?.competitor ?? (pick !== ALL ? pick : undefined)} initialSource={getLinks?.source} onPulled={refresh} />
      <ImportBacklinksDialog open={!!upload} onOpenChange={(o) => { if (!o) { setUpload(null); refresh(); } }} projectId={projectId} initialOwner={upload?.competitor ?? "client"} initialTool={upload?.tool} onDone={refresh} />
      <KeepFreshDialog open={keepFresh} onOpenChange={setKeepFresh} projectId={projectId} />
    </div>
  );
}
