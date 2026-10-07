// The site plan's rules (docs/LINKMAP-API-CONTRACT.md §10), pure: the page windows, the validation of a posted plan (no chains, own domain, inlinks),
// the cards with RankLens's own red check, the Work Plan item, the redirect lines, the verification of a live trace. No server, nothing real.
// Run: node test/site_plan_check.mjs
import assert from "node:assert/strict";
import { WINDOW_NAMES, foldKey, mergeMetrics, windowsFor } from "../src/lib/gsc/pageWindows.ts";
import { PlanError, checkSitePlanPayload, planCards, planSig, redirectLines, riskOf, toVerify, verifyRedirect, workInputOf, cardKey } from "../src/lib/siteplan/plan.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const D = "example.com";
const u = (p) => `https://www.example.com${p}`;

// --- windows and folding ------------------------------------------------------------------------------------------------------------
{
  const w = windowsFor({ from: "2025-06-01", to: "2026-10-04" });
  assert.deepEqual(w.map((x) => x.name), [...WINDOW_NAMES]);
  assert.deepEqual([w[0].start, w[0].end, w[0].days, w[0].partial], ["2026-09-07", "2026-10-04", 28, false]);
  assert.deepEqual([w[1].start, w[1].days], ["2026-07-07", 90]);
  assert.deepEqual([w[2].start, w[2].days, w[2].partial], ["2025-10-05", 365, false]);
  assert.equal(w[3].start, "2025-06-01");
  const short = windowsFor({ from: "2026-06-01", to: "2026-10-04" });
  assert.equal(short[2].partial, true, "12 months asked, 126 days stored");
  assert.equal(short[2].start, "2026-06-01");
  assert.match(short[2].note, /covers 126 of 365 days/);
  assert.equal(short[0].partial, false);
  assert.equal(foldKey("https://WWW.Example.com/Area/Naples/?utm_source=x#top"), "example.com/area/naples");
  assert.equal(foldKey("http://example.com/area/naples/index.html"), "example.com/area/naples");
  assert.equal(foldKey("https://example.com/"), "example.com/");
  assert.equal(foldKey("https://example.com/a?b=1"), "example.com/a", "a query string is folded away");
  assert.equal(foldKey("mailto:a@b.com"), null);
  assert.deepEqual(mergeMetrics([{ clicks: 2, impressions: 100, position: 10 }, { clicks: 0, impressions: 300, position: 20 }]), { clicks: 2, impressions: 400, ctr: 0.005, position: 17.5 }, "position weighted by impressions");
  assert.deepEqual(mergeMetrics([]), { clicks: 0, impressions: 0, ctr: 0, position: null });
  ok("windows: 28 / 90 / 365 days ending at the last settled day, clamped (and said so) when the history is shorter; URL variants fold to one page; position is impression-weighted");
}

