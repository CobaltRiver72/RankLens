// ---------------------------------------------------------------------------
// The brand catalogue — what these shops actually install.
//
// GLOBAL, not per client. "XPEL is a paint protection film brand" is true for
// everyone; which brands a given shop carries is the per-client fact, and that
// lives on the service. Keeping the catalogue global means correcting a URL once
// fixes it for all 35 clients instead of 35 times.
//
// SEEDED WITHOUT WIKIDATA IDS, ON PURPOSE. Every brand below has a name and its
// real official site, both of which can be checked by looking. None has a `qid`,
// because the audit's single most common failure was inventing a plausible value
// for a fact nobody had — fabricated hours on 25 sites, fabricated publish dates
// on 32, service names invented from URL slugs on 327 pages. A guessed Wikidata
// id would be the same mistake wearing a better suit: it is the one field a
// reader would most reasonably trust, and the hardest to spot as wrong.
//
// So `qid` is filled only by an actual lookup, and a brand without one still
// works: it carries its name and its official URL into the markup, and simply
// contributes no wikidata sameAs. Absent beats invented.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

/** What a brand is FOR. A brand may sit in more than one — LLumar sells both. */
export type BrandCategory =
  | "ppf"
  | "window-film"
  | "ceramic-coating"
  | "vinyl-wrap"
  | "audio"
  | "detailing-chemical";

export const BRAND_CATEGORY_LABEL: Record<BrandCategory, string> = {
  ppf: "Paint protection film",
  "window-film": "Window film",
  "ceramic-coating": "Ceramic coating",
  "vinyl-wrap": "Vinyl wrap",
  audio: "Car audio",
  "detailing-chemical": "Detailing chemicals",
};

export interface Brand {
  /** Slug of the name. Stable, and what a service stores a reference to. */
  id: string;
  name: string;
  /** The manufacturer's own site. Checkable by looking, so safe to seed. */
  url?: string;
  categories: BrandCategory[];
  /** Filled ONLY by a real lookup. Never seeded, never guessed. */
  qid?: string;
  wikipedia?: string;
  /** When a lookup last ran, so "no Wikidata entry" is distinguishable from
   *  "never looked" — the difference between a fact and a gap. */
  checkedAt?: number;
  /** Added by the operator rather than shipped in the seed. */
  custom?: boolean;
  updatedAt: number;
}

