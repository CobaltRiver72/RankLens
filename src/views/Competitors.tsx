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

import * as Tabs from "@radix-ui/react-tabs";
import { useLiveQuery } from "dexie-react-hooks";
import { Swords } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { CompetitorList } from "@/views/competitors/CompetitorList";
import { ChangeLog } from "@/views/competitors/ChangeLog";
import { WhoMoved } from "@/views/competitors/WhoMoved";
import { BusinessProfiles } from "@/views/competitors/BusinessProfiles";
import { AreaShops } from "@/views/competitors/AreaShops";

type Tab = "competitors" | "changes" | "moved" | "profiles" | "area";
const TABS: { key: Tab; label: string }[] = [
  { key: "competitors", label: "Competitors" },
  { key: "changes", label: "What changed" },
  { key: "moved", label: "Who moved when" },
  { key: "profiles", label: "Business profiles" },
  { key: "area", label: "All shops nearby" },
];

export function Competitors() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("competitors", TABS.map((t) => t.key));
  return (
    <FillView>
      <PageHeader title="Competitors" subtitle="Who ranks on Google and in the map pack, what changed on the results and when, who moved on which date, and how your Google Business Profile compares." />
      {!projectId || !project ? (
        <EmptyState icon={Swords} title="Pick a client" description="Competitors are read from the client's stored Google checks." />
      ) : (
        <Tabs.Root value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex min-h-0 flex-1 flex-col gap-4">
          <Tabs.List className={tabsListClass}>
            {TABS.map((t) => (
              <Tabs.Trigger key={t.key} value={t.key} className={tabsTriggerClass}>
                {t.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="competitors" className="min-h-0 flex-1 outline-none">
            <CompetitorList key={project.id} project={project} />
          </Tabs.Content>
          <Tabs.Content value="changes" className="min-h-0 flex-1 outline-none">
            <ChangeLog key={project.id} project={project} />
          </Tabs.Content>
          <Tabs.Content value="moved" className="min-h-0 flex-1 outline-none">
            <WhoMoved key={project.id} project={project} />
          </Tabs.Content>
          <Tabs.Content value="profiles" className="min-h-0 flex-1 overflow-auto outline-none">
            <BusinessProfiles key={project.id} project={project} />
          </Tabs.Content>
          <Tabs.Content value="area" className="min-h-0 flex-1 overflow-auto outline-none">
            <AreaShops key={project.id} project={project} />
          </Tabs.Content>
        </Tabs.Root>
      )}
    </FillView>
  );
}
