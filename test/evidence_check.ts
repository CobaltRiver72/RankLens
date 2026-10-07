// Work done, marked by EVIDENCE (src/lib/report/evidence.ts): a Work Log item is done only when RankLens saw it happen, with the day and what
// was seen; plain client lines never carry the agency's name or "disavow"; a second run changes nothing.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/evidence_check.ts
import assert from "node:assert/strict";
import { lineProblem as lineProblemOf, lines, pageLabel, proofText, reconcileEvidence, safeLine, type EvidenceInput } from "../src/lib/report/evidence";
import { buildWorkItem, patchWorkItem } from "../src/lib/work/model";
import { clientLineOf } from "../src/lib/linkmap/decisions";
import { ideaWorkInput } from "../src/lib/ai/ideas";
import type { WorkItem } from "../src/lib/work/types";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 7, 12);
const clock = { now: NOW, today: "2026-10-07", month: "2026-10" };
const base = (o: Partial<EvidenceInput> = {}): EvidenceInput => ({ projectId: "c1", work: [], linkPlan: [], prReleases: [], syndication: [], gbp: null, redirects: {}, clock, ...o });
const item = (id: string, kind: string, o: Partial<WorkItem> = {}): WorkItem => ({ ...buildWorkItem({ projectId: "c1", kind, title: `t ${id}`, status: "planned" }, id, { ...clock, now: NOW - 20 * DAY }), ...o });
const apply = (work: WorkItem[], puts: WorkItem[]) => [...work.filter((w) => !puts.some((p) => p.id === w.id)), ...puts];
const lp = (id: string, o: Record<string, unknown> = {}) => ({ id, projectId: "c1", month: "2026-10", targetPage: "https://shop.example/ceramic-coating/", anchorType: "branded", anchorText: "Shop", vendorDomain: "gazette.example", status: "planned", createdAt: 1, updatedAt: 1, ...o }) as never;

// --- a link the placement monitor verified live -----------------------------------------------------------------
{
  const verified = lp("l1", { status: "verified", liveAt: "2026-10-03", liveUrl: "https://gazette.example/a" });
  const live = lp("l2", { status: "live", liveAt: "2026-10-03" }); // the vendor says so: not evidence
  const planned = lp("l3", { status: "planned" });
  const r = reconcileEvidence(base({ linkPlan: [verified, live, planned] }));
  assert.equal(r.puts.length, 1, "only the verified one");
  const w = r.puts[0];
  assert.equal(w.status, "done");
  assert.equal(w.doneOn, "2026-10-03", "the day it was first seen live");
  assert.equal(w.doneBy, "evidence");
  assert.deepEqual([w.proof?.source, w.proof?.url], ["placement", "https://gazette.example/a"]);
  assert.equal(w.clientLine, "Got a link to your ceramic coating page from gazette.example.");
  assert.equal(w.kind, "link-purchase");
  assert.equal(w.dedupeKey, "ev:lp:l1");
  assert.match(proofText(w.proof!), /link checker saw it live on Oct 3/);
  // a second run changes nothing; an item the owner already ticked is left alone
  assert.equal(reconcileEvidence(base({ linkPlan: [verified], work: apply([], r.puts) })).puts.length, 0, "idempotent");
  const owned = item("w9", "link-purchase", { status: "done", doneOn: "2026-09-30", doneBy: "owner" });
  const r2 = reconcileEvidence(base({ linkPlan: [{ ...verified, workItemId: "w9" } as never], work: [owned] }));
  assert.equal(r2.puts.length, 0, "the owner's tick stands");
  // the Link Plan's own work item (planned) is marked done instead of a second one made
  const tracked = item("w7", "link-purchase");
  const r3 = reconcileEvidence(base({ linkPlan: [{ ...verified, workItemId: "w7" } as never], work: [tracked] }));
  assert.equal(r3.puts.length, 1);
  assert.equal(r3.puts[0].id, "w7");
  assert.equal(r3.puts[0].status, "done");
  assert.equal(r3.puts[0].doneOn, "2026-10-03");
  ok("a link is a Work Log item, done on the day the monitor first saw it live, with the proof; a vendor's 'live' is not proof; nothing twice; the owner's tick stands");
}

