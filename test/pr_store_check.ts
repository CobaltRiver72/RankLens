// The app's side of the monthly PR (src/lib/pr/store.ts) on the real Dexie
// schema, and the pure release rules (release.ts): versions, the fact check,
// approval, supersession, forward-only status, unchecked placements.
//
// SAFETY: fake-indexeddb, in this process only.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_store_check.ts
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { addPlacements, approve, createRelease, markStatus, recordFactCheck, saveRelease } from "../src/lib/pr/store";
import { advanceStatus, applyPrPatch, approveRelease, copyFieldsChanged, factCheckFrom, nextVersion, reviewForApproval } from "../src/lib/pr/release";
import { monthSyndicationReport, stateOfRow, type SyndicationRecord } from "../src/lib/pr/syndicationRows";
import { guardViolations } from "../src/lib/placement/guards";

const ok = (m: string) => console.log("  ok:", m);
const P = "p1";
const fields = { headline: "Shop opens a second bay", body: "The shop opened a second bay.", links: [{ url: "https://client.example/ppf", anchor: "paint protection film" }] };

async function main() {
  // --- pure rules --------------------------------------------------------------
  const base = { id: "r1", projectId: P, month: "2026-08", version: 1, status: "draft" as const, headline: "H", body: "B", links: [], images: [], createdAt: 1, updatedAt: 1 };
  assert.equal(factCheckFrom([], 1).result, "fail", "no facts is not a pass");
  assert.equal(factCheckFrom([{ fact: "a", pass: true, evidenceUrl: "https://e.example/a" }, { fact: "b", pass: false }], 1).result, "fail");
  assert.throws(() => factCheckFrom([{ fact: "a", pass: true }], 1), /evidence URL/, "a passing fact needs evidence");
  assert.throws(() => factCheckFrom([{ fact: "a", pass: true, evidenceUrl: "javascript:alert(1)" }], 1), /evidence URL/, "http or https only");
  assert.throws(() => factCheckFrom([{ fact: "a", pass: true, evidenceUrl: "a note, not a URL" }], 1), /evidence URL/);
  const withCheck = applyPrPatch(base, { factCheck: factCheckFrom([{ fact: "a", pass: true, evidenceUrl: "https://e.example/a" }], 5) }, 5, "operator");
  assert.equal(withCheck.factCheck?.result, "pass");
  assert.equal(applyPrPatch(withCheck, { body: "B2" }, 6, "operator").factCheck, undefined, "a copy edit drops the fact check");
  assert.equal(applyPrPatch(withCheck, { body: "B" }, 6, "operator").factCheck?.result, "pass", "saving the same copy keeps it");
  // optional fields: undefined is "not in the patch", "" clears, and neither counts as editing the rest
  const withBoiler = { ...withCheck, boilerplate: "About us" };
  assert.deepEqual(copyFieldsChanged(withBoiler, { boilerplate: undefined, subheadline: undefined, headline: "H" }), [], "undefined changes nothing");
  assert.deepEqual(copyFieldsChanged(base, { boilerplate: "" }), [], "clearing what is not there is no change");
  const cleared = applyPrPatch(withBoiler, { boilerplate: "" }, 6, "operator");
  assert.equal("boilerplate" in cleared, false, "an empty string clears an optional field");
  assert.equal(applyPrPatch(withBoiler, { boilerplate: undefined }, 6, "operator").boilerplate, "About us", "undefined leaves it");
  assert.equal(applyPrPatch(withBoiler, { boilerplate: undefined }, 6, "operator").factCheck?.result, "pass", "and does not drop the fact check");
  // approval needs evidence on the facts it stands on
  assert.equal(reviewForApproval({ ...base, factCheck: { checkedAt: 1, result: "pass", facts: [{ fact: "a", pass: true }] } }).ok, false, "a stored pass with no evidence blocks approval");
  assert.equal(reviewForApproval({ ...base, headline: "" }).ok, false);
  assert.equal(reviewForApproval({ ...base, body: "By shoppositioner" }).ok, false, "the agency rule blocks approval");
  assert.equal(reviewForApproval({ ...base, factCheck: factCheckFrom([{ fact: "a", pass: false }], 1) }).ok, false);
  assert.equal(reviewForApproval(base).ok, true);
  assert.throws(() => approveRelease(base, "Kalraj", 9, "claude", { via: "mcp" }), /yes, quoted/, "through the MCP, approval needs the user's yes");
  const appr = approveRelease(base, " Kalraj ", 9, "operator", { via: "app" });
  assert.equal(appr.approvedBy, "Kalraj");
  assert.equal(appr.approvedVia, "app");
  assert.equal(approveRelease(base, "Kalraj", 9, "claude", { via: "mcp", evidence: ' "yes" ' }).approvalEvidence, '"yes"');
  assert.equal(appr.findings?.[0]?.check, "fact-statement");
  assert.throws(() => applyPrPatch(appr, { headline: "new" }, 10, "operator"), /locked/);
  assert.doesNotThrow(() => applyPrPatch(appr, { distribution: { service: "EIN", cost: 50 } }, 10, "operator"), "distribution is not locked copy");
  assert.throws(() => advanceStatus(base, "sent", 1, "x", { via: "app" }), /draft/);
  assert.equal(advanceStatus(appr, "sent", 1, "x", { via: "app" }).status, "sent");
  assert.throws(() => advanceStatus(appr, "sent", 1, "claude", { via: "mcp" }), /yes, quoted/, "Claude does not mark a release sent on its own");
  assert.equal(advanceStatus(appr, "sent", 1, "claude", { via: "mcp", evidence: "yes" }).sentVia, "mcp");
  assert.throws(() => advanceStatus({ ...appr, status: "published" }, "sent", 1, "x", { via: "app" }), /forward/);
  const v2 = nextVersion(appr, 1, { headline: "H2" }, { id: "r2" }, 11, "operator");
  assert.deepEqual([v2.version, v2.status, v2.previousId, v2.body, v2.headline, v2.approvedAt, v2.factCheck], [2, "draft", "r1", "B", "H2", undefined, undefined]);
  // the server rule agrees: editing an approved release's copy is refused, the lock holds in a two-step status dance
  const locked = guardViolations({ prRelease: [appr as never] }, { prRelease: [{ ...appr, body: "changed" } as never] });
  assert.deepEqual(locked.map((v) => v.code), ["pr-locked"]);
  ok("pure rules: fact check, approval review, lock, forward-only status, next version");

  // --- the store on Dexie ---------------------------------------------------------
  await assert.rejects(createRelease(P, "2026-08", { headline: "x" }), /headline and a body/);
  await assert.rejects(createRelease(P, "2026-08", { ...fields, headline: "By Shop Positioner" }), /agency/i);
  const id1 = await createRelease(P, "2026-08", { ...fields, distribution: { service: "EIN Presswire" } });
  await assert.rejects(createRelease(P, "2026-08", fields), /already has a draft/);
  await assert.rejects(approve(id1, ""), /who approved/i);
  await assert.rejects(recordFactCheck(id1, [{ fact: "Second bay", pass: true }]), /evidence URL/);
  await recordFactCheck(id1, [{ fact: "Second bay", pass: false }]);
  await assert.rejects(approve(id1, "Kalraj"), /fact check failed/);
  await saveRelease(id1, { body: "The shop opened a second bay in August." });
  assert.equal((await db.prRelease.get(id1))?.factCheck, undefined);
  await recordFactCheck(id1, [{ fact: "Second bay", pass: true, evidenceUrl: "https://client.example/about" }]);
  await assert.rejects(addPlacements((await db.prRelease.get(id1))!, "https://x.example/a", {}), /draft/);
  await approve(id1, "Kalraj");
  assert.equal((await db.prRelease.get(id1))?.status, "approved");
  assert.equal(((await db.prRelease.get(id1)) as { approvedVia?: string }).approvedVia, "app");
  await assert.rejects(saveRelease(id1, { headline: "changed" }), /locked/);

  const rel = (await db.prRelease.get(id1))!;
  const r1 = await addPlacements(rel, "https://a.example/pr\nhttps://www.a.example/pr/\nhttps://b.example/pr\nnonsense", { publishedAt: "2026-08-04" });
  assert.deepEqual([r1.added, r1.existing, r1.rejected, r1.noPartner], [2, 0, ["nonsense"], false], "www and a trailing slash are one page, dropped before counting");
  const r2 = await addPlacements(rel, "https://a.example/pr https://c.example/story", { organic: true, publishedAt: "2026-08-25" });
  assert.deepEqual([r2.added, r2.existing], [1, 1], "an existing URL is left alone");
  assert.equal(((await db.syndication.toArray()) as SyndicationRecord[]).find((r) => r.url === "https://c.example/story")?.organic, true);
  const rows = (await db.syndication.toArray()) as SyndicationRecord[];
  assert.equal(rows.length, 3);
  const byUrl = Object.fromEntries(rows.map((r) => [r.url, r]));
  assert.equal(byUrl["https://a.example/pr"].distributionPartner, "EIN Presswire", "the release's service is the default partner");
  assert.equal(byUrl["https://c.example/story"].distributionPartner, undefined, "organic has none");
  assert.equal(stateOfRow(byUrl["https://a.example/pr"]), "unchecked");
  assert.equal(byUrl["https://a.example/pr"].networkGroup, byUrl["https://b.example/pr"].networkGroup, "same partner, same week: one network");
  assert.notEqual(byUrl["https://c.example/story"].networkGroup, byUrl["https://a.example/pr"].networkGroup);
  const rep = monthSyndicationReport([(await db.prRelease.get(id1))!], rows);
  assert.deepEqual([rep.summary.totalPlacements, rep.summary.independentSources, rep.summary.live, rep.summary.unverified], [3, 2, 0, 3], "unchecked placements are not live");

  await markStatus(id1, "sent");
  await assert.rejects(markStatus(id1, "sent"), /forward|already/);
  const id2 = await createRelease(P, "2026-08", { headline: "Second bay and PPF" });
  const d2 = (await db.prRelease.get(id2))!;
  assert.deepEqual([d2.version, d2.status, d2.previousId, d2.body], [2, "draft", id1, "The shop opened a second bay in August."]);
  assert.equal(d2.distribution?.service, "EIN Presswire", "the service carries over; what was sent does not");
  await approve(id2, "Kalraj");
  assert.equal((await db.prRelease.get(id1))?.status, "sent", "a version that already went out is history, not superseded");
  // A placement of the later version joins the month's networks: the same distributor is one network whatever the dates.
  const r3 = await addPlacements((await db.prRelease.get(id2))!, "https://d.example/pr", { publishedAt: "2026-09-28" });
  assert.equal(r3.noPartner, false, "the carried-over service is the partner");
  const all = (await db.syndication.toArray()) as SyndicationRecord[];
  const d = all.find((r) => r.url === "https://d.example/pr")!;
  assert.equal(d.prReleaseId, id2);
  assert.equal(d.networkGroup, all.find((r) => r.url === "https://a.example/pr")!.networkGroup, "a month later, another version, the same distributor: one network");
  const noPartner = await addPlacements((await db.prRelease.get(id2))!, "https://e.example/pr", { partner: "" , organic: false }).then((r) => r.noPartner);
  assert.equal(noPartner, false, "the release's service still applies when no partner is typed");
  ok("store: drafts, agency refusal, fact check, approval, placements unchecked and grouped, new version");

  console.log("pr store checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
