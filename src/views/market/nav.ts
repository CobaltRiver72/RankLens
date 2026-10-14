// Where a click on the Market page lands. Only the app's own navigation: setView, and the tab inside the screen (useScreenTab).
// Nothing here spends money or writes: the switch buttons open the screen that already has the estimate-then-confirm flow.

import { useAppState } from "@/store/appState";
import type { CoverageRow, Proof } from "@/lib/market/types";

type SwitchKind = NonNullable<CoverageRow["switch"]>["kind"];

export interface MarketNav {
  /** A cell's proof: the SERP Explorer check, the map competitors, the grid heat map, or the AI answers. */
  openProof: (proof: Proof) => void;
  openSwitch: (kind: SwitchKind) => void;
  toCompetitors: (tab?: "competitors" | "profiles") => void;
  toAiSources: () => void;
  toLinkPlan: () => void;
  toWorkPlan: () => void;
  toIssues: () => void;
}

export function useMarketNav(): MarketNav {
  const { setView, setScreenTab } = useAppState();
  const toAi = (tab: "prompts" | "keywords" | "sources" | "settings") => {
    setView("ai");
    setScreenTab(tab, { quiet: true });
  };
  const toGrid = () => {
    setView("local");
    setScreenTab("grid", { quiet: true });
  };
  return {
    openProof: (p) => {
      if (p.kind === "serp") setView("serp", p.keyword ? { search: p.keyword } : undefined);
      else if (p.kind === "map") setView("competitors");
      else if (p.kind === "grid") toGrid();
      else toAi(p.id.startsWith("kw:") ? "keywords" : "prompts");
    },
    openSwitch: (kind) => {
      if (kind === "gridSchedule") toGrid();
      else if (kind === "aiTracking" || kind === "aiKeywords") toAi("settings");
      else if (kind === "none") return;
      // rankSchedule, mapsSchedule and volumes are all on the SERP Tracker's Tracking setup tab.
      else {
        setView("ranktracker");
        setScreenTab("setup", { quiet: true });
      }
    },
    toCompetitors: (tab) => {
      setView("competitors");
      if (tab) setScreenTab(tab, { quiet: true });
    },
    toAiSources: () => toAi("sources"),
    toLinkPlan: () => setView("linkplan"),
    toWorkPlan: () => setView("workplan"),
    toIssues: () => setView("issues"),
  };
}