// --- a press release whose copies are live ------------------------------------------------------------------------
{
  const rel = { id: "r1", projectId: "c1", month: "2026-10", headline: "Shop opens a second bay", status: "published", version: 1, createdAt: 1, updatedAt: 1 } as never;
  const draft = { ...(rel as object), id: "r2", status: "draft" } as never;
  const live = (id: string, relId: string) => ({ id, projectId: "c1", prReleaseId: relId, url: `https://news.example/${id}`, statusCode: 200, linkPresent: true, firstSeenAt: Date.UTC(2026, 9, 2), lastCheckedAt: Date.UTC(2026, 9, 5), control: undefined }) as never;
  const r = reconcileEvidence(base({ prReleases: [rel, draft], syndication: [live("s1", "r1"), live("s2", "r1"), live("s3", "r2")] }));
  assert.equal(r.puts.length, 1, "the draft has no item");
  assert.equal(r.puts[0].doneOn, "2026-10-02");
  assert.equal(r.puts[0].proof?.source, "press");
  assert.match(r.puts[0].clientLine ?? "", /Published a press release, "Shop opens a second bay", and it is live on 2 sites\./);
  assert.equal(reconcileEvidence(base({ prReleases: [rel], syndication: [live("s1", "r1")], work: apply([], r.puts) })).puts.length, 0);
  assert.equal(reconcileEvidence(base({ prReleases: [rel], syndication: [] })).puts.length, 0, "no copy live: nothing");
  ok("a press release is done when its copies are seen live (the first day), the line says how many; a draft or no live copy gives nothing");
}