// --- validation (§10.3) ----------------------------------------------------------------------------------------------------------------
const good = () => ({
  schemaVersion: 1,
  estimate: true,
  pages: [
    { url: u("/area-we-serve/estero-fl/ceramic-coatings/"), action: "delete_301", target: u("/area-we-serve/estero-fl/"), reason: "No clicks, same words as the city page.", evidence: { clicks: { d90: 0, lifetime: 3 } }, inlinksToFix: [{ from: u("/area-we-serve/"), anchor: "ceramic coating in Estero", newTarget: u("/area-we-serve/estero-fl/") }], targetStatus: 200 },
    { url: u("/area-we-serve/estero-fl/"), action: "keep", reason: "Earns clicks." },
    { url: u("/blog/old/"), action: "merge", target: u("/blog/new/"), reason: "Same topic.", inlinksToFix: [], targetStatus: 200 },
    { url: u("/about/"), action: "improve", reason: "Thin." },
  ],
});
const refused = (payload, re, label) => {
  assert.throws(() => checkSitePlanPayload(payload, { domain: D }), (e) => e instanceof PlanError && e.status === 422 && e.code === "invalid-plan" && re.test(e.message), label);
};
{
  assert.ok(checkSitePlanPayload(good(), { domain: D }));
  const bad = (fn) => {
    const p = good();
    fn(p);
    return p;
  };
  refused(bad((p) => (p.pages[0].url = "https://rival.com/x/")), /not on the client's own site/, "1. a page on another site");
  refused(bad((p) => (p.pages[0].target = "https://rival.com/x/")), /target https:\/\/rival.com\/x\/ is not on the client's own site/, "1. a target on another site");
  refused(bad((p) => delete p.pages[0].target), /needs a target page/, "2. a target for delete_301");
  refused(bad((p) => delete p.pages[2].target), /needs a target page/, "2. a target for merge");
  // 3. no chains
  refused(bad((p) => (p.pages[0].target = u("/blog/old/"))), /redirect chain/, "3. the target is itself merged: a chain");
  refused(bad((p) => (p.pages[1].action = "delete_301") && (p.pages[1].target = u("/about/")) && (p.pages[1].inlinksToFix = []) && (p.pages[1].targetStatus = 200)), /itself planned to be deleted/, "3. the target is itself deleted");
  refused(bad((p) => (p.pages[0].target = u("/area-we-serve/estero-fl/ceramic-coatings/"))), /can't be redirected to itself/, "a page redirected to itself");
  refused(bad((p) => (p.pages[0].targetStatus = 404)), /targetStatus must be 200/, "3. the target must answer 200");
  refused(bad((p) => delete p.pages[0].targetStatus), /targetStatus must be 200/, "3. no status given");
  // 4. inlinks
  refused(bad((p) => delete p.pages[0].inlinksToFix), /inlinksToFix is required/, "4. inlinksToFix is required (may be empty)");
  refused(bad((p) => (p.pages[0].inlinksToFix[0].newTarget = u("/blog/old/"))), /newTarget .* is itself planned to be merged/, "4. a newTarget that is a chain");
  refused(bad((p) => (p.pages[0].inlinksToFix[0].newTarget = p.pages[0].url)), /newTarget is the page being removed/, "4. a link pointed back at the removed page");
  refused(bad((p) => (p.pages[0].inlinksToFix[0].from = p.pages[0].inlinksToFix[0].newTarget)), /no page links to itself/, "4. a link that would point at its own page");
  refused(bad((p) => (p.pages[0].inlinksToFix[0].from = "https://rival.com/x/")), /from .* is not on the client's own site/, "4. a link from another site");
  refused(bad((p) => delete p.pages[0].inlinksToFix[0].anchor), /needs from, anchor and newTarget/, "4. an entry missing its anchor");
  // 5. the hard rules
  refused(bad((p) => (p.pages[3].reason = "Rewrite it, as ShopPositioner suggested")), /breaks a RankLens rule/, "5. the agency's name");
  refused(bad((p) => (p.pages[3].reason = "Disavow the spammy links to it")), /breaks a RankLens rule/, "5. disavow");
  // shape
  refused(bad((p) => (p.pages[3].action = "nuke")), /action must be one of/, "an unknown action");
  refused(bad((p) => (p.pages[3].reason = "")), /reason in plain words/, "no reason");
  refused(bad((p) => p.pages.push({ ...p.pages[3] })), /appears twice/, "the same page twice");
  refused({ schemaVersion: 2, pages: [] }, /schemaVersion/, "schemaVersion");
  refused({ schemaVersion: 1, pages: Array.from({ length: 501 }, (_, i) => ({ url: u(`/p${i}/`), action: "keep", reason: "x" })) }, /at most 500/, "too many pages");
  assert.throws(() => checkSitePlanPayload(good(), { domain: null }), PlanError, "a client with no domain: nothing can be on its site");
  // a target not in the payload at all is allowed (LinkMap checked it); a keep / improve page may name a target that is ignored
  const alone = good();
  alone.pages[0].target = u("/somewhere-else/");
  assert.ok(checkSitePlanPayload(alone, { domain: D }));
  ok("validation: own domain, a target where one is needed, NO redirect chains (in targets and in inlinks), targetStatus 200, inlinksToFix required, the hard rules: each refused with 422 and the reason");
}

// --- cards -------------------------------------------------------------------------------------------------------------------------
const T0 = Date.parse("2026-10-07T10:00:00Z");
const result = (payload, subjectKey = "site_plan|c1|aaa", scoredAt = T0) => ({ subjectKey, scoredAt, payload });
const facts = (over = {}) => new Map(Object.entries({ "www.example.com/area-we-serve/estero-fl/ceramic-coatings": undefined }).map(() => ["x", {}]).concat([[foldKey(u("/area-we-serve/estero-fl/ceramic-coatings/")), { gscReady: true, clicks12m: 1, clicksLifetime: 3, referringDomains: 0, ...over }]]));
{
  const cards = planCards("c1", [result(good())], { facts: facts() });
  assert.deepEqual(cards.map((c) => [c.action, c.state]), [["delete_301", "pending"], ["merge", "pending"], ["improve", "pending"], ["keep", "pending"]], "removals first, then improvements, keep last");
  const c = cards[0];
  assert.equal(c.key, `siteplan|${foldKey(c.url)}`);
  assert.equal(c.risk.red, false, "3 clicks and no backlinks: safe");
  // the red check is RankLens's own
  assert.equal(riskOf("delete_301", { gscReady: true, clicks12m: 9, clicksLifetime: 10, referringDomains: 0 }).red, true, "10 clicks lifetime is real clicks");
  assert.equal(riskOf("delete_301", { gscReady: true, clicks12m: 0, clicksLifetime: 9, referringDomains: 0 }).red, false);
  assert.match(riskOf("delete_301", { gscReady: true, clicks12m: 0, clicksLifetime: 0, referringDomains: 1 }).reasons[0], /1 other site links to this page/);
  assert.equal(riskOf("merge", { gscReady: true, clicks12m: 0, clicksLifetime: 0, referringDomains: 2 }).red, true, "a merge removes the page too");
  assert.equal(riskOf("improve", { gscReady: true, clicks12m: 500, clicksLifetime: 500, referringDomains: 9 }).red, false, "improving removes nothing");
  assert.equal(riskOf("delete_301", undefined).red, true, "no data: can't tell, so red");
  assert.match(riskOf("delete_301", { gscReady: false, clicks12m: null, clicksLifetime: null, referringDomains: 0 }).reasons[0], /no synced Search Console history/);
  assert.match(riskOf("delete_301", { gscReady: true, clicks12m: 0, clicksLifetime: 0, referringDomains: null }).reasons[0], /no backlink data/);
  const lie = riskOf("delete_301", { gscReady: true, clicks12m: 0, clicksLifetime: 0, referringDomains: 0 }, { clicks: { lifetime: 0 }, backlinks: { referringDomains: 0 } });
  assert.equal(lie.red, false, "LinkMap's own zeros can't make a page safe or red: RankLens's numbers decide");
  assert.equal(riskOf("delete_301", { gscReady: true, clicks12m: 0, clicksLifetime: 0, referringDomains: 0 }, { clicks: { lifetime: 40 } }).red, true, "LinkMap saying there are clicks adds a reason");
  const red = planCards("c1", [result(good())], { facts: facts({ clicksLifetime: 12, referringDomains: 3 }) })[0];
  assert.equal(red.risk.red, true);
  assert.match(red.risk.reasons.join(" "), /12 clicks from Google/);
  ok("cards: removals first; the red check uses RankLens's own Search Console and backlink numbers (10 lifetime clicks or one referring domain, or no data to tell), and applies to merge as well as delete_301");

  // states
  const key = c.key;
  const row = (state, sig) => ({ projectId: "c1", key, state, ...(sig ? { sig } : {}) });
  const sig = planSig("delete_301", u("/area-we-serve/estero-fl/"));
  const work = (status) => ({ id: "wi|lmd|c1|" + key, projectId: "c1", dedupeKey: key, status });
  assert.equal(planCards("c1", [result(good())], { rows: [row("approved", sig)], work: [work("planned")] })[0].state, "approved");
  assert.equal(planCards("c1", [result(good())], { rows: [row("approved", sig)], work: [work("done")] })[0].state, "done");
  assert.equal(planCards("c1", [result(good())], { rows: [row("rejected", sig)] })[0].state, "rejected");
  const ver = new Map([[c.urlKey, { verdict: "ok", checkedAt: 1, detail: "", targetKey: foldKey(u("/area-we-serve/estero-fl/")) }]]);
  assert.equal(planCards("c1", [result(good())], { rows: [row("approved", sig)], work: [work("done")], verifications: ver })[0].state, "verified");
  assert.equal(planCards("c1", [result(good())], { rows: [row("rejected", sig)], verifications: ver })[0].state, "rejected", "a rejected card is not verified whatever an old trace says");
  const changed = good();
  changed.pages[0].target = u("/other-target/");
  const after = planCards("c1", [result(changed)], { rows: [row("rejected", sig)] })[0];
  assert.equal(after.state, "pending", "the plan changed after the owner's answer: asked again");
  assert.equal(after.changedSince, "rejected");
  // the newest plan of a page set wins; a page in an older set stays when the newer set doesn't hold it
  const newer = { schemaVersion: 1, pages: [{ url: u("/area-we-serve/estero-fl/ceramic-coatings/"), action: "keep", reason: "Changed my mind." }] };
  const two = planCards("c1", [result(good(), "site_plan|c1|aaa", T0), result(newer, "site_plan|c1|aaa", T0 + 1000)]);
  assert.equal(two.find((x) => x.urlKey === c.urlKey).action, "keep", "a re-plan of the same set replaces the old one");
  const other = planCards("c1", [result(good(), "site_plan|c1|aaa", T0), result(newer, "site_plan|c1|bbb", T0 + 1000)]);
  assert.equal(other.find((x) => x.urlKey === c.urlKey).action, "keep", "a page in two sets takes the newest");
  assert.equal(other.length, 4, "and the older set's other pages stay");
  // a chain only another plan shows
  const rm = { schemaVersion: 1, pages: [{ url: u("/area-we-serve/estero-fl/"), action: "delete_301", target: u("/area-we-serve/"), reason: "x", inlinksToFix: [], targetStatus: 200 }] };
  const chain = planCards("c1", [result(good(), "site_plan|c1|aaa", T0), result(rm, "site_plan|c1|bbb", T0 + 1000)]);
  assert.match(chain.find((x) => x.action === "delete_301" && x.url.includes("ceramic")).warnings[0], /redirect chain/);
  ok("states: pending, approved, rejected, done (work item done), verified (a live check passed); a changed plan asks again; the newest plan of a set wins; a chain across two plans is a warning");

  // work item and redirect list
  const w = workInputOf(red);
  assert.equal(w.dedupeKey, key);
  assert.equal(w.kind, "redirect");
  assert.equal(w.source, "linkmap");
  assert.match(w.title, /^301 \/area-we-serve\/estero-fl\/ceramic-coatings\/ → \/area-we-serve\/estero-fl\/ and change 1 link$/);
  assert.match(w.notes, /301 it → https:\/\/www.example.com\/area-we-serve\/estero-fl\/, and change these links:\n- on https:\/\/www.example.com\/area-we-serve\/: the link "ceramic coating in Estero" → https:\/\/www.example.com\/area-we-serve\/estero-fl\//);
  assert.match(w.notes, /Careful: 12 clicks from Google/);
  assert.equal(workInputOf(cards.find((x) => x.action === "improve"), [{ what: "Add a paint correction section", why: "3 of 4 competitors have one" }]).kind, "copy");
  assert.match(workInputOf(cards.find((x) => x.action === "improve"), [{ what: "Add a paint correction section", why: "3 of 4 competitors have one" }]).notes, /Add a paint correction section \(3 of 4 competitors have one\)/);
  assert.equal(cardKey("example.com/x"), "siteplan|example.com/x");
  const approved = cards.map((x) => ({ ...x, state: x.action === "keep" ? "pending" : "approved" }));
  assert.deepEqual(redirectLines(approved), [`${u("/area-we-serve/estero-fl/ceramic-coatings/")} → ${u("/area-we-serve/estero-fl/")}`, `${u("/blog/old/")} → ${u("/blog/new/")}`]);
  assert.deepEqual(redirectLines(cards), [], "nothing approved, nothing to copy");
  assert.equal(toVerify(approved).length, 2);
  ok("work item: kind redirect, '301 <from> → <to>, and change these links:' with each inlink, the red warning carried; improve → copy with the page's changes; the redirect list is one line per approved 301");
}

// --- the review's fixes: chains across plans, stale verifications (docs/REVIEW-2026-10-08-siteplan-reports.md) -----------------------------------
{
  const { chainWarnings } = await import("../src/lib/siteplan/plan.ts");
  const mk = (page, target, extra = {}) => ({ url: u(page), action: "delete_301", target: u(target), reason: "x", inlinksToFix: [], targetStatus: 200, ...extra });
  const plan = (pages) => ({ schemaVersion: 1, pages });
  const rowFor = (page, target, state = "approved", at = 100) => ({ projectId: "c1", key: cardKey(foldKey(u(page))), state, sig: planSig("delete_301", u(target)), at });
  const cardsOf = (results, o = {}) => planCards("c1", results, o);
  const by = (cards, page) => cards.find((c) => c.url === u(page));

  // #1: A → B approved in plan 1; plan 2 says B → C. B may not be approved, and neither redirect goes on the copy or verify lists.
  const p1 = result(plan([mk("/a/", "/b/"), { url: u("/b/"), action: "keep", reason: "stays" }]), "site_plan|c1|one", T0);
  const p2 = result(plan([mk("/b/", "/c/")]), "site_plan|c1|two", T0 + 1000);
  const before = cardsOf([p1, p2], { rows: [] });
  assert.match(by(before, "/a/").warnings[0], /target page is itself planned/, "A's target B is removed by plan 2: A can't be approved either");
  const approvedA = cardsOf([p1, p2], { rows: [rowFor("/a/", "/b/")] });
  const b = by(approvedA, "/b/");
  assert.match(b.warnings.join(" "), /An approved 301 from http.*\/a\/ points at this page/, "B is the target of an approved 301");
  assert.equal(b.state, "pending");
  assert.deepEqual(redirectLines(approvedA), [], "the chain is on neither line: A → B is held back while B → C is proposed");
  assert.equal(toVerify(approvedA).length, 0, "nor is it checked");
  const { approveBlock } = await import("../src/lib/siteplan/plan.ts");
  assert.equal(approveBlock(b, true).code, "chain", "approval is blocked, even with the red acknowledgement");
  // both approved before the check existed: both held back, nothing copied
  const both = cardsOf([p1, p2], { rows: [rowFor("/a/", "/b/"), rowFor("/b/", "/c/")] });
  assert.equal(by(both, "/a/").warnings.length > 0 && by(both, "/b/").warnings.length > 0, true);
  assert.deepEqual(redirectLines(both), []);
  // the same page set (same plan) stays validated by checkSitePlanPayload; a clean pair of plans shows no warning
  const clean = cardsOf([result(plan([mk("/a/", "/b/")]), "site_plan|c1|one", T0), result(plan([mk("/x/", "/y/")]), "site_plan|c1|two", T0 + 1)], { rows: [rowFor("/a/", "/b/"), rowFor("/x/", "/y/")] });
  assert.deepEqual(clean.map((c) => c.warnings.length), [0, 0]);
  assert.deepEqual(redirectLines(clean).length, 2);
  // a loop across plans (A → B, B → A) warns both
  const loop = cardsOf([result(plan([mk("/a/", "/b/")]), "site_plan|c1|one", T0), result(plan([mk("/b/", "/a/")]), "site_plan|c1|two", T0 + 1)], { rows: [rowFor("/a/", "/b/")] });
  assert.ok(loop.every((c) => c.warnings.length > 0));
  // the app's local re-check with its own answers
  const local = chainWarnings(by(cardsOf([p1, p2]), "/a/") && cardsOf([p1, p2], { rows: [rowFor("/a/", "/b/")] }));
  assert.ok(local.get(foldKey(u("/b/")))?.length, "chainWarnings alone gives the same answer from the cards");

  // #2: a link to change must not be re-pointed at a page another plan removes
  const link = mk("/old/", "/new/", { inlinksToFix: [{ from: u("/home/"), anchor: "old thing", newTarget: u("/mid/") }] });
  const linkCards = cardsOf([result(plan([link]), "site_plan|c1|one", T0), result(plan([mk("/mid/", "/final/")]), "site_plan|c1|two", T0 + 1)]);
  assert.match(by(linkCards, "/old/").warnings.join(" "), /link to change on .*\/home\/ is to be pointed at .*\/mid\/, which another plan merges or deletes/);
  assert.equal(approveBlock(by(linkCards, "/old/"), true).code, "chain", "blocked from approval");
  assert.equal(by(cardsOf([result(plan([link]), "site_plan|c1|one", T0)]), "/old/").warnings.length, 0, "no other plan: fine");

  // final review #1: A → B was approved and done; a newer plan re-sends A with another target, or as keep / improve. B → D still must not go through.
  {
    const wi = (from, to, status = "done") => ({ id: `wi|lmd|c1|${cardKey(foldKey(u(from)))}`, projectId: "c1", kind: "redirect", status, subjectValue: u(from), evidenceUrls: [u(to)], dedupeKey: cardKey(foldKey(u(from))) });
    const bd = result(plan([mk("/b/", "/d/")]), "site_plan|c1|two", T0 + 2000);
    for (const [what, aCard] of [["a changed target", mk("/a/", "/e/")], ["keep", { url: u("/a/"), action: "keep", reason: "stays" }], ["improve", { url: u("/a/"), action: "improve", reason: "better" }]]) {
      const newer = result(plan([aCard]), "site_plan|c1|one", T0 + 1000);
      const cards = cardsOf([bd, newer], { rows: [], work: [wi("/a/", "/b/")] });
      assert.match(by(cards, "/b/").warnings.join(" "), /approved 301 from http.*\/a\/ points at this page/, `B → D is blocked while A → B stands (${what})`);
      assert.equal(approveBlock(by(cards, "/b/"), true).code, "chain");
      assert.deepEqual(redirectLines(cards).filter((l) => l.includes("/b/ →")), [], "and is not on the copy list");
      // without the work item's memory (the old behaviour) it slipped through
      assert.equal(by(cardsOf([bd, newer], { rows: [] }), "/b/").warnings.length, 0);
    }
    // a work item that was dropped is no longer a redirect that will exist; neither is another client's, nor a copy item
    const newer = result(plan([mk("/a/", "/e/")]), "site_plan|c1|one", T0 + 1000);
    assert.equal(by(cardsOf([bd, newer], { rows: [], work: [wi("/a/", "/b/", "dropped")] }), "/b/").warnings.length, 0, "dropped: no chain");
    assert.equal(by(cardsOf([bd, newer], { rows: [], work: [{ ...wi("/a/", "/b/"), projectId: "c2" }] }), "/b/").warnings.length, 0, "another client's item");
    assert.equal(by(cardsOf([bd, newer], { rows: [], work: [{ ...wi("/a/", "/b/"), kind: "copy" }] }), "/b/").warnings.length, 0, "not a redirect item");
    // a link must not be re-pointed at a page a held 301 already redirects
    const toA = mk("/old/", "/new/", { inlinksToFix: [{ from: u("/home/"), anchor: "x", newTarget: u("/a/") }] });
    const lc = cardsOf([result(plan([toA]), "site_plan|c1|three", T0)], { rows: [], work: [wi("/a/", "/b/")] });
    assert.match(by(lc, "/old/").warnings.join(" "), /link to change on .*\/home\/ is to be pointed at .*\/a\//);
    // the app's local re-check takes the same work items
    const cs = cardsOf([bd, newer], { rows: [] });
    assert.ok(chainWarnings(cs, [wi("/a/", "/b/")]).get(foldKey(u("/b/")))?.length);
  }

  // final review #1 (also): a REJECTED removal is not a redirect that will exist, so it doesn't block A → B for ever; and a newTarget is checked on keep / improve cards too
  {
    const p = result(plan([mk("/a/", "/b/")]), "site_plan|c1|one", T0);
    const rej = result(plan([mk("/b/", "/c/")]), "site_plan|c1|two", T0 + 1);
    const blocked = cardsOf([p, rej], { rows: [] });
    assert.ok(by(blocked, "/a/").warnings.length, "B → C still pending: A → B waits");
    const rejected = cardsOf([p, rej], { rows: [rowFor("/b/", "/c/", "rejected")] });
    assert.equal(by(rejected, "/a/").warnings.length, 0, "B → C rejected: A → B is free");
    assert.equal(by(rejected, "/b/").state, "rejected");
    const improve = { url: u("/p/"), action: "improve", reason: "better", inlinksToFix: [{ from: u("/home/"), anchor: "x", newTarget: u("/b/") }] };
    const ic = cardsOf([result(plan([improve]), "site_plan|c1|one", T0), rej], { rows: [] });
    assert.match(by(ic, "/p/").warnings.join(" "), /pointed at .*\/b\/, which another plan merges or deletes/, "an improve card's link target is checked too");
    const ic2 = cardsOf([result(plan([improve]), "site_plan|c1|one", T0), rej], { rows: [rowFor("/b/", "/c/", "rejected")] });
    assert.equal(by(ic2, "/p/").warnings.length, 0);
  }

  // #3: a "verified" from an earlier target (or from before the answer) is not evidence now
  const proposal = result(plan([mk("/old/", "/target-2/")]));
  const sigNow = planSig("delete_301", u("/target-2/"));
  const rowNow = { projectId: "c1", key: cardKey(foldKey(u("/old/"))), state: "approved", sig: sigNow, at: 1000 };
  const okFor = (target, at) => new Map([[foldKey(u("/old/")), { verdict: "ok", checkedAt: at, detail: "", targetKey: foldKey(u(target)) }]]);
  assert.equal(by(cardsOf([proposal], { rows: [rowNow], verifications: okFor("/target-2/", 2000) }), "/old/").state, "verified", "a check of this target after the answer counts");
  assert.equal(by(cardsOf([proposal], { rows: [rowNow], verifications: okFor("/target-1/", 2000) }), "/old/").state, "approved", "a check of the earlier target does not");
  assert.equal(by(cardsOf([proposal], { rows: [rowNow], verifications: okFor("/target-2/", 900) }), "/old/").state, "approved", "a check from before the owner's answer does not");
  assert.equal(by(cardsOf([proposal], { rows: [rowNow], verifications: okFor("/target-2/", 900) }), "/old/").verification, undefined);
  ok("review #1-#3: A → B approved then B → C proposed holds both back (no approval, no copy, no verify); a link re-pointed at a removed page is blocked; a verification of an earlier target or from before the answer is not evidence");
}

// --- verification of a live trace --------------------------------------------------------------------------------------------------
{
  const to = u("/new/");
  const hop = (status, location) => ({ url: "x", status, ...(location ? { location } : {}) });
  const T = 5;
  assert.equal(verifyRedirect({ chain: [hop(301, to), hop(200)], finalUrl: "https://example.com/new", finalStatus: 200 }, to, T).verdict, "ok", "www, trailing slash and scheme folded");
  assert.equal(verifyRedirect({ chain: [hop(308, to), hop(200)], finalUrl: to, finalStatus: 200 }, to, T).verdict, "ok", "308 is permanent too");
  assert.equal(verifyRedirect({ chain: [hop(302, to), hop(200)], finalUrl: to, finalStatus: 200 }, to, T).verdict, "temporary");
  assert.equal(verifyRedirect({ chain: [hop(200)], finalUrl: "https://example.com/old", finalStatus: 200 }, to, T).verdict, "not-redirected");
  assert.equal(verifyRedirect({ chain: [hop(301, "/mid/"), hop(301, to), hop(200)], finalUrl: to, finalStatus: 200 }, to, T).verdict, "chain", "right place, two redirects: a chain");
  assert.equal(verifyRedirect({ chain: [hop(301, "/other/"), hop(200)], finalUrl: u("/other/"), finalStatus: 200 }, to, T).verdict, "wrong-target");
  assert.equal(verifyRedirect({ chain: [hop(301, to), hop(404)], finalUrl: to, finalStatus: 404 }, to, T).verdict, "target-not-200");
  assert.equal(verifyRedirect({ chain: [], loop: true }, to, T).verdict, "loop");
  assert.equal(verifyRedirect({ chain: [], error: "ENOTFOUND" }, to, T).verdict, "error");
  ok("verification: one 301 or 308 to the target that answers 200 is ok; a 302, no redirect, a chain, another target, a target that isn't 200, a loop and an error each say so");
}
// --- the watch list and observation rules (§11) ----------------------------------------------------------------------------------------
{
  const { checksOf, liveProblem, latestOf, capObserved, crawlDay } = await import("../src/lib/siteplan/watch.ts");
  const card = { action: "delete_301", url: u("/old/"), inlinksToFix: [{ from: u("/a/"), anchor: "ceramic coating", newTarget: u("/new/") }, { from: u("/b/"), anchor: "", newTarget: u("/new/") }] };
  assert.deepEqual(checksOf(card), [
    { check: "link_absent", from: u("/a/"), to: u("/old/") },
    { check: "link_present", from: u("/a/"), to: u("/new/"), anchor: "ceramic coating" },
    { check: "link_absent", from: u("/b/"), to: u("/old/") },
    { check: "link_present", from: u("/b/"), to: u("/new/") },
  ], "for each link to change: the old one absent, the new one present (an empty anchor isn't asked for)");
  assert.deepEqual(checksOf({ ...card, inlinksToFix: [] }), [], "nothing to test: not on the watch list");
  assert.deepEqual(checksOf({ ...card, action: "improve" }), [], "an improvement has no checks yet");
  const w = checksOf(card);
  const pass = w.map((c) => ({ check: c.check, result: "pass" }));
  assert.equal(liveProblem(w, pass), null);
  assert.match(liveProblem(w, pass.slice(0, 2)), /all 4 checks answered/);
  assert.match(liveProblem(w, []), /none was sent/);
  assert.match(liveProblem(w, pass.map((p, i) => (i === 3 ? { ...p, result: "cannot_check" } : p))), /check 4 .* did not pass \(cannot_check\)/);
  assert.match(liveProblem(w, [pass[1], pass[0], pass[2], pass[3]]), /check 1 should be a link_absent/);
  assert.equal(capObserved("a".repeat(500)).length, 300);
  assert.equal(capObserved("  two\n lines  "), "two lines");
  assert.equal(crawlDay(Date.parse("2026-10-08T23:59:00Z")), "2026-10-08");
  const o = (state, at) => ({ workItemId: "w", snapshotId: `s${at}`, crawledAt: at, engine: "quick", state, checks: [], pageUrl: null });
  assert.equal(latestOf([]), null);
  assert.equal(latestOf([o("live", 1), o("reverted", 2)]).warning, true, "live, then reverted: a warning");
  assert.equal(latestOf([o("reverted", 2)]).warning, false, "reverted with nothing earlier live: nothing to revert");
  assert.equal(latestOf([o("live", 1), o("reverted", 2), o("live", 3)]).warning, false, "live again: no warning");
  assert.equal(latestOf([o("live", 1), o("cannot_check", 2)]).warning, false, "a page that didn't answer is never a revert");
  assert.equal(latestOf([o("not_yet", 5), o("live", 1)]).latest.state, "not_yet", "newest by the crawl's time, not by arrival");
  ok("watch list rules: the old link gone and the new one there per inlink; no checks, not listed; live needs every check answered, in order, and passing; observed capped; reverted warns only after a live; cannot_check never warns");
}
console.log("site_plan_check: all passed");
