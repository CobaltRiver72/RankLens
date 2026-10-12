// Every shop in the area (docs/LOCAL-AND-AI-PLAN.md, phase L3): the Competitors → All shops nearby tab.
//   area_businesses   READ. The businesses a monthly Business Listings search found around the client: distance, rating, reviews, claimed,
//                     the keywords they rank for in the map pack, and which are NEW since the first pull.
//   set_area_shops    WRITE. The per-client "All shops nearby" switch (OFF by default): one live search a month. SPENDS: without confirm: true it
//                     only shows the most it can cost.
import { z } from "zod";
import { areaCostMax, areaCostPerMonth, normalizeArea } from "../../src/lib/area/area.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);

export function registerAreaTools(server) {
  server.registerTool(
    "area_businesses",
    {
      title: "Every shop in the area",
      description:
        "Read-only. The businesses in the client's categories (car detailing, window tinting, paint protection film, auto restyling) within the search radius (25 km by default) of the shop, from the newest monthly Business Listings pull: how far each is, its rating, reviews and whether it is claimed, how many keywords it is in the map pack's top 10 for (\"ranks for: 3 keywords\" or none), whether it is NEW (not in the first pull, first seen in the last 60 days) and whether it is already on the client's competitor list. Empty until the client's switch (set_area_shops) has run one pull. To track one, choose its domain with set_keyword_competitors.",
      inputSchema: { project: PROJECT, newOnly: z.boolean().optional().describe("Only the shops that are new since the first pull."), limit: z.number().int().min(1).max(200).optional() },
    },
    guarded(async ({ project, newOnly, limit }) => {
      const p = await resolveProject(project);
      const r = await market(`area/shops?client=${q(p)}${newOnly ? "&newOnly=1" : ""}`);
      return json({
        project: projectRef(p),
        switchOn: r.tracking.on,
        radiusKm: r.tracking.radiusKm,
        lastPullAt: iso(r.lastPullAt),
        firstPullAt: iso(r.firstPullAt),
        count: r.shops.length,
        ...(r.lastPullAt ? {} : { note: r.tracking.on ? "The switch is on but nothing has been pulled yet: the first pull happens within about 15 minutes of switching it on, or press Pull now in Competitors → All shops nearby." : "All shops nearby is off for this client (set_area_shops shows its cost). Nothing is stored." }),
        shops: r.shops.slice(0, limit ?? 60).map((s) => ({ name: s.title, category: s.category ?? null, kmFromShop: s.km, rating: s.rating ?? null, reviews: s.reviews ?? null, claimed: s.claimed ?? null, website: s.domain, address: s.address ?? null, ranksForKeywordsInMapPack: s.mapKeywords, bestMapPosition: s.bestMaps, isNew: s.isNew, onCompetitorList: s.watched, firstSeen: iso(s.firstSeen) })),
      });
    }),
  );

  server.registerTool(
    "set_area_shops",
    {
      title: "Switch a client's \"All shops nearby\" on or off",
      description:
        "The per-client \"All shops nearby\" switch (OFF for every client until the user turns it on): once a month the server searches DataForSEO's Business Listings database for the client's categories within `radiusKm` of the shop (needs the shop's pin CONFIRMED by the user) and keeps every shop it finds, flagging new ones. One live call: $0.012 plus $0.00036 a business, at most 150 businesses, so at most about $0.07 a pull. Switching on SPENDS: without confirm: true it returns only the cost. Off needs no confirm. Agree it with the user first.",
      inputSchema: { project: PROJECT, on: z.boolean(), radiusKm: z.number().int().min(1).max(100).optional().describe("Search radius around the shop (default 25)."), confirm: z.boolean().optional().describe("Must be true to switch on."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, on, radiusKm, confirm, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const cfg = normalizeArea({ ...(p.areaShops ?? {}), on, ...(radiusKm ? { radiusKm } : {}) });
      if (on && (!confirm || dryRun)) {
        const pl = await market(`area/plan?client=${q(p)}`).catch(() => null);
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: `All shops nearby would search ${cfg.radiusKm} km around the shop once a month: at most $${areaCostMax()} a pull (about $${areaCostPerMonth()} a month). ${p.homePoint?.confirmedAt ? "" : "The shop's pin is not confirmed yet: the user confirms it in Client → Location first. "}This spends money: pass confirm: true to switch it on.`,
          radiusKm: cfg.radiusKm,
          costMaxPerPullUsd: areaCostMax(),
          costPerMonthUsd: areaCostPerMonth(),
          ...(pl ? { categories: pl.categories?.names ?? [] } : {}),
        });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, areaShops: on ? { ...cfg, since: cur.areaShops?.on ? cur.areaShops.since ?? clock().now : clock().now } : { ...normalizeArea(cur.areaShops), on: false }, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(on ? `All shops nearby on (${cfg.radiusKm} km, about $${areaCostPerMonth()} a month at most).` : "All shops nearby off.", out) });
    }),
  );
}
