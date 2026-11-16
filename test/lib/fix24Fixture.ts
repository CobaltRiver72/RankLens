// FIX 24 fixtures: the October fixture report with three core services, three markets and the 20 tracked searches of monthlyInput().
import { buildReport, type ClientReport } from "../../src/lib/report/monthly.ts";
import { monthlyInput } from "./brandFixture.ts";
import type { MarketShareBlock } from "../../src/lib/report/marketShare.ts";

const row = (place: "organic" | "mapPack", now: string, q: string, at = "2026-10-28T10:00:00.000Z") => ({ place, word: place, now, was: null, move: "same" as const, leader: null, supportingQuery: q, checkedAt: at });
export const block = (service: string, city: string, org: [string, string], map: [string, string]): MarketShareBlock => ({ id: `${service.toLowerCase()}|${city.toLowerCase()}`, title: service, share: 40, was: 40, move: "same", rows: [row("organic", org[0], org[1]), row("mapPack", map[0], map[1])] });
export const part = (...markets: MarketShareBlock[]) => ({ month: "2026-10", against: "2026-09", sofar: false, overall: { share: 40, was: 40, move: "same" as const, markets: markets.length }, line: "Your search visibility is about 40 out of 100.", markets, more: 0 });
export const SETUP = {
  asOf: "x", baselineOn: null, keywords: 20, scheduledGrids: 0, completedScans: 0, prompts: 0, answers: 0, version: "v", cohort: "c",
  services: [
    { name: "Window Tinting", state: "Measured", query: "window tint naples", queries: ["window tint naples"] },
    { name: "Ceramic Coating", state: "Measured", query: "ceramic coating naples", queries: ["ceramic coating naples"] },
    { name: "Paint Protection Film", state: "Measured", query: "ppf naples", queries: ["ppf naples"] },
  ],
};
/** Plain fixture (no setup, no markets). */
export const plainReport = (): ClientReport => {
  const r = buildReport(monthlyInput());
  // every client report since 2026-11-13 is read on the phone (devices: mobile): the rows are the searches as they stand, not a legacy desktop view converted back
  if (r.rankings) r.rankings.primaryDevice = "mobile";
  return r;
};
/** The fixture with core services and markets. */
export function serviceReport(): ClientReport {
  const r = plainReport();
  r.client.cities = ["Naples"];
  r.setup = SETUP as never;
  r.marketShare = part(
    block("Window Tinting", "Naples", ["#12", "window tint naples"], ["#1", "window tint naples"]),
    block("Ceramic Coating", "Naples", ["#3", "ceramic coating naples"], ["#2", "ceramic coating naples"]),
    block("Paint Protection Film", "Naples", ["#8", "ppf naples"], ["Not in the top 20", "ppf naples"]),
  ) as never;
  return r;
}
export const withList = (r: ClientReport, searches: string[] | undefined): ClientReport => {
  const custom = { ...(r.custom ?? { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true } }), ...(searches ? { reportSearches: searches } : {}) };
  return { ...r, custom } as ClientReport;
};
