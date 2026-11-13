// Seed data for the baseline / "Since we started" checks: one client ("Demo Shop") with rank checks, map scans, two AI rounds, work and links dated
// relative to today, so the start date (40 days ago) always has data on both sides. Used by test/baseline_report_check.mjs and by hand for a look at the screens.
import path from "node:path";
import { openMarketStore } from "../../server/marketStore.mjs";
import { openAiStore } from "../../server/aiStore.mjs";

const DAY = 86_400_000;
export const todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
export const dayAt = (offset) => new Date(todayMs + offset * DAY).toISOString().slice(0, 10);
const at = (offset, hour = 10) => todayMs + offset * DAY + hour * 3_600_000;
export const START = dayAt(-40);

const org = (n) => Array.from({ length: 20 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: i + 1 === n ? "demo-shop.invalid" : `o${i}.invalid`, url: `https://${i + 1 === n ? "demo-shop.invalid" : `o${i}.invalid`}/` }));
const maps = (n, votes, rating) => Array.from({ length: 6 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: i + 1 === n ? "Demo Shop" : `Rival ${i}`, domain: i + 1 === n ? "demo-shop.invalid" : undefined, cid: i + 1 === n ? "c-you" : `r${i}`, ratingValue: i + 1 === n ? rating : 4.5, ratingVotes: i + 1 === n ? votes : 30, lat: 26.14, lng: -81.79 }));

export const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|tint", text: "Where can I get window tint in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|brand", text: "What do customers say about Demo Shop in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 },
];
export const project = (extra = {}) => ({
  id: "c1", name: "Demo Shop", client: "https://demo-shop.invalid/", createdAt: 1, updatedAt: 1, aiPrompts: PROMPTS, startedOn: START, startedAt: Date.parse(`${START}T00:00:00Z`),
  homePoint: { lat: 26.14, lng: -81.79 }, reportingClassification: { status: "seo", source: "test" }, ...extra,
});
export const vault = (p) => ({
  project: [p],
  trackedKeyword: [],
  workItem: [
    { id: "w1", projectId: "c1", kind: "title-meta", title: "Rewrite the ceramic title", status: "done", doneOn: dayAt(-60), createdAt: 1, updatedAt: 1 },
    { id: "w2", projectId: "c1", kind: "title-meta", title: "Rewrite the tint title", status: "done", doneOn: dayAt(-20), clientLine: "Rewrote the window tint page title.", createdAt: 1, updatedAt: 1 },
    { id: "w3", projectId: "c1", kind: "internal-links", title: "Link the tint page", status: "done", doneOn: dayAt(-5), createdAt: 1, updatedAt: 1 },
    { id: "w4", projectId: "c1", kind: "disavow", title: "Disavow file", status: "done", doneOn: dayAt(-3), createdAt: 1, updatedAt: 1 },
  ],
  linkPlanItem: [
    { id: "l1", projectId: "c1", month: dayAt(-30).slice(0, 7), targetPage: "https://demo-shop.invalid/", anchorType: "brand", status: "verified", liveAt: dayAt(-30), createdAt: 1, updatedAt: 1 },
    { id: "l2", projectId: "c1", month: dayAt(-80).slice(0, 7), targetPage: "https://demo-shop.invalid/", anchorType: "brand", status: "live", liveAt: dayAt(-80), createdAt: 1, updatedAt: 1 },
  ],
  annotation: [], issue: [], "~tombstones": [],
});


/** Fill the market and AI stores of a state directory (call before the server starts). */
export async function seedStores(stateDir) {
    const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    const put = (id, kind, kw, offset, items) => store.addCheck({ id, projectId: "c1", keyword: kw, kind, locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: at(offset), items, itemTypes: [kind] }, "schedule");
    // The first check is four days AFTER the start date: the baseline must say so.
    put("o1", "organic", "ceramic coating naples", -36, org(14));
    put("o2", "organic", "ceramic coating naples", -10, org(6));
    put("o3", "organic", "ceramic coating naples", -1, org(3));
    put("m1", "maps", "ceramic coating naples", -36, maps(5, 50, 4.7));
    put("m2", "maps", "ceramic coating naples", -1, maps(2, 64, 4.9));
    put("o4", "organic", "window tint naples", -36, org(25));
    put("o5", "organic", "window tint naples", -1, org(8));
    // Two scans of one keyword: the first is the baseline's, the newest is today's.
    for (const [id, offset, rank] of [["g1", -37, 15], ["g2", -2, 2]]) {
      store.createScan({ id, client: "c1", keyword: "ceramic coating naples", center: { lat: 26.14, lng: -81.79 }, size: 3, spacing: 1, zoom: 13, startedAt: at(offset) });
      store.addGridPoints(id, Array.from({ length: 9 }, (_, i) => ({ row: Math.floor(i / 3), col: i % 3, lat: 26.14, lng: -81.79, rank: i === 4 ? rank : rank + 3, top: [] })));
      store.finishScan(id, { status: "done", finishedAt: at(offset, 11) });
    }
    store.close?.();
    const { store: ai } = await openAiStore(path.join(stateDir, "ai", "ai.sqlite"));
    // Two rounds: the first (2 days after the start) names the shop in 1 of 4 counted answers; the newest in 3 of 4. The brand check is never counted.
    for (const [cycle, offset, namedIn] of [["a", -38, 1], ["b", -3, 3]]) {
      const runs = [];
      let n = 0;
      for (const promptId of ["ai|best", "ai|tint", "ai|brand"]) for (const platform of ["chatgpt", "gemini"]) runs.push({ id: `r-${cycle}-${promptId}-${platform}`, client: "c1", promptId, promptText: promptId, platform, sample: 0, kind: "cycle", cycleAt: at(offset) });
      ai.addRuns(runs, at(offset));
      for (const r of runs) {
        const counted = r.promptId !== "ai|brand";
        const mentioned = !counted || (n++ < namedIn);
        ai.complete(r.id, { analysis: { mentioned, rank: mentioned ? 2 : null, cited: false, citedUrls: [], competitors: [], named: [], snippet: mentioned ? "Demo Shop is a good option for this." : "Some other shops are well reviewed." }, parsed: { sources: [], fanOut: [], text: `The answer to ${r.promptId} on ${r.platform} (${cycle}).` } }, at(offset, 12));
      }
    }
    ai.close?.();
}
