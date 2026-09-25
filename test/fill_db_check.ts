// Fill-from-intake end to end, against an invented client in an in-memory
// IndexedDB.
//
// The field ids and answer SHAPES are the real ones from the intake form; the
// values are invented. What is being checked is that a full intake actually
// lands in the record — the complaint that produced this feature was that 25
// imported answers filled nothing at all — and, just as importantly, that the
// answers which cannot be read safely come back as a short list instead of
// being guessed at.
//
// SAFETY: fake-indexeddb, gone when this process exits.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/fill_db_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { planFill, applyFill } from "@/lib/client/fill";
import { seedBrands } from "@/lib/schema/brands";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) { console.error("  FAIL:", msg); failures++; } else { console.log("  ok:", msg); }
}

const ANSWERS: [section: string, fieldId: string, answer: string][] = [
  ["Personal Information", "fullName", "Marisol Vega"],
  ["Personal Information", "gender", "Woman"],
  ["Personal Information", "dob", "1984-02-11"],
  ["Personal Information", "education", "Associates in Business"],
  ["Personal Information", "pressPersonal", "No"],
  ["Personal Information", "photo", "riverton-photo.jpg"],
  ["Company Information", "founded", "1996-03-01"],
  ["Company Information", "employees", "2 to 5"],
  ["Company Information", "pressCompany", "No"],
  ["Ceramic Coating", "coatBrand", "Acme Fusion Plus"],
  ["Ceramic Coating", "coatTiers", "Both Standard and Deluxe"],
  ["Ceramic Coating", "coatPricing", "Standard - $600 and Deluxe - $900"],
  ["Ceramic Coating", "coatWarranty", "4 Years on Standard and 8 year on Deluxe"],
  ["Ceramic Coating", "coatTurnaround", "1-2 days to complete"],
  ["Paint Protection Film", "ppfBrand", "XPEL"],
  ["Paint Protection Film", "ppfWarranty", "10 Year Warranty"],
  ["Paint Protection Film", "ppfTurnaround", "1 to 2 days"],
  ["Paint Protection Film", "ppfNotes", "Every job includes a wash and a clay-bar treatment."],
  ["Paint Protection Film", "ppfPackages", "Premium Package: covers the entire hood, fenders and bumper. Preferred Package: partial front only."],
  ["Paint Protection Film", "ppfAddonPricing", "Headlight Pair: $200 Rocker Panels: $600"],
  ["Window Tinting", "tintPackages", "Full Vehicle,Two Doors, "],
  ["Window Tinting", "tintWarranty", "Lifetime warranty"],
  ["Window Tinting", "tintTurnaround", "2 hours"],
  ["Window Tinting", "tintFilmLine", "More than one of these"],
  ["Window Tinting", "tintAddonPricing", "n/a"],
];

async function seed(existingServices: { name: string; tiers?: unknown[] }[] = []): Promise<void> {
  await db.delete();
  await db.open();
  await seedBrands();
  await db.project.put({ id: "p1", name: "Riverton Tint", client: "rivertontint.example", createdAt: 0 } as never);
  await db.intakeAnswer.bulkPut(
    ANSWERS.map(([section, fieldId, answer]) => ({
      id: `p1|${fieldId}`, projectId: "p1", clientSlug: "riverton-tint",
      section, fieldId, fieldLabel: `Q ${fieldId}`, answer, importedAt: 0,
    })),
  );
  for (const s of existingServices) {
    await db.servicePage.put({
      id: `p1|${s.name.toLowerCase().replace(/\s+/g, "-")}`, projectId: "p1", name: s.name,
      nameConfirmed: true, tiers: s.tiers as never, createdAt: 0, updatedAt: 0,
    } as never);
  }
}

const labels = (p: { writes: { label: string }[] }) => p.writes.map((w) => w.label);

