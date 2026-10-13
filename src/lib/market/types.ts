// ---------------------------------------------------------------------------
// The Market overview's shape (docs/MARKET-PLAN.md, "How it's built"): ONE shape for the app (GET /api/market/overview), LinkMap and Jev
// (GET /api/v1/clients/:id/market) and the MCP (market_overview). MK-PAGE builds the screen against test/fixtures/market-overview.json,
// which is an instance of `MarketOverview`.
//
// Pure types and constants only.
// ---------------------------------------------------------------------------

/**
 * The places a customer finds a shop. "ai" = the AI answers to the client's PROMPTS (questions people ask a chatbot); "aiKeyword" = the AI
 * answers to the tracked KEYWORD as typed ("ppf naples"): Google's AI Overview on that search (read from the Google check), AI Mode and the
 * chat assistants given the keyword (docs/MARKET-PLAN-2.md §2).
 */
export const PLACES = ["organic", "mapPack", "grid", "ai", "aiKeyword", "aiOverview"] as const;
export type Place = (typeof PLACES)[number];
/** Coverage also says whether demand (search volumes) is measured. */
export type CoveragePlace = Place | "demand";

export const PLACE_LABEL: Record<CoveragePlace, string> = {
  organic: "Google results",
  mapPack: "Map pack",
  grid: "Map grid",
  ai: "AI · questions",
  aiKeyword: "AI · keyword",
  aiOverview: "AI Overview",
  demand: "Demand",
};

/** win / close / losing are measured; off = not measured (never a zero); hardToWin = a map cell far outside the shop's area. */
export type CellState = "win" | "close" | "losing" | "off" | "hardToWin";
export type CoverageState = "measured" | "partial" | "off";
export type MarketTier = "money" | "supporting" | "unsorted";

/** What a cell opens: the SERP Explorer check, the grid heat map, or the AI answer. `id` is the check id, the scan id, or `${promptId}|${platform}` (a keyword run's promptId starts "kw:"; Google's AI Overview on a keyword opens its Google check, kind "serp"). */
export interface Proof {
  kind: "serp" | "map" | "grid" | "ai";
  id: string;
  keyword?: string;
}

export interface Cell {
  state: CellState;
  /** 0..1, position-weighted (see src/lib/market/visibility.ts); null when `state` is off. */
  value: number | null;
  /** The number as a person reads it: "#4", "top 3 at 22% of points", "named in 2 of 9 answers". */
  label: string;
  /** One more line: why this colour, how many samples, the depth read. */
  detail: string | null;
  /** ISO time of the reading; null when off. */
  checkedAt: string | null;
  /** Where the check was made from ("Naples, Florida" or "grid 7×7 around the shop"); null when off. */
  place: string | null;
  proof: Proof | null;
}

export interface Demand {
  /** The MAX of the variants' monthly searches, never the sum. */
  searches: number;
  /** What the top spot is worth a month in USD (an estimate), or null when there is no CPC. */
  worthUsd: number | null;
  /** The area the number is for ("Naples"). */
  source: string;
}

export interface Market {
  id: string;
  /** The core service: "ppf", "ceramic coating". */
  service: string;
  /** The city of the intent: "Naples", or "near me" when no place is in the query. */
  area: string;
  tier: MarketTier;
  /** The variants collapsed into this market (the tracked keywords). */
  keywords: string[];
  targetPage: string | null;
  /** null = no volumes read: the page then weighs every market equally and says so. */
  demand: Demand | null;
  cells: Record<Place, Cell>;
  /** Who beats the client here, per place (entityId from `competitors`). */
  /** `why` is the short form the page prints: "Google #1", "Map pack #2", "Grid 38% of points", "AI 11 of 16". `rank`, `named` and `of` are the same facts structured. */
  ahead: { entityId: string; why: string; place: Place; rank?: number | null; named?: number; of?: number }[];
  /** unmeasured: fewer than 2 of the five places are measured (not a verdict); won: at least half of the measured places are wins; close: none wins but one is close; lost: none win or are close. */
  status: "won" | "close" | "lost" | "unmeasured";
}

export interface CoverageRow {
  place: CoveragePlace;
  state: CoverageState;
  /** "daily", "weekly", "monthly", "one reading", "off". */
  cadence: string;
  lastAt: string | null;
  /** What switching it on costs a month (from the existing cost helpers); null when it is on, or cannot be priced. */
  costPerMonthUsd: number | null;
  /** The switch: the page shows it, the MCP names the tool. */
  switch: { kind: "rankSchedule" | "mapsSchedule" | "gridSchedule" | "aiTracking" | "aiKeywords" | "volumes" | "none"; label: string; tool: string | null } | null;
  /** Plain words: "5 of 16 keywords read", "one reading (7 Oct)", "off". */
  note: string;
}

