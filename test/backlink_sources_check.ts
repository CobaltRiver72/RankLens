// Standalone check of the PURE Source Library bits (no Dexie I/O).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_sources_check.ts
import { matchKeys } from "@/lib/backlinks/sources";
import { STARTER_SOURCES, UNIVERSAL } from "@/lib/backlinks/sourceSeed";
import type { SourceLibraryEntry, SourceSeed } from "@/lib/backlinks/types";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

/** Promote a seed to a full entry (only the fields matchKeys touches matter). */
function entry(seed: SourceSeed): SourceLibraryEntry {
  return {
    ...seed,
    id: "id_" + seed.domainKey,
    origin: "seed",
    active: seed.active ?? true,
    createdAt: 0,
    updatedAt: 0,
  };
}

// --- matchKeys --------------------------------------------------------------

console.log("matchKeys:");
{
  const e = entry({
    domainKey: "YP.com",
    aliases: ["Yellowpages.com", "yp.com", "  YP.com  "],
    name: "X",
    category: "citation",
    appliesTo: "both",
    industryTags: [UNIVERSAL],
    priority: "core",
  });
  const keys = matchKeys(e);
  assert(keys[0] === "yp.com", "domainKey comes first, lowercased");
  assert(keys.includes("yellowpages.com"), "alias included");
  assert(keys.length === 2, "duplicates + whitespace collapsed (got " + JSON.stringify(keys) + ")");
  assert(
    keys.every((k) => k === k.trim().toLowerCase()),
    "every key is trimmed + lowercased",
  );
}
{
  const e = entry({
    domainKey: "yelp.com",
    name: "Yelp",
    category: "citation",
    appliesTo: "both",
    industryTags: [UNIVERSAL],
    priority: "core",
  });
  const keys = matchKeys(e);
  assert(keys.length === 1 && keys[0] === "yelp.com", "no aliases → single key");
}

// --- STARTER_SOURCES invariants --------------------------------------------

console.log("STARTER_SOURCES:");
{
  const domainKeys = STARTER_SOURCES.map((s) => s.domainKey.toLowerCase());
  const uniqueDomainKeys = new Set(domainKeys);
  assert(
    uniqueDomainKeys.size === domainKeys.length,
    "every seed domainKey is unique (" + STARTER_SOURCES.length + " seeds)",
  );

  assert(
    STARTER_SOURCES.every((s) => Array.isArray(s.industryTags) && s.industryTags.length > 0),
    "every seed has non-empty industryTags",
  );

  // matchKeys must not collide across entries — a client domain can only ever
  // map to ONE library source, else the gap would double-count.
  const owner = new Map<string, string>();
  let collisions = 0;
  for (const s of STARTER_SOURCES) {
    for (const k of matchKeys(entry(s))) {
      const prev = owner.get(k);
      if (prev !== undefined) {
        console.error(`  FAIL: key "${k}" claimed by both "${prev}" and "${s.name}"`);
        collisions++;
      } else {
        owner.set(k, s.name);
      }
    }
  }
  assert(collisions === 0, "no domainKey/alias collides across seeds");

  // Sanity: at least some universal + some niche coverage.
  assert(
    STARTER_SOURCES.some((s) => s.industryTags.includes(UNIVERSAL)),
    "has universal sources",
  );
}

if (failures > 0) {
  console.error(`\n${failures} FAILED`);
  process.exit(1);
}
console.log("\nOK");
