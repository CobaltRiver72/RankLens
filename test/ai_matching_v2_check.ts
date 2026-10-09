// Matching rules v2 (2026-10-08): "So Fresh & So Clean" is "So Fresh So Clean". The first real SFSC run had ChatGPT list the client
// as "So Fresh & So Clean" (#5 in its table) while RankLens counted it as not named: "&" becomes "and", which the name variants
// didn't have. The matcher now allows an "and" between a name's words, and the server re-reads stored answers once with the new rules.
import assert from "node:assert/strict";
import { ANALYSIS_VERSION, analyzeAnswer, clientIdentity, competitorIdentity, isBrandPrompt } from "../src/lib/ai/identity.ts";
import { openAiStore } from "../server/aiStore.mjs";
import { createAiScheduler } from "../server/aiScheduler.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const client = clientIdentity({ name: "So Fresh So Clean Detailers", domain: "sofreshsocleandetailers.com" });
const rival = competitorIdentity({ domain: "detailersofnaples.com", names: ["Detailers of Naples, LLC"] });
const read = (text: string, entities: any[] = []) => analyzeAnswer({ text, entities, sources: [], fanOut: [] }, client, [rival]);

assert.equal(ANALYSIS_VERSION, 4);
{
  const a = read("| 1 | **Detailers of Naples** | Best overall |\n| 5 | **So Fresh & So Clean** | Excellent detailing |");
  assert.equal(a.mentioned, true, "'So Fresh & So Clean' names the client");
  assert.equal(a.rank, 2);
  assert.equal(a.competitors[0].mentioned, true);
  assert.equal(read("Call So Fresh and So Clean Detailers today.").mentioned, true);
  assert.equal(read("So Fresh So Clean is great").mentioned, true, "the plain form still matches");
  assert.equal(read("x", [{ name: "So Fresh & So Clean Detailers", kind: "local" }]).mentioned, true, "a listed business written with '&'");
  assert.equal(read("so fresh, but not so clean").mentioned, false, "no false hit");
  assert.equal(read("Fresh and Clean Detailing").mentioned, false, "another business is not the client");
  ok("an 'and' (or '&') between a name's words is optional, in text and in listed businesses; no false hits");
}

