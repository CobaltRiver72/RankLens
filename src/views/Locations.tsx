import { useScreenTab } from "@/store/appState";
import { MapGrid } from "@/views/local/MapGrid";
import { Profile } from "@/views/local/Profile";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Tabs } from "@/components/ui/tabs";

// The Demand tab (which cities search for which services) moved to Search Console keywords → By city on 2026-10-21; an old address that names
// it opens there (src/lib/navHistory.ts, movedTab).
type Tab = "profile" | "grid";
const TABS: { id: Tab; label: string }[] = [
  { id: "profile", label: "Profile" },
  { id: "grid", label: "Map grid" },
];

/** Local: the client's Google Business Profile and Maps on one screen: its profile and where it ranks (Profile), and the map grid (where it ranks on Google Maps, point by point). */
export function Locations() {
  const [tab, setTab] = useScreenTab<Tab>("profile", TABS.map((t) => t.id));
  return (
    <ScrollView>
      <PageHeader title="Local" subtitle="Your Google Business Profile and Maps" />
      <Tabs label="Local" tabs={TABS} value={tab} onChange={setTab} />
      {tab === "profile" ? <Profile /> : <MapGrid />}
    </ScrollView>
  );
}
