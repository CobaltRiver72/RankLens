// Regression checks for the client-profile and schema audit (S1–S26).
//
// Every block below is a defect that was found by generating the markup, or
// by running the fill and the importers against a database, and looking at
// what came out. Each one is asserted from the OUTSIDE — the markup, the rows,
// the report — because that is where every one of them was invisible: the
// validator passed, the counters said "saved", and the page was wrong.
//
// The UI-only fixes (the draft following a client switch, stale job results,
// the copy gate, commit-on-blur tier boxes) have no DOM here; their logic that
// CAN be separated from React — mergeChanges, readCoordinate, setDayHours —
// is checked instead.
//
// SAFETY: fake-indexeddb, gone when this process exits. Every client invented.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/schema_fixes_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { generateForProject, blockJson, type GenerateResult } from "@/lib/schema/generate";
import { validateDocument, validateSite } from "@/lib/schema/validate";
import { parsePrice, offerFields, currencyForCountry } from "@/lib/schema/price";
import { parseNamedPrices } from "@/lib/client/fillParse";
import { planFill, applyFill } from "@/lib/client/fill";
import { importIntake, validateIntakeFile } from "@/lib/client/intake";
import { importClientRecords } from "@/lib/client/import";
import { addProfile, profileEntryId, platformKeyOf, seedProfiles, upsertProfile } from "@/lib/client/profiles";
import { addService, createServicesFromPages } from "@/lib/client/services";
import { notePlaces, placesForProject, placeId, splitPlace, choosePlace, resetPlace } from "@/lib/schema/places";
import { changedKeys, mergeChanges, readCoordinate, readMiles, setDayHours } from "@/lib/client/form";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

type Node = Record<string, unknown>;
const ORIGIN = "https://tintpros.example";
const EVIL = "</script><script>alert(document.domain)</script>";

async function fresh(): Promise<void> {
  await db.delete();
  await db.open();
}

/** A small client with a home and a service page, both confirmed. */
async function seedSite(business: Record<string, unknown>, tiers: unknown[] = [{ name: "Full", price: "$300" }]): Promise<void> {
  await fresh();
  await db.project.put({ id: "p1", name: "TintProsWA", client: "tintpros.example", createdAt: 0, business, owner: {} } as never);
  for (const [id, path, kind] of [["a", "/", "home"], ["b", "/window-tinting/", "service"]] as const) {
    await db.sitePage.put({
      id, projectId: "p1", url: `${ORIGIN}${path}`,
      urlKey: `tintpros.example${path === "/" ? "/" : path.replace(/\/$/, "")}`,
      kind, kindConfirmed: true, discoveredAt: 0,
    });
  }
  await db.servicePage.put({
    id: "p1|window-tinting", projectId: "p1", name: "Window Tinting", nameConfirmed: true,
    url: `${ORIGIN}/window-tinting/`, urlKey: "tintpros.example/window-tinting", tiers: tiers as never,
    createdAt: 0, updatedAt: 0,
  });
}

const BASE = {
  gmbName: "Tint Pros", businessKind: "window-tint", website: `${ORIGIN}/`,
  streetAddress: "1 Main St", addressLocality: "Keller", addressRegion: "TX", postalCode: "76248",
  telephone: "+18175550000",
};
const graphOf = (r: GenerateResult, kind: string): Node[] =>
  ((r.blocks.find((b) => b.kind === kind)?.node as Node | undefined)?.["@graph"] as Node[]) ?? [];
const bizOf = (g: Node[]) => g.find((n) => String(n["@id"] ?? "").endsWith("#business"));
const codes = (r: { code: string }[]) => r.map((f) => f.code);

const ans = (fieldId: string, answer: string, slug = "c") => ({
  id: `p1|${fieldId}`, projectId: "p1", clientSlug: slug, section: "S", fieldId, fieldLabel: fieldId, answer, importedAt: 0,
});