export function brandId(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * The seed.
 *
 * Drawn from what these shops install, not from a directory. Where a brand
 * belongs to a parent company the installer-facing name is used, because that is
 * what goes on the invoice and what the customer searches for.
 */
const SEED: { name: string; url: string; categories: BrandCategory[] }[] = [
  // Paint protection film
  { name: "XPEL", url: "https://www.xpel.com/", categories: ["ppf", "window-film"] },
  { name: "SunTek", url: "https://www.suntekfilms.com/", categories: ["ppf", "window-film"] },
  { name: "STEK", url: "https://stekautomotive.com/", categories: ["ppf", "window-film"] },
  { name: "3M Scotchgard Pro", url: "https://www.3m.com/", categories: ["ppf"] },
  { name: "Avery Dennison", url: "https://graphics.averydennison.com/", categories: ["ppf", "vinyl-wrap"] },
  { name: "PremiumShield", url: "https://www.premiumshieldfilm.com/", categories: ["ppf"] },
  { name: "Hexis", url: "https://www.hexis-graphics.com/", categories: ["ppf", "vinyl-wrap"] },

  // Window film
  { name: "LLumar", url: "https://www.llumar.com/", categories: ["window-film", "ppf"] },
  { name: "3M Crystalline", url: "https://www.3m.com/", categories: ["window-film"] },
  { name: "Solar Gard", url: "https://www.solargard.com/", categories: ["window-film"] },
  { name: "Huper Optik", url: "https://huperoptik.com/", categories: ["window-film"] },
  { name: "Rayno", url: "https://raynofilm.com/", categories: ["window-film"] },
  { name: "Global Window Films", url: "https://globalwindowfilms.com/", categories: ["window-film"] },
  { name: "Madico", url: "https://www.madico.com/", categories: ["window-film"] },
  { name: "Geoshield", url: "https://geoshieldusa.com/", categories: ["window-film"] },
  { name: "FormulaOne", url: "https://www.llumar.com/", categories: ["window-film"] },

  // Ceramic coating
  { name: "Ceramic Pro", url: "https://ceramicpro.com/", categories: ["ceramic-coating"] },
  { name: "Gtechniq", url: "https://gtechniq.com/", categories: ["ceramic-coating", "detailing-chemical"] },
  { name: "System X", url: "https://systemxceramic.com/", categories: ["ceramic-coating"] },
  { name: "Modesta", url: "https://modesta.us/", categories: ["ceramic-coating"] },
  { name: "Opti-Coat", url: "https://optimumcarcare.com/", categories: ["ceramic-coating"] },
  { name: "CarPro CQuartz", url: "https://carpro.com/", categories: ["ceramic-coating", "detailing-chemical"] },
  { name: "Gyeon", url: "https://gyeonquartz.com/", categories: ["ceramic-coating", "detailing-chemical"] },
  { name: "Feynlab", url: "https://feynlab.com/", categories: ["ceramic-coating"] },
  { name: "IGL Coatings", url: "https://iglcoatings.com/", categories: ["ceramic-coating"] },

  // Vinyl wrap
  { name: "3M Wrap Film", url: "https://www.3m.com/", categories: ["vinyl-wrap"] },
  { name: "Inozetek", url: "https://inozetek.com/", categories: ["vinyl-wrap"] },
  { name: "TeckWrap", url: "https://teckwrap.com/", categories: ["vinyl-wrap"] },

  // Detailing chemicals
  { name: "Chemical Guys", url: "https://www.chemicalguys.com/", categories: ["detailing-chemical"] },
  { name: "Koch-Chemie", url: "https://www.koch-chemie.com/", categories: ["detailing-chemical"] },
  { name: "P&S Detail Products", url: "https://www.pandsdetailproducts.com/", categories: ["detailing-chemical"] },

  // Car audio
  { name: "Focal", url: "https://www.focal.com/", categories: ["audio"] },
  { name: "JL Audio", url: "https://www.jlaudio.com/", categories: ["audio"] },
  { name: "Rockford Fosgate", url: "https://www.rockfordfosgate.com/", categories: ["audio"] },
  { name: "Alpine", url: "https://www.alpine-usa.com/", categories: ["audio"] },
];

/**
 * Put the seed in place without touching anything already there.
 *
 * bulkAdd of the missing rows only. A brand the operator has corrected — a
 * changed URL, a QID filled in by a lookup, an extra category — must survive
 * re-seeding, because a re-seed happens on every app start and the operator's
 * edit is the more informed of the two.
 */
export async function seedBrands(): Promise<number> {
  // In ONE transaction, because the read and the write together are the check.
  // Two callers that both read an empty table will both try to insert it, and
  // the second gets a ConstraintError — which is exactly what happened the first
  // time this ran, since React invokes effects twice in development.
  return db.transaction("rw", db.brand, async () => {
    const rows = SEED.map((b) => ({ ...b, id: brandId(b.name) }));
    const have = new Set((await db.brand.bulkGet(rows.map((r) => r.id))).filter(Boolean).map((b) => b!.id));
    const fresh: Brand[] = rows
      .filter((r) => !have.has(r.id))
      .map((r) => ({ id: r.id, name: r.name, url: r.url, categories: r.categories, updatedAt: Date.now() }));
    if (fresh.length > 0) await db.brand.bulkAdd(fresh);
    return fresh.length;
  });
}

/**
 * Add a brand the seed does not have.
 *
 * The missing half of this catalogue. The seed is what these shops installed
 * when it was written, and the list moves: a film line is discontinued, a
 * manufacturer renames, a shop takes on something new. Until now a brand
 * outside the 35 shipped rows could not be entered at all — the picker is a
 * dropdown over the catalogue, so an unlisted name had no way in, and the
 * `custom` flag this interface declares was never set by anything.
 *
 * NO qid AND NO wikipedia, exactly like the seed. Both are filled only by a
 * real lookup. A brand with a name and its official site is already useful
 * markup; a brand with a guessed Wikidata id is a false claim about a company.
 *
 * Idempotent on the slug, and it never overwrites an existing row — a seeded
 * brand the operator has since corrected outranks anything typed into an add
 * box.
 */
export async function addBrand(
  name: string,
  opts: { url?: string; categories?: BrandCategory[] } = {},
): Promise<{ id: string; created: boolean } | undefined> {
  const clean = name.trim();
  if (!clean) return undefined;
  const id = brandId(clean);
  if (!id) return undefined;
  return db.transaction("rw", db.brand, async () => {
    const existing = await db.brand.get(id);
    if (existing) return { id, created: false };
    await db.brand.add({
      id,
      name: clean,
      url: opts.url?.trim() || undefined,
      categories: opts.categories ?? [],
      custom: true,
      updatedAt: Date.now(),
    });
    return { id, created: true };
  });
}

export async function brandsFor(category: BrandCategory): Promise<Brand[]> {
  const rows = await db.brand.where("categories").equals(category).toArray();
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function allBrands(): Promise<Brand[]> {
  return (await db.brand.toArray()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * sameAs for a brand — only what has been verified.
 *
 * The official URL is not sameAs material on its own here; it is the brand's
 * `url`. sameAs carries third-party corroboration, which means Wikipedia and
 * Wikidata, and only once a lookup actually found them.
 */
export function brandSameAs(b: Brand): string[] {
  const out: string[] = [];
  if (b.wikipedia) out.push(b.wikipedia);
  if (b.qid) out.push(`https://www.wikidata.org/wiki/${b.qid}`);
  return out;
}
