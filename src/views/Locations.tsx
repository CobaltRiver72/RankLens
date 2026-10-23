import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { SpamListings } from "@/views/gbp/SpamListings";
import { Top3 } from "@/views/gbp/Top3";
import { MapGrid } from "@/views/local/MapGrid";
import { Profile } from "@/views/local/Profile";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { EmptyState } from "@/components/EmptyState";
import { Tabs } from "@/components/ui/tabs";
import { Building2 } from "lucide-react";

// The Demand tab (which cities search for which services) moved to Search Console keywords → By city on 2026-10-21; an old address that names
// it opens there (src/lib/navHistory.ts, movedTab).
type Tab = "profile" | "grid" | "top3" | "spam";
const TABS: { id: Tab; label: string }[] = [
  { id: "profile", label: "Profile" },
  { id: "grid", label: "Map grid" },
  { id: "top3", label: "Vs the top 3" },
  { id: "spam", label: "Spam listings" },
];

/** GMB (screen id "local"): the client's Google Business Profile and Maps on one screen: its profile and where it ranks (Profile), the map grid (where it ranks on Google Maps, point by point), the top 3 compared with it (reviews, posts, photos, profile gap, other-site reviews) and the fake listings in its Maps results. */
export function Locations() {
  const [tab, setTab] = useScreenTab<Tab>("profile", TABS.map((t) => t.id));
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  return (
    <ScrollView>
      <PageHeader title="GMB" subtitle="Your Google Business Profile and Maps" />
      <Tabs label="GMB" tabs={TABS} value={tab} onChange={setTab} />
      {tab === "profile" ? <Profile /> : tab === "grid" ? <MapGrid /> : project ? tab === "top3" ? <Top3 project={project} /> : <SpamListings project={project} /> : <EmptyState icon={Building2} title="No client open" description="Pick a client to see its Google Business Profile." />}
    </ScrollView>
  );
}