// --- Google Business Profile: a change the owner logged, seen by the change log; replies ----------------------------
{
  const ev = (id: string, kind: string, day: string, detail: Record<string, unknown>, you = true) => ({ id, kind, at: Date.parse(`${day}T10:00:00Z`), day, summary: `s ${id}`, detail: { ...detail, you } });
  const cat = item("g1", "gmb-categories", { createdAt: Date.parse("2026-09-20T00:00:00Z") });
  const photos = item("g2", "gmb-photos", { createdAt: Date.parse("2026-09-20T00:00:00Z") });
  const svc = item("g3", "gmb-services", { createdAt: Date.parse("2026-09-20T00:00:00Z") });
  const post = item("g4", "gmb-post", { createdAt: Date.parse("2026-10-05T00:00:00Z") });
  const r = reconcileEvidence(
    base({
      work: [cat, photos, svc, post],
      gbp: {
        replies: [],
        events: [ev("e1", "gbp_category", "2026-10-01", { added: ["Paint protection"] }), ev("e2", "gbp_photos", "2026-10-02", { from: 12, to: 31 }), ev("e3", "gbp_post", "2026-10-01", {}), ev("e4", "gbp_category", "2026-10-01", { added: ["Rival's"] }, false)],
      },
    }),
  );
  const by = (id: string) => r.puts.find((p) => p.id === id);
  assert.equal(by("g1")?.doneOn, "2026-10-01");
  assert.equal(by("g1")?.proof?.after, "Paint protection");
  assert.equal(by("g1")?.clientLine, "Added Paint protection to your Google Business Profile categories.");
  // A photo count also rises when customers upload, and Google edits opening hours: neither proves the owner did the work. The change is noted
  // on the item (once), the item stays open, and nothing is claimed to a client.
  assert.equal(by("g2")?.status, "planned", "a photo count going up is not proof of done");
  assert.equal(by("g2")?.doneBy, undefined);
  assert.equal(by("g2")?.clientLine, undefined, "no client line is claimed");
  assert.match(by("g2")?.notes ?? "", /^RankLens saw on 2026-10-02: s e2 It can't tell who made that change/);
  const again = reconcileEvidence(base({ work: apply([cat, photos, svc, post], r.puts), gbp: { replies: [], events: [ev("e2", "gbp_photos", "2026-10-02", { from: 12, to: 31 })] } }));
  assert.equal(again.puts.find((p) => p.id === "g2"), undefined, "the note is added once");
  const hoursItem = item("g5", "gmb-hours", { createdAt: Date.parse("2026-09-20T00:00:00Z"), notes: "owner's own note" });
  const hrs = reconcileEvidence(base({ work: [hoursItem], gbp: { replies: [], events: [ev("e5", "gbp_hours", "2026-10-03", {})] } })).puts[0];
  assert.equal(hrs.status, "planned", "an hours change is not proof either");
  assert.match(hrs.notes ?? "", /^owner's own note\nRankLens saw on 2026-10-03: s e5/, "the owner's note is kept");
  const ticked = reconcileEvidence(base({ work: [{ ...photos, status: "done", doneBy: "owner", doneOn: "2026-10-04" }], gbp: { replies: [], events: [ev("e2", "gbp_photos", "2026-10-02", { from: 12, to: 31 })] } }));
  assert.equal(ticked.puts.length, 0, "an item the owner ticked is left alone");
  assert.equal(by("g3"), undefined, "services aren't in the change log: no evidence, stays open");
  assert.equal(by("g4"), undefined, "an event from before the item was made is not its proof");
  // a competitor's change (you: false) is nobody's evidence
  assert.equal(reconcileEvidence(base({ work: [cat], gbp: { replies: [], events: [ev("e9", "gbp_category", "2026-10-01", { added: ["x"] }, false)] } })).puts.length, 0);
  // owner replies: one item a month, updated as the count grows, only recent months
  const rep = (day: string) => Date.parse(`${day}T09:00:00Z`);
  const a = reconcileEvidence(base({ gbp: { events: [], replies: [rep("2026-10-01"), rep("2026-10-03"), rep("2026-08-02"), rep("2026-03-01")] } }));
  assert.deepEqual(a.puts.map((p) => p.dedupeKey).sort(), ["ev:replies:2026-08", "ev:replies:2026-10"], "March is too old");
  const oct = a.puts.find((p) => p.dedupeKey === "ev:replies:2026-10")!;
  assert.equal(oct.clientLine, "Replied to 2 customer reviews on Google in October.");
  assert.equal(oct.doneOn, "2026-10-03");
  const b = reconcileEvidence(base({ work: apply([], a.puts), gbp: { events: [], replies: [rep("2026-10-01"), rep("2026-10-03"), rep("2026-10-06"), rep("2026-08-02")] } }));
  assert.equal(b.puts.length, 1, "only October changed");
  assert.equal(b.puts[0].clientLine, "Replied to 3 customer reviews on Google in October.");
  assert.equal(reconcileEvidence(base({ work: apply(apply([], a.puts), b.puts), gbp: { events: [], replies: [rep("2026-10-01"), rep("2026-10-03"), rep("2026-10-06"), rep("2026-08-02")] } })).puts.length, 0, "idempotent");
  ok("GBP: a category change or post is done on the day the change log saw it (before → after kept); a competitor's change, an older event or an untracked kind is nothing; replies are one item a month, updated as they grow");
}

// --- a redirect RankLens tested --------------------------------------------------------------------------------------
{
  const w = item("rd", "redirect", { check: { kind: "redirect", from: "https://shop.example/old-ceramic/", to: "https://shop.example/ceramic-coating/" } });
  const fail = reconcileEvidence(base({ work: [w], redirects: { rd: { ok: false, at: NOW, detail: "still answers 200: there is no redirect yet" } } }));
  assert.equal(fail.puts.length, 1);
  assert.equal(fail.puts[0].status, "planned", "a failed test never marks it done");
  assert.equal(fail.puts[0].check?.lastResult?.ok, false);
  assert.equal(reconcileEvidence(base({ work: apply([w], fail.puts), redirects: { rd: { ok: false, at: NOW + 1000, detail: "still answers 200: there is no redirect yet" } } })).puts.length, 0, "the same failure again changes nothing");
  const pass = reconcileEvidence(base({ work: apply([w], fail.puts), redirects: { rd: { ok: true, at: NOW + DAY, detail: "301 to the target, which answers 200" } } }));
  assert.equal(pass.puts[0].status, "done");
  assert.equal(pass.puts[0].doneOn, "2026-10-08");
  assert.equal(pass.puts[0].proof?.source, "redirect");
  assert.match(pass.puts[0].proof?.after ?? "", /old-ceramic.*ceramic-coating.*301/);
  assert.equal(pass.puts[0].clientLine, "Combined your old ceramic page into your ceramic coating page and redirected it, so Google sees one strong page instead of two.");
  ok("a redirect is done only when its test passes (the day it passed, what was tested); a failed test is shown and changes nothing else");
}

// --- the plain lines and the hard rules ------------------------------------------------------------------------------
{
  assert.equal(pageLabel("https://x.example/ceramic-coating/"), "ceramic coating");
  assert.equal(pageLabel("https://x.example/"), "home");
  assert.equal(pageLabel("/area-we-serve/estero-fl/ceramic-coatings/"), "ceramic coatings");
  assert.equal(safeLine("Shop<b></b>Positioner built this page.", "Built a page."), "Built a page.");
  assert.equal(safeLine("we should disavow nothing", "Fine."), "Fine.");
  assert.equal(safeLine("Shop Positioner", "Shop Positioner too"), "Work completed.", "a fallback that breaks a rule too");
  assert.equal(safeLine("  Added   links  ", "x"), "Added links");
  assert.equal(lines.placement({ vendorDomain: "shoppositioner.example", targetPage: "https://x.example/a/" } as never), "Got a link to your a page from another site.", "a vendor domain that carries the agency's name is not printed");
  assert.match(lines.press("Shop Positioner wins", 1), /^Published a press release, and it is live on 1 site\.$/);
  assert.ok(lineProblemOf("Shop Positioner did it"));
  assert.ok(lineProblemOf("   "));
  assert.ok(lineProblemOf("x".repeat(300)));
  assert.equal(lineProblemOf("Added a section on paint correction."), null);
  // the lines made when work is created from Decisions and fan-out ideas
  const d = { key: "k", kind: "page-change", projectId: "c1", what: "Add a section on paint correction before the coating.", why: "", changeType: "section", pageUrl: "https://shop.example/ceramic-coating/", evidence: [], apply: [], scoredAt: 1, stale: false, current: true } as never;
  assert.equal(clientLineOf(d, "https://shop.example/ceramic-coating/"), "Improved your ceramic coating page: add a section on paint correction before the coating.");
  assert.equal(clientLineOf({ ...(d as object), what: "Mention Shop Positioner" } as never, "https://shop.example/"), "Improved your home page.", "a LinkMap text that broke a rule never reaches a client line");
  assert.equal(ideaWorkInput({ query: "ceramic coating cost naples", count: 3, prompts: 2 }, "shop.example").clientLine, 'Wrote a page answering a question customers ask: "ceramic coating cost naples".');
  ok("plain client lines: page labels a client can read; a line (or a vendor, a headline, a LinkMap text) that carries the agency's name or disavow is replaced; the owner's edit is refused on the same rules");
}

// --- no item is ever done without proof --------------------------------------------------------------------------------
{
  const gbp = { replies: [Date.parse("2026-10-01T00:00:00Z")], events: [] };
  const r = reconcileEvidence(base({ linkPlan: [lp("l1", { status: "verified", liveAt: "2026-10-03" })], gbp, work: [item("x", "pr")] }));
  assert.ok(r.puts.length >= 2);
  for (const p of r.puts) {
    if (p.status === "done") assert.ok(p.doneBy === "evidence" && p.proof && p.proof.at === p.doneOn, `${p.id} has its proof and its day`);
  }
  assert.equal(item("x", "pr").status, "planned", "an item with no evidence stays open");
  ok("every item the reconciler marks done carries doneBy 'evidence', its proof and the day it was seen");
}
// --- a person's tick is the owner's word; reopening clears the proof ----------------------------------------------
{
  const w = item("p1", "copy");
  const ticked = patchWorkItem(w, { status: "done" }, clock);
  assert.equal(ticked.doneBy, "owner");
  assert.equal(ticked.proof, undefined, "no proof for a tick");
  const proven = { ...ticked, doneBy: "evidence" as const, proof: { source: "crawl" as const, at: "2026-10-01" } };
  const reopened = patchWorkItem(proven, { status: "doing" }, clock);
  assert.deepEqual([reopened.doneBy, reopened.proof, reopened.doneOn], [undefined, undefined, undefined]);
  ok("a person's tick is doneBy 'owner' with no proof; reopening clears doneBy, proof and the date");
}
console.log("evidence_check: all passed");
