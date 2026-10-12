// ---------------------------------------------------------------------------
// Import a vendor price sheet (e.g. LinkDetective's export — Domain, Min
// Price, Avg Price, Median, Seller contact, Sellers, DR, Traffic,
// Ref. Domains, Backlinks, Keywords) into the global Link Marketplace.
//
// Column matching is tolerant (case/whitespace/punctuation-insensitive) since
// different marketplace tools label the same thing slightly differently.
// Re-importing refreshes pricing/metrics for domains already on file — it
// never touches status/notes (that's the agency's own workflow state, not
// export data) — and only adds a contact if it isn't already recorded.
// ---------------------------------------------------------------------------

import Papa from "papaparse";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorContact } from "@/lib/marketplace/types";
import { suspendSync, flushSync } from "@/lib/vault";
import { isVendorDomain, normalizeVendorDomain, readCsvFile } from "@/lib/marketplace/ahrefsRefDomains";
import { sameContact } from "@/lib/marketplace/linkDetective";
import { vendorRowsByHost } from "@/lib/metricsCache";

/** Rows per write transaction — the same bound every other bulk importer here uses. */
const WRITE_BATCH_SIZE = 1000;

export interface VendorImportResult {
  added: number;
  updated: number;
  skipped: number;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const COLUMN_ALIASES = {
  domain: ["domain", "website", "site", "url"],
  // A sheet with one plain "Price" column: that is what you'd pay, so it is the min price.
  minPrice: ["minprice", "min", "price"],
  avgPrice: ["avgprice", "averageprice", "avg", "average"],
  medianPrice: ["median", "medianprice"],
  sellerContact: ["sellercontact", "contact", "email"],
  sellersCount: ["sellers", "sellerscount", "numberofsellers"],
  dr: ["dr", "domainrating", "da"], // tolerate "DA" labels — it's really DR, see the sidebar tooltip
  traffic: ["traffic", "organictraffic", "estimatedtraffic"],
  refDomains: ["refdomains", "referringdomains", "refdomainscount"],
  backlinks: ["backlinks", "backlinkscount"],
  keywords: ["keywords", "keywordscount", "organickeywords"],
  currency: ["currency", "pricecurrency"],
} as const;

function pick(row: Record<string, string>, headerMap: Map<string, string>, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const realHeader = headerMap.get(alias);
    if (realHeader && row[realHeader]) return row[realHeader];
  }
  return undefined;
}

/**
 * A sheet number, or undefined when the cell doesn't state one — never a
 * partial read.
 *
 * This was parseFloat, which reads the longest numeric PREFIX and ignores the
 * rest: "1.2K" came back 1.2, "3M" 3, "1 200" 1, and "12,5" (a decimal comma)
 * 125 once the commas were stripped — all silently wrong numbers on real
 * vendors. And a leading currency sign made it NaN, so "$1,200" imported as no
 * price at all, which drops the vendor into Needs data where the next Refresh
 * spends LinkDetective quota to re-learn a price the sheet had.
 */
export function parseSheetNumber(v: string | undefined): number | undefined {
  if (v == null) return undefined;
  let s = v
    .trim()
    .replace(/^[$€£¥]\s*/, "")
    .replace(/\s*(?:usd|eur|gbp|[$€£])$/i, "")
    .trim();
  if (!s) return undefined;
  let mult = 1;
  const suffix = /^(.*?)\s*([kmb])$/i.exec(s);
  if (suffix) {
    s = suffix[1];
    mult = suffix[2].toLowerCase() === "k" ? 1e3 : suffix[2].toLowerCase() === "m" ? 1e6 : 1e9;
  }
  let n: number;
  if (/^\d{1,3}(?:[,   ]\d{3})+(?:\.\d+)?$/.test(s)) n = Number(s.replace(/[,   ]/g, "")); // 1,234 · 1 234 · 1,234.50
  else if (/^\d+(?:\.\d+)?$/.test(s)) n = Number(s); // 1234 · 1234.5
  else if (/^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(",", ".")); // 12,5 — a decimal comma
  else return undefined;
  if (!Number.isFinite(n)) return undefined;
  // Rounded to cents only when scaled, so 1.2 × 1000 can't come out 1199.9999999999998.
  return mult === 1 ? n : Math.round(n * mult * 100) / 100;
}

/** The currency a price cell (or a Currency column) names: "€120", "120 EUR", "GBP". Undefined when it names none. */
export function parseSheetCurrency(v: string | undefined): string | undefined {
  const s = (v ?? "").trim();
  if (!s) return undefined;
  if (/€|eur/i.test(s)) return "EUR";
  if (/£|gbp/i.test(s)) return "GBP";
  if (/\$|usd/i.test(s)) return "USD";
  return /^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : undefined;
}

function contactFromRaw(raw: string | undefined): VendorContact | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  return { id: uid(), email: isEmail ? v : undefined, url: isEmail ? undefined : v };
}

/** Everything the sheet says about one domain, folded across every row that names it. */
interface SheetEntry {
  minPrice?: number;
  avgPrice?: number;
  medianPrice?: number;
  sellersCount?: number;
  importDomainRating?: number;
  importTraffic?: number;
  refDomains?: number;
  backlinksCount?: number;
  keywordsCount?: number;
  /** The prices' currency, when the sheet said (parseSheetCurrency). */
  priceCurrency?: string;
  contacts: VendorContact[];
}

