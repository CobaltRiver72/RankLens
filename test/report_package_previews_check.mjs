// Fix 15 on a real throwaway server: one October report per package (Level 1, Level 2, Level 4, Foundation, Clarity), built from the same seeded data.
// For each: no empty section or column, no "Not available yet", no AI where the package has none, continuous numbering, and the contents list and
// "Words used" match the page. Prints the section list per preview. Nothing is approved or sent; no paid call can run.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_package_previews_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import path from "node:path";
import { openAiStore } from "../server/aiStore.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { body, visible, checkPage } from "./lib/neverEmptyChecks.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const OCT = "2026-10";
// The usual seed has one AI round in October with 4 counted answers: too few to print. This adds a second October round, so an AI package has an AI section to keep.
async function seedWithOctoberAi(stateDir) {
  await seedStores(stateDir);
  const { store: ai } = await openAiStore(path.join(stateDir, "ai", "ai.sqlite"));
  const cycleAt = Date.parse("2026-10-20T10:00:00Z");
  const runs = [];
  for (const promptId of ["ai|best", "ai|tint"]) for (const platform of ["chatgpt", "gemini"]) for (const sample of [0, 1, 2]) runs.push({ id: `oct-${promptId}-${platform}-${sample}`, client: "c1", promptId, promptText: promptId, platform, sample, kind: "cycle", cycleAt });
  ai.addRuns(runs, cycleAt);
  runs.forEach((r, i) => ai.complete(r.id, { analysis: { mentioned: i % 2 === 0, rank: i % 2 === 0 ? 2 : null, cited: false, citedUrls: [], competitors: [], named: [], snippet: "x" }, parsed: { sources: [], fanOut: [], text: `October answer ${i}.` } }, cycleAt + 3_600_000));
  ai.close?.();
}
const srv = await startThrowawayServer({ beforeStart: seedWithOctoberAi });

