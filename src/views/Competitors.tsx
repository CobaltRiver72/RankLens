// ---------------------------------------------------------------------------
// Competitors (handoff items C and D): who ranks on Google, who ranks in the
// map pack, who is in both, what changed on the SERP and when, and who moved
// on which date. Three tabs over the market store's stored checks.
//
// Most local searches and clicks go to the map pack, so map competitors are
// major competitors; a business in BOTH lists is the main competitor. And when
// Google changes, the SERP changes: who ranks, and what KIND of page ranks. The
// change log notes each of those, dated, for review.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Swords } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Tabs } from "@/components/ui/tabs";
import { CompetitorList } from "@/views/competitors/CompetitorList";
import { ChangeLog } from "@/views/competitors/ChangeLog";
import { WhoMoved } from "@/views/competitors/WhoMoved";
import { BusinessProfiles } from "@/views/competitors/BusinessProfiles";
import { AreaShops } from "@/views/competitors/AreaShops";
import { AuthoritySection } from "@/views/competitors/AuthoritySection";
import { KeywordGap, type GapFocus } from "@/views/competitors/KeywordGap";
import { TopPages } from "@/views/competitors/TopPages";

type Tab = "competitors" | "gap" | "pages" | "changes" | "moved" | "profiles" | "area";
const TABS: { id: Tab; label: string }[] = [
  { id: "competitors", label: "Competitors" },
  { id: "gap", label: "Keyword gap" },
  { id: "pages", label: "Top pages" },
  { id: "changes", label: "What changed" },
  { id: "moved", label: "Who moved when" },
  { id: "profiles", label: "Business profiles" },
  { id: "area", label: "All shops nearby" },
];

export function Competitors() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("competitors", TABS.map((t) => t.id));
  // "Keywords in the gap" on a competitor's page opens the Keyword gap tab on that page's keywords (the page owns the switch: DESIGN-SYSTEM §2.2).
  const [focus, setFocus] = React.useState<GapFocus | null>(null);
  return (
    <ScrollView>
      <PageHeader title="Competitors" subtitle="Who ranks against this client on Google and in the 3-pack." />
      {!projectId || !project ? (
        <EmptyState icon={Swords} title="Pick a client" description="Competitors are read from the client's stored SERP checks." />
      ) : (
        <>
          <Tabs label="Competitors" tabs={TABS} value={tab} onChange={(t) => (t !== "gap" && setFocus(null), setTab(t))} />
          {tab === "competitors" && (
            <div className="space-y-6">
              <AuthoritySection key={project.id} project={project} />
              <CompetitorList key={project.id} project={project} />
            </div>
          )}
          {tab === "gap" && <KeywordGap key={project.id} project={project} focus={focus} onClearFocus={() => setFocus(null)} />}
          {tab === "pages" && (
            <TopPages
              key={project.id}
              project={project}
              onSeeKeywords={(f) => {
                setFocus(f);
                setTab("gap");
              }}
            />
          )}
          {tab === "changes" && <ChangeLog key={project.id} project={project} />}
          {tab === "moved" && <WhoMoved key={project.id} project={project} />}
          {tab === "profiles" && <BusinessProfiles key={project.id} project={project} />}
          {tab === "area" && <AreaShops key={project.id} project={project} />}
        </>
      )}
    </ScrollView>
  );
}
