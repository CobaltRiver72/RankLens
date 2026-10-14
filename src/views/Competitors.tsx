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

type Tab = "competitors" | "changes" | "moved" | "profiles" | "area";
const TABS: { id: Tab; label: string }[] = [
  { id: "competitors", label: "Competitors" },
  { id: "changes", label: "What changed" },
  { id: "moved", label: "Who moved when" },
  { id: "profiles", label: "Business profiles" },
  { id: "area", label: "All shops nearby" },
];

export function Competitors() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("competitors", TABS.map((t) => t.id));
  return (
    <ScrollView>
      <PageHeader title="Competitors" subtitle="Who ranks against this client on Google and in the 3-pack." />
      {!projectId || !project ? (
        <EmptyState icon={Swords} title="Pick a client" description="Competitors are read from the client's stored Google checks." />
      ) : (
        <>
          <Tabs label="Competitors" tabs={TABS} value={tab} onChange={setTab} />
          {tab === "competitors" && <CompetitorList key={project.id} project={project} />}
          {tab === "changes" && <ChangeLog key={project.id} project={project} />}
          {tab === "moved" && <WhoMoved key={project.id} project={project} />}
          {tab === "profiles" && <BusinessProfiles key={project.id} project={project} />}
          {tab === "area" && <AreaShops key={project.id} project={project} />}
        </>
      )}
    </ScrollView>
  );
}
