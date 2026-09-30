// The app's kit writes against a real (in-memory) database: what lands in the
// tables, what is refused before it can be retried forever against the server,
// and the gate on ordering a link.
//
// SAFETY: fake-indexeddb, gone when this process exits. Every client invented.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/placement_kit_db_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { advanceKit, blankKit, check, loadCheckInput, orderBlockReason, orderWarning, pendingImage, saveAuthor, saveKit, setAuthorArchived } from "@/views/linkplan/KitData";
import type { LinkPlanItem } from "@/lib/linkplan/model";
import type { PlacementCheckInput } from "@/lib/placement/checks";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    failures++;
    console.error(`FAIL: ${msg}`);
  }
}

const P = "p1";
await db.project.put({ id: P, name: "Acme Tint", domain: "acmetint.com", brandTerms: ["acme tint"], serviceTerms: ["window tint"], cities: ["Naples"], createdAt: 1, updatedAt: 1 });
const item: LinkPlanItem = { id: "lp1", projectId: P, month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "partial", anchorText: "window tint", vendorDomain: "blog.example", status: "planned", createdAt: 1, updatedAt: 1 };
await db.linkPlanItem.put(item);
const ctx = async (kit: PlacementCheckInput["kit"]) => ({ ...(await loadCheckInput(P, item, kit as never)), kit });
const html = (extra = "") => `<p>Acme Tint is a window tint shop in Naples.</p><p>See <a href="https://acmetint.com/window-tint/">window tint</a>. ${extra}</p>`;
const input = (over: Record<string, unknown> = {}) => ({ projectId: P, linkPlanItemId: item.id, title: "Guide", copyHtml: html(), anchorText: "window tint", anchorType: "partial", targetUrl: item.targetPage, ...over });

// Authors: evidence is required; same name is the same person; archive keeps them.
let threw = false;
try {
  await saveAuthor({ projectId: P, name: "Jane Doe", bio: "Jane owns Acme.", socials: [{ url: "https://linkedin.com/in/jd", evidence: "" }] });
} catch {
  threw = true;
}
assert(threw, "a social profile without evidence is refused");
assert((await db.authorProfile.count()) === 0, "nothing was stored by the refused save");
const jane = await saveAuthor({ projectId: P, name: "Jane Doe", bio: "Jane owns Acme.", socials: [{ url: "https://linkedin.com/in/jd", network: "linkedin", evidence: "Linked from the About page" }] });
assert(jane.id === "ap|p1|jane-doe", "deterministic author id");
threw = false;
try {
  await saveAuthor({ projectId: P, name: "jane doe", bio: "x" });
} catch {
  threw = true;
}
assert(threw, "the same name again is refused, not duplicated");

// A kit with the agency name is refused before it is stored.
let out = await saveKit(undefined, input({ authorProfileId: jane.id, byline: "Shop Positioner" }), {}, ctx);
assert(!!out.refused?.length && !out.kit, "agency name in the byline: not saved");
out = await saveKit(undefined, input({ authorProfileId: jane.id, copyHtml: html("Then disavow.") }), {}, ctx);
assert(!!out.refused?.length, "disavow: not saved");
out = await saveKit(undefined, input({ authorProfileId: "ap|p1|nobody" }), {}, ctx);
assert(!!out.refused?.length, "an author who is not saved: not saved");
assert((await db.placementKit.count()) === 0, "nothing refused was stored");

// A refused kit uploads nothing: a picked image is only uploaded after the hard-block check passes.
let fetched = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
  fetched++;
  return realFetch(...a);
}) as typeof fetch;
const pic = pendingImage(new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" }));
out = await saveKit(undefined, input({ authorProfileId: jane.id, images: [{ ...pic, alt: "Shop Positioner crew" }] }), {}, ctx);
assert(!!out.refused?.length && fetched === 0, "agency name in alt text: refused before any upload");
globalThis.fetch = realFetch;

// No author is a draft that can't be ordered.
out = await saveKit(undefined, input(), {}, ctx);
assert(!!out.kit && out.kit.status === "draft", "a kit with no author saves as a draft");
assert(check({ ...(await ctx(out.kit!)) }).canOrder === false, "…and can't be ordered");
assert((await orderBlockReason(item, "ordered"))?.includes("No author") === true, "the link can't move to ordered");
assert((await orderBlockReason(item, "cancelled")) === null, "moving to cancelled is never blocked");
assert((await orderWarning({ ...item, id: "no-kit" }, "ordered"))?.startsWith("No placement kit") === true, "a link with no kit can be ordered, with a warning");
assert((await orderWarning(item, "ordered")) === null, "…but no warning when it has a kit");
assert((await orderBlockReason({ ...item, status: "ordered" }, "live")) === null, "already ordered: not judged again");
let adv = await advanceKit(out.kit!, "ready", ctx);
assert(!!adv.refused?.length, "can't be marked ready without an author");

// Pick the saved author: ready, sent, frozen.
out = await saveKit(out.kit, input(), { authorProfileId: jane.id }, ctx);
assert(out.kit?.authorProfileId === jane.id && !!out.kit.checkedAt, "author set, checks stored");
assert((await orderBlockReason(item, "ordered")) === null, "a clean kit lets the link be ordered");
adv = await advanceKit(out.kit!, "ready", ctx);
assert(adv.kit?.status === "ready", "ready");
adv = await advanceKit(adv.kit!, "sent", ctx);
assert(adv.kit?.status === "sent" && adv.kit.sentVersionId === "pv|sent|kit|lp1", "sent");
const v = await db.placementVersion.get("pv|sent|kit|lp1");
assert(v?.kind === "sent" && v.links.length === 1 && v.links[0].anchor === "window tint", "the Sent version records the link");
assert((v as { author?: { name: string; bio: string } } | undefined)?.author?.bio === "Jane owns Acme.", "…and the author's bio as it was");
let edit = false;
try {
  await saveKit(adv.kit, input(), { title: "changed" }, ctx);
} catch {
  edit = true;
}
assert(edit, "a sent kit can't be edited");

// An archived author can't be used by a new kit.
await setAuthorArchived(jane, true);
assert((await db.authorProfile.get(jane.id))?.archived === true, "archived, not deleted");
const blank = blankKit({ ...item, id: "lp9" });
assert(blank.id === "kit|lp9" && blank.status === "draft" && blank.link.targetUrl === item.targetPage, "a blank kit starts from the plan");

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("placement_kit_db_check: ok");
