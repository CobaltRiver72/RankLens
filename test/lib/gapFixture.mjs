// Hand-made data for the backlink gap's route and MCP tests (docs/COMP-GAP-PLAN.md Part B, contract §14): one client, two chosen
// competitors with stored links, one Google check, and the client's own links in the vault. Nothing real.
import path from "node:path";
import { openMarketStore } from "../../server/marketStore.mjs";

export const DAY = 86_400_000;
export const KW = "ceramic coating naples";
export const PAGE = "https://client.invalid/ceramic-coating/";
export const RIVAL_PAGE = "https://rival.invalid/ceramic-coating/";
export const RIVAL2_PAGE = "https://rival2.invalid/ceramic/";
export const P = { id: "p-gap", name: "Gap Test Detailer", client: "https://client.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: 1 }, serviceTerms: [KW] };
export const P2 = { id: "p-gap-off", name: "Sync Off", client: "https://other.invalid/", createdAt: 1, updatedAt: 1 };

/** The market store: one Google check, and the two competitors' links (DataForSEO pulls, with page rank and placement on some). */
export async function seedStore(stateDir, now = Date.now()) {
  const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
  const items = [
    { type: "organic", rankGroup: 1, domain: "rival.invalid", url: RIVAL_PAGE, title: "Rival" },
    { type: "organic", rankGroup: 2, domain: "rival2.invalid", url: RIVAL2_PAGE, title: "Rival 2" },
    { type: "organic", rankGroup: 5, domain: "client.invalid", url: PAGE, title: "Client" },
  ];
  store.addCheck({ id: "c1", projectId: P.id, keyword: KW, locationName: "Naples,Florida,United States", device: "desktop", depth: 20, itemTypes: ["organic"], checkedAt: now - DAY, items }, "schedule");
  const imp = (id, competitor, rows) => {
    store.beginImport({ id, project: P.id, competitor, tool: "dataforseo", report: "backlinks", now: now - DAY, source: "api" });
    store.addLinkRows(id, rows);
    store.commitImport(id);
  };
  imp("bl-rival", "rival.invalid", [
    { sourceUrl: "https://news-a.example/story", sourceDomain: "news-a.example", targetUrl: RIVAL_PAGE, anchor: "Rival Detailing", nofollow: false, domainRating: 60, rank: 500, pageRank: 400, placement: "article", firstSeen: "2026-01-01" },
    { sourceUrl: "https://news-a.example/home", sourceDomain: "news-a.example", targetUrl: "https://rival.invalid/", anchor: "home", nofollow: false, domainRating: 60, firstSeen: "2026-02-01" },
    { sourceUrl: "https://blog-b.example/p", sourceDomain: "blog-b.example", targetUrl: RIVAL_PAGE, anchor: "ceramic coating naples", nofollow: true, domainRating: 20, firstSeen: "2026-03-01" },
    { sourceUrl: "https://fresh.example/post", sourceDomain: "fresh.example", targetUrl: "https://rival.invalid/", anchor: "https://rival.invalid", nofollow: false, domainRating: 45, firstSeen: "2026-09-01" },
    { sourceUrl: "https://spam-c.example/p", sourceDomain: "spam-c.example", targetUrl: RIVAL_PAGE, anchor: "cheap seo", nofollow: false, domainRating: 3 },
  ]);
  imp("bl-rival2", "rival2.invalid", [
    { sourceUrl: "https://news-a.example/x", sourceDomain: "news-a.example", targetUrl: RIVAL2_PAGE, anchor: "Rival2", nofollow: false, domainRating: 60, firstSeen: "2026-01-05" },
    { sourceUrl: "https://blog-b.example/y", sourceDomain: "blog-b.example", targetUrl: RIVAL2_PAGE, anchor: "Rival2", nofollow: false, domainRating: 20, firstSeen: "2026-02-05" },
    { sourceUrl: "https://shared.example/z", sourceDomain: "shared.example", targetUrl: RIVAL2_PAGE, anchor: "ceramic coating naples", nofollow: false, domainRating: 41, firstSeen: "2026-03-05" },
    { sourceUrl: "https://spam-c.example/q", sourceDomain: "spam-c.example", targetUrl: RIVAL2_PAGE, anchor: "cheap seo", nofollow: false, domainRating: 3 },
  ]);
  store.close();
}

/** The vault: the client (Send to LinkMap on), a second one (off), the keyword with two chosen competitors, the client's own link. */
export function vaultBase() {
  return {
    project: [P, P2],
    trackedKeyword: [{ id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", pageUrl: PAGE, competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }, { domain: "rival2.invalid", chosenBy: "user", since: 1 }] }],
    sitePage: [{ id: "sp1", projectId: P.id, url: PAGE, urlKey: "client.invalid/ceramic-coating", kind: "service" }],
    servicePage: [],
    workItem: [],
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }],
    backlinkRow: [{ id: "br0", importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: "https://news-a.example/other", targetUrlRaw: PAGE, sourceUrlKey: "news-a.example/other", sourceUrlLenient: "news-a.example/other", sourceDomainKey: "news-a.example", sourceRegDomain: "news-a.example", targetUrlKey: "client.invalid/ceramic-coating", linkKey: "news-a.example/other client.invalid/ceramic-coating", anchor: "ceramic coating", domainRating: 60 }],
    domainFlag: [{ id: "spam-c.example", flag: "spam" }],
    annotation: [], issue: [], lmDecision: [], linkPlanItem: [], "~tombstones": [],
  };
}