async function main(): Promise<void> {
  console.log("S1 — nothing that leaves as markup can close its <script> element");
  {
    await seedSite({ ...BASE, description: `Best tint ${EVIL} <!-- <script>` }, [{ name: `Full ${EVIL}`, price: "$300" }]);
    const r = await generateForProject("p1");
    assert(codes(r.findings).includes("SCRIPT_BREAKOUT"), "the validator names the breakout");
    assert(!r.ok, "and blocks the download, because it is an error");
    const text = r.blocks.map((b) => blockJson(b.node)).join("\n");
    assert(!/<\/script|<!--|</i.test(text), "the serialized blocks carry no raw '<' at all");
    assert(r.blocks.every((b) => JSON.stringify(JSON.parse(blockJson(b.node))) === JSON.stringify(b.node)), "and parse back to exactly the same JSON");
    assert(blockJson({ s: "a b&c>" }) === '{\n  "s": "a\\u2028b\\u0026c\\u003e"\n}', "U+2028, & and > are escaped too");
  }

  console.log("\nS2 — noting one client's places never moves another client's");
  {
    await fresh();
    await db.project.put({ id: "A", name: "A", createdAt: 0, cities: ["Springfield"], business: {} } as never);
    await notePlaces((await placesForProject("A")).written);
    await db.placeRef.update(placeId("Springfield", ""), {
      resolution: "ambiguous",
      candidates: [{ qid: "Q28515", label: "Springfield", containedIn: "Sangamon County" }],
    });
    await choosePlace(placeId("Springfield", ""), "Q28515");
    await db.project.put({ id: "B", name: "B", createdAt: 0, cities: ["Springfield"], business: { addressRegion: "MO" } } as never);
    await notePlaces((await placesForProject("B")).written);
    const a = await db.placeRef.get(placeId("Springfield", ""));
    const b = await db.placeRef.get(placeId("Springfield", "Missouri"));
    assert(a?.qid === "Q28515" && a.resolution === "manual", "client A's hand-picked Springfield, Illinois is still there");
    assert(b?.resolution === "unresolved" && b.qid === undefined, "and Missouri's Springfield starts unresolved, with no Illinois id");
    // S26: and a pick can be taken back, which it could not be before.
    await resetPlace(placeId("Springfield", ""));
    const undone = await db.placeRef.get(placeId("Springfield", ""));
    assert(undone?.resolution === "unresolved" && undone.qid === undefined && undone.containedIn === undefined, "a pick can be undone, back to unresolved");
  }

  console.log("\nS4 — the fill never writes over a service that is already there");
  {
    await fresh();
    await db.project.put({ id: "p1", name: "Shop", createdAt: 0, business: {}, owner: {} } as never);
    await db.servicePage.bulkPut([
      { id: "p1|paint-protection-film", projectId: "p1", name: "Paint Protection Film", nameConfirmed: true, tiers: [{ name: "Mine", price: "$1,800" }], createdAt: 0, updatedAt: 0 },
      { id: "p1|ppf-track-pack", projectId: "p1", name: "PPF Track Pack", nameConfirmed: true, createdAt: 0, updatedAt: 0 },
    ] as never);
    await db.intakeAnswer.bulkPut([ans("ppfPricing", "Partial - $900 and Full Body - $5,000")] as never);
    const plan = await planFill("p1");
    assert(!plan.writes.some((w) => w.id.includes("ppf")), "two matching services propose no write and no new service");
    assert(plan.leftForYou.some((l) => l.fieldId === "ppfPricing" && l.why.includes("could belong to")), "the answer is handed back, naming why");
    await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
    const kept = await db.servicePage.get("p1|paint-protection-film");
    assert(kept?.tiers?.[0].name === "Mine", "the hand-typed tier survives");
  }
  {
    // A service created as "Ceramic Coating" and since renamed still holds that id.
    await fresh();
    await db.project.put({ id: "p1", name: "Shop", createdAt: 0, business: {}, owner: {} } as never);
    await db.servicePage.put({ id: "p1|ceramic-coating", projectId: "p1", name: "Tint", nameConfirmed: true, tiers: [], createdAt: 0, updatedAt: 0 } as never);
    await db.intakeAnswer.bulkPut([ans("coatPricing", "Gold - $900 and Platinum - $1,500")] as never);
    const plan = await planFill("p1");
    await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
    const renamed = await db.servicePage.get("p1|ceramic-coating");
    const made = (await db.servicePage.toArray()).find((s) => s.name === "Ceramic Coating");
    assert((renamed?.tiers ?? []).length === 0, "the renamed service is not written onto");
    assert(!!made && made.id !== "p1|ceramic-coating" && made.tiers?.length === 2, "a genuinely new Ceramic Coating got the tiers");
    assert((await addService("p1", "Ceramic Coating")) === made?.id, "and adding it again finds that one, not the renamed one");
  }
  {
    // Filled in by hand between drawing up the list and pressing Apply.
    await fresh();
    await db.project.put({ id: "p1", name: "Shop", createdAt: 0, business: {}, owner: {} } as never);
    await db.servicePage.put({ id: "p1|ceramic-coating", projectId: "p1", name: "Ceramic Coating", nameConfirmed: true, createdAt: 0, updatedAt: 0 } as never);
    await db.intakeAnswer.bulkPut([ans("coatPricing", "Gold - $900 and Platinum - $1,500"), ans("founded", "1996")] as never);
    const plan = await planFill("p1");
    await db.servicePage.update("p1|ceramic-coating", { tiers: [{ name: "Typed meanwhile" }] });
    await db.project.update("p1", { business: { foundingDate: "2001" } });
    const n = await applyFill(plan, new Set(plan.writes.map((w) => w.id)));
    assert((await db.servicePage.get("p1|ceramic-coating"))?.tiers?.[0].name === "Typed meanwhile", "tiers typed since the plan are not overwritten");
    assert((await db.project.get("p1"))?.business?.foundingDate === "2001", "nor is a founding date typed since");
    assert(n === 0, `and neither write is counted as done (got ${n})`);
    assert(!(await db.intakeAnswer.get("p1|coatPricing"))?.applied, "nor is its answer stamped");
  }

  console.log("\nS5 — an import never silently deletes answers, or keeps a stale tick");
  {
    await fresh();
    await db.project.put({ id: "p1", name: "Smith Auto", createdAt: 0, business: {} } as never);
    const file = (slug: string, answers: [string, string][]) => {
      const v = validateIntakeFile({ format: "ranklens-intake-v1", clients: [{ clientSlug: slug, clientName: "Smith Auto", answers: answers.map(([fieldId, answer]) => ({ section: "S", fieldId, fieldLabel: fieldId, answer })) }] });
      if ("errors" in v) throw new Error(v.errors.join(" "));
      return v.file;
    };
    await importIntake(file("smith-auto", [["founded", "1996"], ["notes", "wheels too"]]));
    await db.intakeAnswer.update("p1|founded", { applied: true, appliedTo: "business.foundingDate", notes: "checked" });
    await db.intakeAnswer.update("p1|notes", { applied: true });
    await importIntake(file("smith-auto", [["founded", "1998"], ["notes", "wheels too "]]));
    const f = await db.intakeAnswer.get("p1|founded");
    assert(f?.answer === "1998" && !f.applied && f.appliedTo === undefined, "a re-worded answer comes back unticked and unstamped");
    assert(f?.notes === "checked", "but keeps the operator's note");
    assert((await db.intakeAnswer.get("p1|notes"))?.applied === true, "a whitespace-only change keeps its tick");
    const r = await importIntake(file("smith-auto-detailing", [["founded", "1998"]]));
    assert(r.matched.length === 0 && r.unmatched[0]?.reason === "project-held", "a different slug on a held project is not written");
    assert(r.unmatched[0]?.projectId === "p1" && r.unmatched[0]?.heldBy === "smith-auto", "and says which project and whose answers");
    assert((await db.intakeAnswer.where("projectId").equals("p1").count()) === 2, "nothing was deleted");
  }

  console.log("\nS6 — an unticked new service means nothing is stamped");
  {
    await fresh();
    await db.project.put({ id: "p1", name: "Shop", createdAt: 0, business: {}, owner: {} } as never);
    await db.intakeAnswer.bulkPut([ans("coatPricing", "Gold - $900 and Platinum - $1,500")] as never);
    const plan = await planFill("p1");
    const n = await applyFill(plan, new Set(plan.writes.filter((w) => !w.creates).map((w) => w.id)));
    assert(n === 0, `nothing is counted as filled (got ${n})`);
    assert(!(await db.intakeAnswer.get("p1|coatPricing"))?.applied, "and the answer is not stamped as carried");
  }

  console.log("\nS7 — Save writes the operator's changes, not the record they started from");
  {
    const base = { gmbName: "Tint Pros", telephone: "+1" };
    const draft = { ...base, telephone: "+2" };
    const now = { ...base, foundingDate: "1996" }; // landed while the form was open
    assert(changedKeys(base, draft).join() === "telephone", "only the edited field counts as changed");
    const merged = mergeChanges(now, base, draft) as Record<string, unknown>;
    assert(merged.telephone === "+2" && merged.foundingDate === "1996", "the edit lands and the fill that came meanwhile survives");
    const cleared = mergeChanges({ ...base, email: "a@b" }, { ...base, email: "a@b" }, { ...base, email: undefined }) as Record<string, unknown>;
    assert(!("email" in cleared), "clearing a field removes it");
  }

  console.log("\nS8 — a price is read as the price it is");
  const offer = (s: string, cur = "USD") => offerFields(parsePrice(s, cur));
  assert(offer("Call (910) 555-1234 for pricing") === null, "a phone number is not a range");
  assert(offer("$1.5k-2k")?.highPrice === "2000", "a range written in k keeps its ceiling");
  assert(offer("Up to $500")?.highPrice === "500" && offer("Up to $500")?.price === undefined, "'up to' is a ceiling, not the price");
  assert(offer("Up to 2 doors: $300")?.price === "300", "…but only when it sits in front of the price");
  assert(offer("$299 - 5 year warranty")?.price === "299", "a descending pair is not a range");
  assert(offer("$500 (1-2 days)")?.price === "500", "an unmarked range beside a marked price is not the price");
  assert(offer("Tint + audio install $500")?.priceCurrency === "USD", "'audio' is not Australian dollars");
  assert(offer("Cadillac $800")?.priceCurrency === "USD", "'Cadillac' is not Canadian dollars");
  assert(offer("$500 CAD")?.priceCurrency === "CAD", "a code written as a word still counts");
  assert(offer("$50 / 30 min")?.price === "50", "'30 min' is not a floor");
  assert(offer("$500", "CAD")?.priceCurrency === "CAD" && currencyForCountry("CA") === "CAD", "a Canadian business's '$' is Canadian");
  {
    await seedSite({ ...BASE, addressCountry: "CA" }, [{ name: "Full", price: "$500" }]);
    const svc = graphOf(await generateForProject("p1"), "service").find((n) => n["@type"] === "Service");
    assert(((svc?.offers as Node | undefined)?.priceCurrency) === "CAD", "and the generator publishes it that way");
  }

  console.log("\nS9 — intake price lists keep ranges, floors and thousands");
  {
    const r = parseNamedPrices("Basic $500-$800, Premium $900-1,200");
    assert(r?.[0].price === "$500-$800" && r?.[1].name === "Premium" && r?.[1].price === "$900-1,200", "each range stays one price");
    const f = parseNamedPrices("Standard starting at $400, Premium starting at $700");
    assert(f?.[0].name === "Standard" && f?.[0].price === "starting at $400", "a floor stays with the price, not the name");
    assert(offerFields(parsePrice(f?.[0].price ?? ""))?.lowPrice === "400", "and is published as a floor");
    const k = parseNamedPrices("Basic - $1.5k, Premium - $2.5k");
    assert(k?.[0].price === "$1.5k" && k?.[1].name === "Premium", "$1.5k is fifteen hundred, not '$1' and a tier called '.5k'");
    assert(parseNamedPrices("$600 Standard, $900 Deluxe") === undefined, "price-first shapes are refused rather than mis-paired");
  }

  console.log("\nS10 — an internal project label is never published as the business name");
  {
    await seedSite({ ...BASE, gmbName: undefined });
    const r = await generateForProject("p1");
    assert(r.refusal?.code === "NO_BUSINESS_NAME", `the build refuses (got ${r.refusal?.code ?? "no refusal"})`);
  }

  console.log("\nS11 — a coordinate that is not a number is never published");
  {
    await seedSite({ ...BASE, latitude: Number("32.93, -97.25"), longitude: -97.25, serviceRadiusM: 30000 });
    const r = await generateForProject("p1");
    const text = JSON.stringify(r.blocks.map((b) => b.node));
    assert(!text.includes('"latitude":null') && !text.includes("GeoCircle"), "no null latitude and no circle around nowhere");
    assert(r.gaps.some((g) => g.includes("coordinates")), "and the operator is told why");
    assert(codes(validateDocument({ "@type": "GeoCoordinates", latitude: null, longitude: 1 })).includes("GEO_INVALID"), "the validator now sees a null coordinate");
    const pair = readCoordinate("32.9346, -97.2519", 90);
    assert(pair.kind === "pair" && pair.longitude === -97.2519, "a pasted Google Maps pair fills both boxes");
    assert(readCoordinate("32.9346° N", 90).kind === "unreadable" && readCoordinate("123", 90).kind === "unreadable", "anything else is refused, not stored");
    assert(readMiles("25-30").kind === "unreadable" && readMiles("25 miles").kind === "metres", "a radius is one number, not 2,530 miles");
  }

  console.log("\nS12 — adding a platform that is already listed changes nothing");
  {
    await fresh();
    await seedProfiles("p1");
    const id = profileEntryId("p1", "Instagram", "business");
    await upsertProfile({ ...(await db.profileEntry.get(id))!, status: "live", profileUrl: "https://instagram.com/shop" });
    const added = await addProfile({ id: profileEntryId("p1", "instagram ", "business"), projectId: "p1", platformKey: platformKeyOf("instagram"), platform: "instagram", belongsTo: "business", status: "unknown", updatedAt: 0 });
    const row = await db.profileEntry.get(id);
    assert(!added && row?.status === "live" && row.profileUrl === "https://instagram.com/shop", "the existing row keeps its URL and status");
  }

  console.log("\nS13 / S19 — a records file is checked field by field, and read afresh");
  {
    await fresh();
    await db.project.put({ id: "p1", name: "Shop", client: "shop.example", createdAt: 0 } as never);
    const r = await importClientRecords([
      { domain: "shop.example", business: { hours: "Mon-Fri 9-5", alternateNames: "Shop Co", latitude: 132, telephone: "+15550001111", foo: 1, ["__proto__"]: { x: 1 } } as never },
      { domain: "www.shop.example", business: { email: "hi@shop.example" } },
    ]);
    const b = (await db.project.get("p1"))?.business as Record<string, unknown>;
    assert(b.hours === undefined && b.alternateNames === undefined && b.latitude === undefined, "the wrong-shaped values were not stored");
    assert(b.telephone === "+15550001111" && b.email === "hi@shop.example", "the right-shaped ones from BOTH records were");
    assert(r.rejected.some((x) => x.includes("business.hours")) && r.rejected.some((x) => x.includes("foo")), "and each refusal is named");
    assert(Object.getPrototypeOf(b) === Object.prototype, "a __proto__ key in the file changed nothing");
  }
  {
    // Data stored before the check existed must not take generation down.
    await seedSite({ ...BASE, hours: "Mon-Fri 9-5", alternateNames: "Shop Co", imageUrls: "https://x/y.jpg" });
    let r: GenerateResult | undefined;
    try { r = await generateForProject("p1"); } catch (e) { assert(false, `generation threw: ${(e as Error).message}`); }
    const biz = r ? bizOf(graphOf(r, "home")) : undefined;
    assert(!!biz && biz.alternateName === undefined && biz.image === undefined, "a string where a list belongs is not published letter by letter");
  }

  console.log("\nS16 — a hostile page cannot overflow the validator");
  {
    const depth = 30000;
    const deep = JSON.parse('{"@type":"Thing","a":'.repeat(depth) + "1" + "}".repeat(depth));
    let site: { code: string }[] = [];
    try { site = validateSite([{ page: "https://s.example/", doc: deep }], { origin: "https://s.example" }); } catch (e) { assert(false, `validateSite threw: ${(e as Error).message}`); }
    assert(codes(site).includes("NESTED_TOO_DEEP"), "it is reported as too deep instead of throwing");
  }

  console.log("\nS20 — editing one day never deletes another day's split shift");
  {
    const week = [
      { day: "Monday" as const, opens: "08:00", closes: "12:00" },
      { day: "Monday" as const, opens: "13:00", closes: "17:00" },
      { day: "Tuesday" as const, opens: "09:00", closes: "17:00" },
    ];
    const next = setDayHours(week, "Tuesday", { closes: "18:00" });
    assert(next.filter((h) => h.day === "Monday").length === 2, "Monday keeps both shifts");
    assert(next.find((h) => h.day === "Tuesday")?.closes === "18:00", "and Tuesday has its new closing time");
    assert(setDayHours(week, "Monday", { closed: true }).filter((h) => h.day === "Monday").length === 1, "closing a day replaces all of its rows");
  }

  console.log("\nS21 — a phrase ending in an English-word state code is not a state");
  assert(splitPlace("tinting near me").region === "", "'near me' is not Maine");
  assert(splitPlace("ceramic coating in").region === "", "'coating in' is not Indiana");
  assert(splitPlace("keller tx").region === "Texas" && splitPlace("Boulder CO").region === "Colorado", "real city-and-state forms still read");

  console.log("\nS25 — the validator's live-audit misses");
  assert(!codes(validateDocument({ "@type": "Offer", price: 0, priceCurrency: "USD" })).includes("OFFER_EMPTY"), "a free offer is not empty");
  assert(codes(validateDocument({ "@type": "Organization", name: "x", sameAs: ["javascript:alert(1)"] })).includes("URL_UNSAFE_SCHEME"), "a javascript: sameAs is an error");
  {
    const f = validateDocument({});
    assert(codes(f).includes("EMPTY_DOCUMENT") && f.every((x) => x.path === "$"), "an empty object is empty, and filed against its page");
  }

  console.log("\nS26 — three pages proposing one name all become services");
  {
    await fresh();
    for (const [i, dir] of ["a", "b", "c"].entries()) {
      await db.sitePage.put({ id: `s${i}`, projectId: "p1", url: `${ORIGIN}/${dir}/window-tinting/`, urlKey: `tintpros.example/${dir}/window-tinting`, kind: "service", kindConfirmed: true, discoveredAt: 0 });
    }
    let created = -1;
    try { created = (await createServicesFromPages("p1")).created; } catch (e) { assert(false, `it threw: ${(e as Error).message}`); }
    assert(created === 3 && (await db.servicePage.count()) === 3, `all three were created (got ${created})`);
  }

  await db.delete();
  console.log(failures === 0 ? "\nAll schema-fix checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