async function main(): Promise<void> {
  console.log("a full intake fills the record");
  await seed([{ name: "Ceramic Coating" }]); // one empty service already exists
  let plan = await planFill("p1");
  console.log("   planned:", labels(plan).join(" / "));
  assert(plan.writes.length >= 10, `at least ten writes proposed (got ${plan.writes.length})`);
  assert(plan.writes.every((w) => w.from.length > 0), "every write names the answer it came from");

  const n = await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
  assert(n === plan.writes.length, "every accepted write ran");

  const proj = (await db.project.get("p1"))!;
  assert(proj.business?.foundingDate === "1996-03-01", "founding date landed on the business");
  assert(proj.business?.employeesMin === 2 && proj.business?.employeesMax === 5, "employee range landed as a range");
  assert(proj.owner?.firstName === "Marisol" && proj.owner?.lastName === "Vega", "owner name split correctly");
  assert(proj.owner?.gender === "Woman", "gender landed");

  const svcs = await db.servicePage.where("projectId").equals("p1").toArray();
  const byName = new Map(svcs.map((s) => [s.name, s]));
  assert(svcs.length === 3, `three services now exist (got ${svcs.length}: ${svcs.map((s) => s.name).join(", ")})`);
  assert(byName.has("Paint Protection Film") && byName.has("Window Tinting"), "the two missing services were created");
  assert(byName.get("Paint Protection Film")!.nameConfirmed === true, "a created service's name is confirmed, so it can be published");

  const coat = byName.get("Ceramic Coating")!;
  assert(coat.tiers?.length === 2, `coating has two tiers (got ${coat.tiers?.length})`);
  assert(coat.tiers?.[0].name === "Standard" && coat.tiers?.[0].price === "$600", "first tier name and price");
  assert(coat.tiers?.[0].warranty?.startsWith("4"), "and its own warranty, matched by tier name");
  assert(coat.tiers?.[1].warranty?.startsWith("8"), "second tier got the OTHER warranty, not the first one");
  assert(coat.turnaround === "1-2 days to complete", "turnaround recorded");
  assert((coat.brands ?? []).join() === "Acme Fusion Plus", "brand attached");
  assert(!!(await db.brand.get("acme-fusion-plus"))?.custom, "a brand the catalogue lacked was added, flagged as custom");

  const tint = byName.get("Window Tinting")!;
  assert(tint.tiers?.length === 2, "tint tiers came from a comma list");
  assert(tint.tiers?.every((t) => t.warranty === "Lifetime warranty"), "one flat warranty covers both tint tiers");
  const ppf = byName.get("Paint Protection Film")!;
  assert((ppf.brands ?? []).join() === "XPEL", "a catalogue brand attached without being re-added");
  assert(ppf.notes?.startsWith("Every job"), "service notes landed");

  console.log("\nthe answers that used to be left behind now land");
  assert(proj.owner?.birthDate === "1984-02-11", "date of birth recorded (never published)");
  assert(proj.owner?.education?.startsWith("Associates"), "education recorded (never published)");
  assert(
    ppf.tiers?.some((t) => t.name === "Premium Package" && (t.notes ?? "").includes("hood")),
    `PPF packages written as prose became tiers with their descriptions (got ${JSON.stringify(ppf.tiers?.map((t) => t.name))})`,
  );
  assert(ppf.tiers?.every((t) => t.warranty === "10 Year Warranty"), "and the single PPF warranty attached to each");
  assert(
    ppf.tiers?.some((t) => t.name === "Headlight Pair" && t.price === "$200"),
    "priced add-ons became rows of their own",
  );
  assert(
    ppf.tiers?.some((t) => t.name.startsWith("Rocker Panels") && t.price === "$600"),
    "including the second add-on",
  );

  console.log("\nwhat it still refuses to guess at comes back with a usable reason");
  const why = new Map(plan.leftForYou.map((l) => [l.fieldId, l.why]));
  assert(why.has("photo"), "the photo answer is handed back");
  assert((why.get("photo") ?? "").includes("Photo URL"), "and says where to paste the real address");
  assert(why.has("tintFilmLine"), "an unresolved multiple-choice answer is handed back");
  assert((why.get("tintFilmLine") ?? "").includes("asking them again"), "and says the client never actually answered");
  assert(!why.has("coatPricing"), "a pricing answer it CAN read is not in the list");
  assert(!why.has("ppfPackages"), "nor are the prose packages any more");
  assert(!why.has("ppfAddonPricing"), "nor the priced add-ons");
  assert(!why.has("dob") && !why.has("education"), "nor the two that now have fields");
  assert(plan.emptyAnswers >= 2, `answers that say nothing are counted, not listed (got ${plan.emptyAnswers})`);

  console.log("\nre-running changes nothing, and it never overwrites");
  const before = JSON.stringify(await db.servicePage.where("projectId").equals("p1").toArray());
  plan = await planFill("p1");
  assert(plan.writes.length === 0, `nothing left to write (got ${plan.writes.length}: ${labels(plan).join(", ")})`);
  assert(plan.alreadySet.length > 0, "the filled fields are reported as already set");
  await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
  assert(JSON.stringify(await db.servicePage.where("projectId").equals("p1").toArray()) === before, "services are byte-identical after a second run");

  console.log("\na field the operator already filled is left alone");
  await seed([{ name: "Ceramic Coating", tiers: [{ name: "My own tier", price: "$1" }] }]);
  plan = await planFill("p1");
  assert(!labels(plan).some((l) => l.includes("Ceramic Coating ▸ Tiers")), "no tier write is proposed for it");
  assert(plan.alreadySet.some((a) => a.label.includes("Tiers")), "it is reported as already set instead");
  await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
  const kept = (await db.servicePage.where("projectId").equals("p1").toArray()).find((s) => s.name === "Ceramic Coating")!;
  assert(kept.tiers?.length === 1 && kept.tiers[0].name === "My own tier", "the operator's own tier survived untouched");

  console.log("\nnothing is written until it is accepted");
  await seed();
  plan = await planFill("p1");
  assert((await db.servicePage.where("projectId").equals("p1").toArray()).length === 0, "planning alone creates no service");
  assert((await db.project.get("p1"))!.business === undefined, "and writes nothing to the business");
  await applyFill(plan, new Set());  // accept none
  assert((await db.servicePage.where("projectId").equals("p1").toArray()).length === 0, "accepting nothing writes nothing");

  await db.delete();
  console.log(failures === 0 ? "\nAll fill (db) checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