// The server re-reads stored answers once when the rules change.
{
  const opened = await openAiStore(":memory:");
  const store = (opened as any).store;
  const at = Date.UTC(2026, 9, 7);
  const md = "| 1 | **DON Ceramic Studio** | x |\n| 5 | **So Fresh & So Clean** | y |";
  store.addRuns([{ id: "r1", client: "c", promptId: "p", promptText: "best ceramic coating in Naples", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt: at }], at);
  store.markPosted("r1", { taskId: "t1", endpoint: "e" }, at);
  // What v1 stored: the client not named.
  store.complete("r1", { analysis: { mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [], named: [{ name: "DON Ceramic Studio", who: "detailersofnaples.com" }], snippet: null }, parsed: { text: md, entities: [], sources: [], fanOut: [], searchResults: [] } }, at + 1000);
  const before = store.rows("c")[0];
  assert.equal(before.mentioned, false);

  const tables = {
    project: [{ id: "c", name: "So Fresh So Clean Detailers", client: "https://sofreshsocleandetailers.com/", createdAt: 1, updatedAt: 1, competitorDomains: ["detailersofnaples.com"], aiTracking: { on: false } }],
    trackedKeyword: [],
  };
  const sched = createAiScheduler({ vault: { read: async () => ({ mtimeMs: 1, tables }) } as never, store, spend: { reserve: async () => ({ ok: false, reason: "test" }) } as never, env: {} as never, now: () => at + 2000, fetchImpl: (async () => { throw new Error("no network in this test"); }) as never, log: { warn() {}, info() {} } as never });
  const t1: any = await sched.tick({ noPlan: true });
  assert.equal(t1.reread, 1, "one stored answer re-read");
  const after = store.rows("c")[0];
  assert.equal(after.mentioned, true, "now counted as named");
  assert.equal(after.rank, 2);
  assert.equal(store.meta("analysisVersion"), "4");
  // A competitor matched by its WEBSITE when first read (its listed name alone doesn't match) keeps the match after the re-read.
  assert.equal(after.competitors.find((c: any) => c.key === "detailersofnaples.com")?.mentioned, true, "the competitor's match by website survives the re-read");
  const t2: any = await sched.tick({ noPlan: true });
  assert.equal(t2.reread, undefined, "only once per rules version");
  ok("stored answers are re-read once with the new rules (free: no provider is asked), and the client's mention is counted");
}
// Brand checks (2026-10-07): a prompt naming the client is never counted (the AIs name a business when asked about it by name).
{
  const b = (text: string, kind = "commercial") => isBrandPrompt({ text, kind }, client);
  assert.equal(b("Is So Fresh So Clean Detailers good for ceramic coating in Naples?", "brand"), true);
  assert.equal(b("So Fresh So Clean Detailers vs Naples Ceramic Coatings: which is better?", "compare"), true, "a compare naming the client");
  assert.equal(b("So Fresh & So Clean or Detailers of Naples?", "compare"), true, "written with '&'");
  assert.equal(b("Reviews of sofreshsocleandetailers.com", "question"), true, "its website");
  assert.equal(b("Tell me about this shop", "brand"), true, "kind brand, even without the name");
  assert.equal(b("Who is the best for ceramic coating in Naples, FL?"), false);
  assert.equal(b("Detailers of Naples vs Ceramic Pro Naples", "compare"), false, "a compare of two competitors is not about the client");
  assert.equal(b("How fresh and clean does a ceramic coating keep a car?", "question"), false, "no false hit");
  ok("a brand check: kind 'brand', or a prompt naming the client (name, '&' form, website); a prompt without its name is counted");
}
// v4 (2026-10-09): SFSC's real AI Overview listed Naples Ceramic Coatings, Ceramic Pro Naples, then SFSC as Google place cards; v3 said
// "#1" because it knew those two competitors only by website. And ChatGPT's "Detailers of Naples, LLC" was not detailersofnaples.com.
{
  const byWebsite = ["naplesceramiccoatings.com", "ceramicpronaples.com", "detailersofnaples.com", "ceramicpro.com"].map((domain) => competitorIdentity({ domain }));
  const card = (title: string, n: number) => ({ domain: "google.com", url: `https://www.google.com/searchviewer/10?svid=x${n}&sa=X`, title, rank: n });
  const md = "**[Naples Ceramic Coatings](https://www.google.com/searchviewer/10?svid=x1)** leads, alongside **[Ceramic Pro Naples](https://www.google.com/searchviewer/10?svid=x2)** and **[So Fresh & So Clean Detailers](https://www.google.com/searchviewer/10?svid=x3)**.";
  const a = analyzeAnswer({ text: md, entities: [], sources: [card("Naples Ceramic Coatings", 1), card("Ceramic Pro Naples", 2), card("So Fresh & So Clean Detailers", 3)], fanOut: [] }, client, byWebsite);
  assert.equal(a.rank, 3, "third, as Google listed it");
  assert.deepEqual(a.named.map((x) => x.who), ["naplesceramiccoatings.com", "ceramicpronaples.com", "client"]);
  assert.equal(a.competitors.find((c) => c.key === "ceramicpro.com")!.mentioned, false, "the national brand's website is not 'Ceramic Pro Naples'");
  const g = analyzeAnswer({ text: "x", entities: [{ name: "Detailers of Naples, LLC", kind: "local" }, { name: "DC Auto Pros", kind: "local" }], sources: [{ domain: "detailersofnaples.com", url: "https://detailersofnaples.com/tesla", rank: 1 }], fanOut: [] }, client, byWebsite);
  assert.deepEqual(g.named, [{ name: "Detailers of Naples, LLC", who: "detailersofnaples.com" }, { name: "DC Auto Pros", who: null }], "one business, not two");
  const plainLink = analyzeAnswer({ text: "See yelp", entities: [], sources: [{ domain: "google.com", url: "https://www.google.com/search?q=x", title: "Some search", rank: 1 }], fanOut: [] }, client, byWebsite);
  assert.deepEqual(plainLink.named, [], "a Google search link is not a place card");
  ok("v4: Google's place cards are the answer's list in order (SFSC third, not first); a listed name that spells a competitor's website is that competitor");
}
console.log("ai matching v2 checks passed");