const SHEET_FIELDS = [
  "minPrice",
  "avgPrice",
  "medianPrice",
  "sellersCount",
  "importDomainRating",
  "importTraffic",
  "refDomains",
  "backlinksCount",
  "keywordsCount",
] as const;

export async function importVendorCsv(file: File): Promise<VendorImportResult> {
  const text = await readCsvFile(file);
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy" });
  const fields = parsed.meta.fields ?? [];
  const headerMap = new Map(fields.map((f) => [normalizeHeader(f), f]));

  // Fold the file to ONE entry per domain before touching the database. Rows
  // used to become one update each, all computed from the same pre-import
  // snapshot, so a domain named on several rows (one per seller) kept only the
  // last row's contact — every earlier one was overwritten by the next update.
  const entries = new Map<string, SheetEntry>();
  let skipped = 0;
  for (const row of parsed.data) {
    const domainRaw = pick(row, headerMap, COLUMN_ALIASES.domain);
    // The same fold, and the same "is this a domain at all" test, as every other
    // writer of vendor.domain — a sheet cell like "N/A" or a formula is not one.
    const domain = normalizeVendorDomain(domainRaw);
    if (!isVendorDomain(domain)) {
      skipped += 1;
      continue;
    }
    const values: Omit<SheetEntry, "contacts"> = {
      minPrice: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.minPrice)),
      avgPrice: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.avgPrice)),
      medianPrice: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.medianPrice)),
      sellersCount: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.sellersCount)),
      importDomainRating: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.dr)),
      importTraffic: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.traffic)),
      refDomains: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.refDomains)),
      backlinksCount: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.backlinks)),
      keywordsCount: parseSheetNumber(pick(row, headerMap, COLUMN_ALIASES.keywords)),
    };
    const entry = entries.get(domain) ?? { contacts: [] };
    // A later row's number wins where it has one; a blank cell never erases an earlier row's.
    for (const k of SHEET_FIELDS) if (values[k] !== undefined) entry[k] = values[k];
    // "€120" is 120 euros, not 120 dollars: the currency goes with the price.
    const cur = parseSheetCurrency(pick(row, headerMap, COLUMN_ALIASES.currency)) ?? [COLUMN_ALIASES.minPrice, COLUMN_ALIASES.avgPrice, COLUMN_ALIASES.medianPrice].map((a) => parseSheetCurrency(pick(row, headerMap, a))).find(Boolean);
    if (cur && (values.minPrice !== undefined || values.avgPrice !== undefined || values.medianPrice !== undefined)) entry.priceCurrency = cur;
    const contact = contactFromRaw(pick(row, headerMap, COLUMN_ALIASES.sellerContact));
    if (contact && !entry.contacts.some((c) => sameContact(c, contact))) entry.contacts.push(contact);
    entries.set(domain, entry);
  }

  // Batched, and each batch re-reads its rows INSIDE its own transaction, like
  // the other importers: 25k sequential single-row updates computed from a
  // snapshot taken before the loop took minutes and could write stale contacts
  // over anything another writer changed meanwhile.
  let added = 0;
  let updated = 0;
  const domains = [...entries.keys()];
  const release = suspendSync({ markDirty: true });
  try {
    for (let i = 0; i < domains.length; i += WRITE_BATCH_SIZE) {
      const batch = domains.slice(i, i + WRITE_BATCH_SIZE);
      await db.transaction("rw", db.linkVendor, async () => {
        // Both spellings of an IDN, so a Unicode-stored vendor isn't twinned.
        const byDomain = await vendorRowsByHost(batch);
        const now = Date.now();
        const toPut: LinkVendor[] = [];
        for (const domain of batch) {
          const e = entries.get(domain)!;
          const matches = byDomain.get(domain);
          if (matches?.length) {
            for (const v of matches) {
              const contacts = v.contacts.slice();
              for (const c of e.contacts) if (!contacts.some((x) => sameContact(x, c))) contacts.push({ ...c, id: uid() });
              const next: LinkVendor = { ...v, contacts, updatedAt: now };
              for (const k of SHEET_FIELDS) next[k] = e[k] ?? v[k];
              // New prices bring their own currency (none named: dollars); a sheet without prices leaves the old pair alone.
              if (e.minPrice !== undefined || e.avgPrice !== undefined || e.medianPrice !== undefined) next.priceCurrency = e.priceCurrency;
              toPut.push(next);
            }
            updated += matches.length;
          } else {
            const next: LinkVendor = {
              id: uid(),
              domain,
              contacts: e.contacts,
              status: "available",
              source: `import:${file.name}`,
              createdAt: now,
              updatedAt: now,
            };
            for (const k of SHEET_FIELDS) next[k] = e[k];
            if (e.priceCurrency) next.priceCurrency = e.priceCurrency;
            toPut.push(next);
            added += 1;
          }
        }
        if (toPut.length) await db.linkVendor.bulkPut(toPut);
      });
    }
  } finally {
    release();
    await flushSync();
  }

  return { added, updated, skipped };
}
