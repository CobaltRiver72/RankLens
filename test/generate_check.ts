// The generator, end to end, against an invented client in an in-memory
// IndexedDB.
//
// Every assertion here is a defect that shipped. The generator's own header
// declares two rules — absent beats invented, and a referenced entity must be
// DESCRIBED in the same document — and the way both get broken is not by
// someone disagreeing with them, it is by a new branch quietly not applying
// them. Reading the code is how the owner Person came to be referenced from
// 55 pages and defined on two, twice over; and how a first attempt at fixing
// that ran before the business node was in the graph, found no reference, and
// changed nothing at all. Only generating the markup and looking at it catches
// that class.
//
// SAFETY: writes go to fake-indexeddb, which lives in this process's heap and
// is gone when it exits. No file, no vault, no network, no real client.
//
// Needs an IndexedDB shim, which is NOT a project dependency (nothing shipped
// requires it, and package.json is deliberately untouched):
//   npm install --no-save fake-indexeddb
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/generate_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { generateForProject } from "@/lib/schema/generate";
import type { GenerateResult } from "@/lib/schema/generate";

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
const ORIGIN = "https://brightlineauto.example";

async function seed(ownerRole: "owner" | "founder" | "ceo" | undefined): Promise<void> {
  await db.delete();
  await db.open();
  await db.project.put({
    id: "p1",
    name: "Brightline Auto Styling",
    client: "brightlineauto.example",
    createdAt: 0,
    business: {
      gmbName: "Brightline Auto Styling",
      businessKind: "window-tint",
      description: "Window tinting and ceramic coating.",
      website: `${ORIGIN}/`,
      streetAddress: "1 Mill Road",
      addressLocality: "Riverton",
      addressRegion: "Ohio",
      postalCode: "40000",
      addressCountry: "US",
      telephone: "+15550000000",
      foundingDate: "1996-03-01",
      employeesMin: 2,
      employeesMax: 5,
      logoUrl: `${ORIGIN}/logo.png`,
    },
    owner: {
      firstName: "Ada",
      lastName: "Quill",
      role: ownerRole,
      bio: "Runs the shop.",
      imageUrl: `${ORIGIN}/ada.jpg`,
    },
  } as never);

  const pages: [string, string, string][] = [
    ["a", "/", "home"],
    ["b", "/window-tinting/", "service"],
    ["c", "/contact/", "contact"],
    ["d", "/services/", "serviceshub"],
  ];
  for (const [id, path, kind] of pages) {
    await db.sitePage.put({
      id,
      projectId: "p1",
      url: `${ORIGIN}${path}`,
      urlKey: `brightlineauto.example${path === "/" ? "/" : path.replace(/\/$/, "")}`,
      kind: kind as never,
      kindConfirmed: true,
      discoveredAt: 0,
    });
  }
  await db.servicePage.bulkPut([
    {
      id: "s1",
      projectId: "p1",
      name: "Window Tinting",
      nameConfirmed: true,
      url: `${ORIGIN}/window-tinting`,
      urlKey: "brightlineauto.example/window-tinting",
      // A tier with a warranty and NO usable price — the commonest shape in
      // this vertical, and the one whose whole tier used to be discarded.
      tiers: [
        { name: "Full Vehicle", price: "Call for pricing", warranty: "Lifetime" },
        { name: "Two Front", price: "$150" },
      ],
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: "s2",
      projectId: "p1",
      // A name PROPOSED from a URL slug. Nothing may publish it.
      name: "Ceramic Coating",
      nameConfirmed: false,
      url: `${ORIGIN}/services`,
      urlKey: "brightlineauto.example/services",
      createdAt: 0,
      updatedAt: 0,
    },
  ]);
}

const graphOf = (r: GenerateResult, kind: string): Node[] =>
  ((r.blocks.find((b) => b.kind === kind)?.node as Node | undefined)?.["@graph"] as Node[]) ?? [];
const typed = (g: Node[], t: string) => g.find((n) => String(n["@type"]) === t);
const businessOf = (g: Node[]) => g.find((n) => /Business|Organization|Auto/.test(String(n["@type"])));

