// The spam detector end to end, against invented clients in an in-memory
// IndexedDB.
//
// The classifier has its own test next door; this one exercises the part that
// decides whether an ALARM is raised, which is where the damage is in both
// directions. A false alarm on any of 35 ordinary small-business sites gets
// the feature switched off, and then it is not watching on the day it
// matters. A miss is the thing it exists to prevent.
//
// SAFETY: writes go to fake-indexeddb, gone when this process exits. Every
// business, town, domain and query below is invented.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/integrity_db_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { scanQueriesForSpam, checkSiteIntegrity } from "@/lib/integrity/check";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

const SITE = "https://rivertontint.example";
const HOST = "rivertontint.example";

type Q = [query: string, page: string | null, impressions: number];

async function seed(queries: Q[], opts: { pageLevel?: boolean; sitemapExtra?: string[] } = {}): Promise<void> {
  await db.delete();
  await db.open();
  await db.project.put({
    id: "p1",
    name: "Riverton Tint",
    client: HOST,
    createdAt: 0,
    business: {
      gmbName: "Riverton Tint",
      businessKind: "window-tint",
      description: "Window tinting, ceramic coating and paint protection film in Riverton.",
      website: `${SITE}/`,
      addressLocality: "Riverton",
      addressRegion: "Ohio",
    },
  } as never);
  await db.servicePage.bulkPut([
    { id: "s1", projectId: "p1", name: "Window Tinting", nameConfirmed: true, brands: ["XPEL"], createdAt: 0, updatedAt: 0 },
    { id: "s2", projectId: "p1", name: "Ceramic Coating", nameConfirmed: true, createdAt: 0, updatedAt: 0 },
  ]);
  const paths: [string, string][] = [["a", "/"], ["b", "/window-tinting/"], ["c", "/ceramic-coating/"]];
  (opts.sitemapExtra ?? []).forEach((p, i) => paths.push([`extra${i}`, p]));
  for (const [id, path] of paths) {
    await db.sitePage.put({
      id,
      projectId: "p1",
      url: `${SITE}${path}`,
      urlKey: `${HOST}${path === "/" ? "/" : path.replace(/\/$/, "")}`,
      kind: "service" as never,
      kindConfirmed: true,
      discoveredAt: 0,
    });
  }
  let n = 0;
  const byQuery = new Map<string, number>();
  const byPage = new Map<string, number>();
  for (const [q, page, imp] of queries) {
    byQuery.set(q, (byQuery.get(q) ?? 0) + imp);
    if (page) byPage.set(page, (byPage.get(page) ?? 0) + imp);
    if (opts.pageLevel && page) {
      await db.queryPageRow.put({ id: `x${++n}`, snapshotId: "sn1", projectId: "p1", query: q, page, clicks: 0, impressions: imp, ctr: 0, position: 20 });
    }
  }
  for (const [q, imp] of byQuery) {
    await db.queryRow.put({ id: `q${++n}`, snapshotId: "sn1", projectId: "p1", query: q, clicks: 0, impressions: imp, ctr: 0, position: 20, branded: false, intent: "info" as never });
  }
  for (const [page, imp] of byPage) {
    await db.pageRow.put({ id: `p${++n}`, snapshotId: "sn1", projectId: "p1", page, clicks: 0, impressions: imp, ctr: 0, position: 20 });
  }
}

/** Ordinary traffic for a tint shop — the background every case sits on. */
const NORMAL: Q[] = [
  ["window tint riverton", `${SITE}/window-tinting/`, 900],
  ["ceramic coating cost", `${SITE}/ceramic-coating/`, 400],
  ["best window tint near me", `${SITE}/window-tinting/`, 300],
  ["xpel ppf riverton", `${SITE}/`, 120],
];