export interface PlaceStrength {
  /** Organic: the best position over the market checks; mapPack/grid/ai: see `detail`. null = no reading. */
  organic: { markets: number; best: number | null } | null;
  mapPack: { markets: number; best: number | null } | null;
  grid: { shareTop3: number | null } | null;
  ai: { named: number; of: number } | null;
}

export interface Competitor {
  /** One id across the places: the domain when there is one, else the map cid, else the name in AI answers. */
  entityId: string;
  name: string;
  domains: string[];
  cids: string[];
  places: PlaceStrength;
  /** How many AI runs cited one of its pages, of the runs read. */
  aiCited: { hits: number; of: number } | null;
  strengths: { refDomains: number | null; linkWeight: number | null; gbpCategories: string[]; gbpReviews: number | null; gbpRating: number | null };
  chosen: boolean;
  /** Per place: does it rank there at all (a chosen competitor may rank in AI but not in Google). */
  ranks: Record<Place, boolean>;
}

export interface ChosenCheckRow {
  market: string;
  /** Chosen competitors that do not rank in the market's top results. */
  notRanking: string[];
  /** Domains that do rank there and are not chosen: one click to accept. */
  suggested: string[];
}

export interface Cause {
  id: string;
  place: Place | "all";
  markets: string[];
  title: string;
  evidence: string;
  /** "linkmap" | "cannibalisation" | "aiSources" | "backlinkGap" | "gbpGap" | "grid" | "coverage" | "issue". */
  source: string;
  issueId?: string;
  /** The issue's severity, for weighing its move. */
  severity?: "critical" | "high" | "medium" | "low";
  /** "site": it touches no market's target page (a whole-site fault); `markets` is then empty. */
  scope?: "markets" | "site";
  /** How many pages the finding is on, and how many of them are a market's target page or link to one. */
  pages?: { total: number; onTargets: number };
}

export interface Move {
  id: string;
  title: string;
  why: string;
  markets: string[];
  places: Place[];
  effort: "low" | "medium" | "high";
  /** The real cost in USD, or null when nothing prices it (then `costNote` says what it costs in kind). */
  costUsd: number | null;
  costNote: string | null;
  /** The web team's hours when the move is unpriced (an estimate); null when it is priced in dollars or is not work for the team. */
  hours: number | null;
  /** "small": a bundle of low-value fixes ("small fixes (4)"); `items` names them. */
  group?: "small";
  items?: string[];
  /** `value` is an expected lift in markets won (0..1 per market helped); "estimate" until what_works has 5 measured changes of that kind. */
  gain: { value: number; basis: "estimate" | "evidence"; note: string };
  /** Ranking key: gain per dollar, or per hour when unpriced (gain / max(cost or hours, 1)). */
  score: number;
  action: { kind: "workItem" | "queueCitations" | "askLinkMap" | "switchOn" | "fixIssue" | "answerReviews"; target: string | null };
  evidence: string[];
}

export interface TimelinePoint {
  at: string;
  value: number;
}
export interface TimelineChange {
  at: string;
  kind: string;
  title: string;
  ref: string | null;
}

export interface MarketOverview {
  client: { id: string; name: string; domain: string | null };
  /** ISO time the overview was built. */
  asOf: string;
  /** Where the checks were made from, in words ("Naples, Florida (city centre, pin not confirmed)"). */
  checkedFrom: string;
  coverage: CoverageRow[];
  markets: Market[];
  competitors: Competitor[];
  chosenCheck: ChosenCheckRow[];
  causes: Cause[];
  moves: Move[];
  timeline: { markets: Record<string, { series: Partial<Record<Place, TimelinePoint[]>>; changes: TimelineChange[] }> };
  /** Honest notes the page prints once: "Without volumes every market weighs the same". */
  notes: string[];
}

export interface FleetService {
  service: string;
  markets: number;
  won: number;
  close: number;
  lost: number;
  unmeasured: number;
  /** Markets that became won / stopped being won in the last 7 days. */
  gainedThisWeek: number;
  lostThisWeek: number;
}

export interface FleetRow {
  client: { id: string; name: string };
  markets: number;
  won: number;
  lost: number;
  coverage: { measured: number; partial: number; off: number };
  services: FleetService[];
}

export interface MarketFleet {
  asOf: string;
  clients: FleetRow[];
}