async function main(): Promise<void> {
  // A FOUNDER, because `founder` is now the only relationship the business
  // names — see ownerRelation in generate.ts. It used to be run as an owner,
  // whose `owner` property schema.org does not define.
  console.log("a recorded FOUNDER is described on every page that names them");
  await seed("founder");
  let r = await generateForProject("p1");
  assert(!r.refusal, "the build was not refused");
  assert(r.blocks.length === 4, `four pages produced four blocks (got ${r.blocks.length})`);
  for (const kind of ["home", "service", "contact", "serviceshub"]) {
    const g = graphOf(r, kind);
    const biz = businessOf(g);
    const named = !!biz?.founder;
    const described = !!typed(g, "Person");
    assert(named, `${kind}: the business names the founder`);
    assert(
      described,
      `${kind}: and the Person is DESCRIBED in this document — a reference to an entity defined on another page says nothing`,
    );
  }
  assert(
    r.findings.filter((f) => f.severity === "error").length === 0,
    `no validator errors (got: ${r.findings.filter((f) => f.severity === "error").map((f) => f.code).join(", ")})`,
  );

  console.log("\nan OWNER is introduced by title, and nothing claims a property schema.org lacks");
  await seed("owner");
  r = await generateForProject("p1");
  for (const kind of ["home", "service", "contact", "serviceshub"]) {
    const biz = businessOf(graphOf(r, kind));
    assert(biz?.owner === undefined && biz?.founder === undefined, `${kind}: no owner property, and no founding nobody recorded`);
  }
  {
    const person = typed(graphOf(r, "home"), "Person");
    assert(person?.jobTitle === "Owner", `the home page introduces them as the Owner (got ${JSON.stringify(person?.jobTitle)})`);
    assert(person?.owns === undefined, "with no `owns`, which takes a product, not a business");
  }
  assert(
    r.findings.filter((f) => f.severity === "error").length === 0,
    `no validator errors (got: ${r.findings.filter((f) => f.severity === "error").map((f) => f.code).join(", ")})`,
  );

  console.log("\na tier with a warranty and no readable price still publishes");
  {
    const svc = typed(graphOf(r, "service"), "Service");
    const offers = (svc?.offers as Node[]) ?? [];
    assert(offers.length === 2, `both tiers became offers (got ${offers.length})`);
    const priceless = offers.find((o) => o.name === "Full Vehicle");
    assert(!!priceless, "the tier whose price is 'Call for pricing' is present");
    assert(priceless?.price === undefined, "with no invented price");
    assert(String(priceless?.description).includes("Lifetime"), "and its warranty carried");
    assert(
      !!(priceless?.itemOffered as Node | undefined)?.["@id"],
      "and it names what is offered, which is what keeps it out of OFFER_EMPTY",
    );
    const priced = offers.find((o) => o.name === "Two Front");
    assert(priced?.price === "150" && priced?.priceCurrency === "USD", "the priced tier is unchanged");
  }

  console.log("\nthe business carries what the client told us and nothing else");
  {
    const biz = businessOf(graphOf(r, "home"))!;
    assert(biz.foundingDate === "1996-03-01", "foundingDate is published as recorded");
    const n = biz.numberOfEmployees as Node;
    assert(n?.["@type"] === "QuantitativeValue", "numberOfEmployees is a QuantitativeValue");
    assert(n?.minValue === 2 && n?.maxValue === 5, "a range stays a range rather than picking an end");
    assert(biz.owner === undefined && biz.founder === undefined, "role 'owner' publishes neither owner nor founder");
  }

  console.log("\nan unconfirmed name reaches no list");
  {
    const list = typed(graphOf(r, "serviceshub"), "ItemList");
    const names = ((list?.itemListElement as Node[]) ?? []).map((x) => x.name);
    assert(names.length === 1 && names[0] === "Window Tinting", `only the confirmed service is listed (got ${JSON.stringify(names)})`);
    const page = graphOf(r, "serviceshub").find((n) => String(n["@type"]).includes("WebPage"));
    assert(
      (page?.mainEntity as Node | undefined)?.["@id"] === list?.["@id"],
      "and the page points at its own list, rather than leaving it an orphan",
    );
  }

  console.log("\na FOUNDER is a founder, and nothing claims they own it");
  await seed("founder");
  r = await generateForProject("p1");
  {
    const biz = businessOf(graphOf(r, "home"))!;
    assert(biz.founder !== undefined && biz.owner === undefined, "role 'founder' publishes founder only");
    const person = typed(graphOf(r, "home"), "Person")!;
    assert(person.owns === undefined, "and the Person does not claim to own the business");
  }

  console.log("\na CEO — and an unrecorded role — claims neither");
  await seed("ceo");
  r = await generateForProject("p1");
  {
    const g = graphOf(r, "service");
    const biz = businessOf(g)!;
    assert(biz.owner === undefined && biz.founder === undefined, "role 'ceo' asserts no ownership relationship");
    assert(!typed(g, "Person"), "and with nothing referencing the Person, none is emitted on an inner page");
    assert(
      r.gaps.some((x) => x.toLowerCase().includes("owner role")),
      "the operator is told why, as a gap rather than silently",
    );
  }
  await seed(undefined);
  r = await generateForProject("p1");
  {
    const biz = businessOf(graphOf(r, "home"))!;
    assert(biz.owner === undefined && biz.founder === undefined, "an unrecorded role asserts nothing either");
    assert(!!typed(graphOf(r, "home"), "Person"), "though the home page still introduces the person");
  }

  await db.delete();
  console.log(failures === 0 ? "\nAll generator checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