async function main(): Promise<void> {
  console.log("the compromise this was written for");
  await seed(
    [
      ...NORMAL,
      ["arwahtoto", `${SITE}/contact/`, 41000],
      ["situs togel resmi", `${SITE}/contact/`, 13000],
      ["contact riverton tint", `${SITE}/contact/`, 80],
    ],
    { pageLevel: true },
  );
  {
    const g = await scanQueriesForSpam("p1", "sn1");
    assert(g.alarm, "the gate raises the alarm");
    assert(!g.unnamedCluster, "and it is a NAMED family, not an unknown cluster");
    assert(g.hits.length === 2, `both spam queries are hits (got ${g.hits.length})`);
    const r = await checkSiteIntegrity("p1", "sn1");
    assert(r.coverage === "page-level", "keyword-by-page data is used when present");
    assert(r.flagged.length === 1, `exactly one page is flagged (got ${r.flagged.length})`);
    assert(r.flagged[0].page.endsWith("/contact/"), "and it is the compromised one");
    assert(r.flagged[0].severity === "alarm", "at alarm severity");
    assert(r.flagged[0].inSitemap === false, "noting the sitemap does not list it");
    assert(
      !r.flagged.some((f) => f.page.includes("window-tinting")),
      "the legitimate service page is NOT flagged",
    );
  }

  console.log("\nan injected page the sitemap lists does not vouch for its own spam");
  // WordPress sitemap plugins list injected posts on their own. The check used
  // to learn every word of "/slot-gacor-hari-ini/" as this business's
  // vocabulary, and the alarm went silent.
  await seed(
    [
      ...NORMAL,
      ["slot gacor hari ini", `${SITE}/slot-gacor-hari-ini/`, 400],
      ["situs slot gacor", `${SITE}/slot-gacor-hari-ini/`, 300],
      ["slot gacor maxwin", `${SITE}/slot-gacor-hari-ini/`, 200],
    ],
    { pageLevel: true, sitemapExtra: ["/slot-gacor-hari-ini/"] },
  );
  {
    const g = await scanQueriesForSpam("p1", "sn1");
    assert(g.alarm, "the gate still raises the alarm");
    assert(g.hits.length === 3, `all three spam queries are hits (got ${g.hits.length})`);
    const r = await checkSiteIntegrity("p1", "sn1");
    assert(
      r.flagged.length === 1 && r.flagged[0].page.endsWith("/slot-gacor-hari-ini/"),
      "and the injected page is the one flagged",
    );
    assert(r.flagged[0]?.inSitemap === true, "even though the sitemap lists it");
  }

  console.log("\nordinary traffic raises nothing at all");
  await seed([...NORMAL, ["slotted rotors", `${SITE}/`, 1], ["ford escort tint", `${SITE}/window-tinting/`, 12]], { pageLevel: true });
  {
    const g = await scanQueriesForSpam("p1", "sn1");
    assert(!g.alarm, "no alarm for brake and model-name queries");
    assert(g.hits.length === 0, "and no query is treated as spam");
  }

  console.log("\none tiny hit is below the floor, three are not");
  await seed([...NORMAL, ["slot", `${SITE}/`, 2]]);
  assert(!(await scanQueriesForSpam("p1", "sn1")).alarm, "a single 2-impression hit does not raise the alarm");
  await seed([...NORMAL, ["slot", `${SITE}/`, 2], ["casino", `${SITE}/`, 2], ["judi", `${SITE}/`, 2]]);
  assert((await scanQueriesForSpam("p1", "sn1")).alarm, "three distinct spam queries do, at any volume");
  await seed([...NORMAL, ["arwahtoto", `${SITE}/`, 4000]]);
  assert((await scanQueriesForSpam("p1", "sn1")).alarm, "and one large hit does");

  console.log("\na family the word list has never heard of is still caught");
  {
    // Injected loan-broker spam. Not one word of it is in SPAM_FAMILIES.
    const junk: Q[] = [];
    for (let i = 0; i < 24; i++) junk.push([`pinjaman online cepat cair ${i}`, `${SITE}/about/`, 300]);
    await seed([...NORMAL, ...junk], { pageLevel: true });
    const g = await scanQueriesForSpam("p1", "sn1");
    assert(g.alarm, "the foreign-vocabulary cluster raises the alarm");
    assert(g.unnamedCluster, "and says it is an unknown cluster, not a named vertical");
    assert(g.hits.length === 0, "with no named-family hits to show");
    const r = await checkSiteIntegrity("p1", "sn1");
    assert(r.flagged.length === 1 && r.flagged[0].page.endsWith("/about/"), "and the page is still found");
    assert(r.flagged[0].severity === "warning", "at warning severity — a symptom, not a diagnosis");
  }

  console.log("\nit says when it cannot see which page");
  await seed([...NORMAL, ["arwahtoto", `${SITE}/contact/`, 41000]]); // no queryPageRow
  {
    const r = await checkSiteIntegrity("p1", "sn1");
    assert(r.coverage === "site-level", "without keyword-by-page data the coverage says so");
    assert(r.flagged.length === 0, "no page is attributed");
    assert(r.siteQueries.length === 1, "but the words are still reported");
  }

  await db.delete();
  console.log(failures === 0 ? "\nAll integrity (db) checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