try {
  const p = project({ startedOn: "2026-09-01", startedAt: Date.parse("2026-09-01T00:00:00Z") });
  const v = vault(p);
  const done = (id, kind, title, extra = {}) => ({ id, projectId: "c1", kind, title, status: "done", doneOn: "2026-10-08", createdAt: 1, updatedAt: 1, ...extra });
  v.trackedKeyword = [
    { id: "c1|ceramic coating naples", projectId: "c1", query: "ceramic coating naples", status: "active", addedAt: 1, location: "Naples, FL", tier: "money" },
    { id: "c1|window tint naples", projectId: "c1", query: "window tint naples", status: "active", addedAt: 1, location: "Naples, FL", tier: "money" },
  ];
  v.workItem = [
    done("o-blog", "blog", "Window tint laws in New York"),
    done("o-loc", "location-page", "Location page for Estero"),
    done("o-sch", "schema", "Add LocalBusiness schema"),
    done("o-int", "internal-links", "Link service pages"),
    done("o-ai1", "ai-sources", "Which sites AI tools cite"),
    done("o-cat", "gmb-categories", "Update categories"),
    done("o-pho", "gmb-photos", "Photos"),
    done("o-pos", "gmb-post", "Post 1"),
    done("o-map", "map-report", "Map report"),
    done("o-ai", "audit", "AI review", { clientLine: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop.", dedupeKey: "2026-10-oct-work-ai-review" }),
    // Fix 13: an old agency line that says we replied to reviews must never print
    done("o-rep", "gmb-reviews", "Reply to reviews", { clientLine: "Replied to 4 customer reviews on Google in October." }),
    // planned for November: a blog, a location page (website priorities) and a Google listing job
    { id: "n-blog", projectId: "c1", kind: "blog", title: "Plan a blog about wraps", clientLine: "Plan a blog about wraps.", status: "planned", plannedFor: "2026-11", createdAt: 1, updatedAt: 1 },
    { id: "n-loc", projectId: "c1", kind: "location-page", title: "Location page for Bonita Springs", clientLine: "Add a location page for Bonita Springs.", status: "planned", plannedFor: "2026-11", createdAt: 1, updatedAt: 1 },
    { id: "n-pho", projectId: "c1", kind: "gmb-photos", title: "New photos of finished cars", clientLine: "Add new photos of finished cars.", status: "planned", plannedFor: "2026-11", createdAt: 1, updatedAt: 1 },
  ];
  assert.equal((await srv.putVault(v)).status, 200);
  const api = (m, p2, b) => srv.app(m, p2, b);
  async function applyJson(route, bodyIn) {
    const dry = await api("POST", route, { ...bodyIn, dryRun: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.body));
    const real = await api("POST", route, { ...bodyIn, dryRun: false, previewToken: dry.body.previewToken });
    assert.equal(real.status, 200, JSON.stringify(real.body));
    return real.body;
  }
  const makePackage = async (name, scope) => (await applyJson("/api/packages", { name, reportType: "full", scope, allowances: {} })).after.id;
  // Each package starts before October ends, one day later than the last, so the newest assignment is the one October reads.
  let day = 2;
  const assign = (packageId) => applyJson("/api/client-package", { client: "c1", packageId, startDate: `2026-10-${String(day++).padStart(2, "0")}` });
  const build = async () => {
    const r = await api("POST", `/api/reports/build?client=c1&month=${OCT}`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 600));
    return r.body.report;
  };

  const out = {};
  for (const [name, scope, ai] of [["Level 1", "maps-only", false], ["Level 2", "maps-website", false], ["Level 4", "full", false], ["Foundation", "maps-website", true], ["Clarity", "full", true]]) {
    await assign(await makePackage(name, scope));
    const rep = await build();
    const html = rep.html ?? rep.page ?? "";
    const text = visible(html);
    assert.equal(rep.report.clientPackage.packageName, name);
    assert.equal(rep.report.clientPackage.aiInReport, ai, `${name}: AI in report`);

    const shape = checkPage(html, name, { ai });
    const { sections, toc: tocNames, terms, cards } = shape;
    assert.ok(sections.length >= 3, `${name}: has sections`);
    if (ai) assert.match(text, /Do AI tools name your shop\?/, `${name}: AI section`);

    // 6. website work: the package starts in October, so a Google Maps only client gets none of it
    if (scope === "maps-only") {
      assert.doesNotMatch(text, /Published a new blog post|Launched a new location page|business details so Google|stronger internal links|Plan a blog|Location page for Bonita/, `${name}: no website work`);
      assert.match(text, /Added new photos of your work/, `${name}: Google listing work stays`);
    } else assert.match(text, /Published a new blog post|business details so Google/, `${name}: website work shows`);
    // 7. Fix 13: nothing says we replied
    assert.doesNotMatch(text, /Replied to 4|replied to .* reviews on Google/i, `${name}: we never replied to reviews`);

    // 8. the list for the owner is there, and the client's page never says it
    const left = rep.report.leftOut ?? [];
    assert.ok(left.length > 0 && left.every((x) => x.label && x.why), `${name}: leftOut list`);
    if (!ai) assert.ok(left.some((x) => x.id === "ai" && new RegExp(`package ${name}`).test(x.why)), `${name}: leftOut says AI: package ${name}`);
    if (scope === "maps-only") assert.ok(left.some((x) => x.id === "website" && /Level 1/.test(x.why)), `${name}: leftOut says website: package`);
    assert.doesNotMatch(html, /Left out of this report|leftOut/, `${name}: the owner's list is not in the client's page`);

    out[name] = { sections: sections.map((s) => `${s.n}. ${s.title}`), toc: tocNames, words: terms, cards, left: left.map((x) => `${x.label} — ${x.why}`) };
    ok(`${name}: ${sections.length} sections, no empty part, numbering 1..${sections.length}, ${ai ? "AI kept" : "no AI"}, contents and Words used match`);
  }
  for (const [name, o] of Object.entries(out)) {
    console.log(`\n=== ${name} (October 2026) ===`);
    console.log("Sections:\n  " + o.sections.join("\n  "));
    console.log("Contents list: " + o.toc.filter((n) => n !== "Words used").join(" · ") + (o.toc.includes("Words used") ? " · Words used" : ""));
    console.log("Where you show up cards: " + o.cards);
    console.log("Words used: " + o.words.join(", "));
    console.log("Left out (owner only):\n  " + o.left.join("\n  "));
  }
} finally {
  await srv.stop();
}
console.log("\nreport_package_previews_check: passed");
