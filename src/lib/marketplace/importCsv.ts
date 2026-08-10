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
  minPrice: ["minprice", "min"],
  avgPrice: ["avgprice", "averageprice", "avg", "average"],
  medianPrice: ["median", "medianprice"],
  sellerContact: ["sellercontact", "contact", "email"],
  sellersCount: ["sellers", "sellerscount", "numberofsellers"],
  dr: ["dr", "domainrating", "da"], // tolerate "DA" labels — it's really DR, see the sidebar tooltip
  traffic: ["traffic", "organictraffic", "estimatedtraffic"],
  refDomains: ["refdomains", "referringdomains", "refdomainscount"],
  backlinks: ["backlinks", "backlinkscount"],
  keywords: ["keywords", "keywordscount", "organickeywords"],
} as const;

function pick(row: Record<string, string>, headerMap: Map<string, string>, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const realHeader = headerMap.get(alias);
    if (realHeader && row[realHeader]) return row[realHeader];
  }
  return undefined;
}

function num(v: string | undefined): number | undefined {
  if (v == null || v === "") return undefined;
  const n = parseFloat(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

function contactFromRaw(raw: string | undefined): VendorContact | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  return { id: uid(), email: isEmail ? v : undefined, url: isEmail ? undefined : v };
}

function sameContact(a: VendorContact, b: VendorContact): boolean {
  return (!!a.email && a.email === b.email) || (!!a.url && a.url === b.url);
}

export async function importVendorCsv(file: File): Promise<VendorImportResult> {
  const text = await file.text();
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy" });
  const fields = parsed.meta.fields ?? [];
  const headerMap = new Map(fields.map((f) => [normalizeHeader(f), f]));

  const existingRows = await db.linkVendor.toArray();
  const byDomain = new Map(existingRows.map((v) => [v.domain, v]));

  const now = Date.now();
  const toAdd: LinkVendor[] = [];
  const toUpdate: { id: string; changes: Partial<LinkVendor> }[] = [];
  let skipped = 0;

  for (const row of parsed.data) {
    const domainRaw = pick(row, headerMap, COLUMN_ALIASES.domain);
    const domain = domainRaw ? normalizeDomain(domainRaw) : "";
    if (!domain) {
      skipped += 1;
      continue;
    }

    const minPrice = num(pick(row, headerMap, COLUMN_ALIASES.minPrice));
    const avgPrice = num(pick(row, headerMap, COLUMN_ALIASES.avgPrice));
    const medianPrice = num(pick(row, headerMap, COLUMN_ALIASES.medianPrice));
    const sellersCount = num(pick(row, headerMap, COLUMN_ALIASES.sellersCount));
    const importDomainRating = num(pick(row, headerMap, COLUMN_ALIASES.dr));
    const importTraffic = num(pick(row, headerMap, COLUMN_ALIASES.traffic));
    const refDomains = num(pick(row, headerMap, COLUMN_ALIASES.refDomains));
    const backlinksCount = num(pick(row, headerMap, COLUMN_ALIASES.backlinks));
    const keywordsCount = num(pick(row, headerMap, COLUMN_ALIASES.keywords));
    const contact = contactFromRaw(pick(row, headerMap, COLUMN_ALIASES.sellerContact));

    const existing = byDomain.get(domain);
    if (existing) {
      const contacts = existing.contacts.slice();
      if (contact && !contacts.some((c) => sameContact(c, contact))) contacts.push(contact);
      toUpdate.push({
        id: existing.id,
        changes: {
          minPrice: minPrice ?? existing.minPrice,
          avgPrice: avgPrice ?? existing.avgPrice,
          medianPrice: medianPrice ?? existing.medianPrice,
          sellersCount: sellersCount ?? existing.sellersCount,
          importDomainRating: importDomainRating ?? existing.importDomainRating,
          importTraffic: importTraffic ?? existing.importTraffic,
          refDomains: refDomains ?? existing.refDomains,
          backlinksCount: backlinksCount ?? existing.backlinksCount,
          keywordsCount: keywordsCount ?? existing.keywordsCount,
          contacts,
          updatedAt: now,
        },
      });
    } else {
      const vendor: LinkVendor = {
        id: uid(),
        domain,
        minPrice,
        avgPrice,
        medianPrice,
        sellersCount,
        importDomainRating,
        importTraffic,
        refDomains,
        backlinksCount,
        keywordsCount,
        contacts: contact ? [contact] : [],
        status: "available",
        source: `import:${file.name}`,
        createdAt: now,
        updatedAt: now,
      };
      toAdd.push(vendor);
      byDomain.set(domain, vendor); // guards against the same domain twice within one file
    }
  }

  if (toAdd.length > 0) await db.linkVendor.bulkAdd(toAdd);
  for (const u of toUpdate) await db.linkVendor.update(u.id, u.changes);

  return { added: toAdd.length, updated: toUpdate.length, skipped };
}
