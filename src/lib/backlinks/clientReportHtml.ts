// ---------------------------------------------------------------------------
// The printable "links to your website" summary the Backlinks screen hands to a client (src/views/backlinks/ReportModal.tsx). It is a client
// report like the others: the Shop Positioner skin (src/lib/report/brand/), the kit's plain voice (no tool names, no jargon), every decline or gap
// paired with what happens about it, and TO CONFIRM for a figure we do not have.
//
// Pure: the screen reads the reconciled links and the counts and passes them in already worked out; this only draws the page.
// ---------------------------------------------------------------------------

import { SP_BRAND, type BrandSpec } from "../report/brand/brands.ts";
import { COVER_EYEBROW, renderBrandDoc, type BrandSection } from "../report/brand/skin.ts";
import { bullet, esc, honestBlock, statRow } from "../report/brand/parts.ts";
import { TO_CONFIRM, pageName, plainText } from "../report/brand/plain.ts";

export interface BacklinkReportInput {
  /** "Client · Project" as the screen names it. */
  reportName: string;
  /** yyyy-mm-dd the report was made. */
  date: string;
  /** The date as a person reads it. */
  dateText: string;
  totalLinks: number;
  /** Websites linking to the site. */
  totalDomains: number;
  /** Links in both Google's own data and another source. */
  confirmed: number;
  /** Links found by two or more sources. */
  multiSource: number;
  /** 0 to 100, or null when it can't be worked out. */
  coveragePct: number | null;
  buckets: { label: string; count: number }[];
  top: { domain: string; target: string | null; strength: number | null }[];
  notListed: number;
  unchecked: number;
  onlyInGoogle: number;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** What each reconciliation bucket is called to a client (no tool names, no export talk). */
export const CLIENT_BUCKET_LABEL: Record<string, string> = {
  confirmed: "Confirmed in Google's own data and by another source",
  "gsc-only": "Only in Google's own data so far",
  "crawler-unverified": "Found by another source, not in Google's data, not checked yet",
  "crawler-indexed": "Found by another source, and the page is listed in Google",
  "crawler-not-indexed": "The linking page is not listed in Google",
};

export function renderBacklinkReportHtml(i: BacklinkReportInput, brand: BrandSpec = SP_BRAND): string {
  const sec: BrandSection[] = [];
  const add = (group: string, html: string) => void (html && sec.push({ group, html }));
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

  add("rank", `<section><h2>Where the links stand</h2><p class="sub">Every link we know about, sorted by how well it has been checked.</p>${i.buckets.length ? table('<th>How it was checked</th><th class="n">Links</th>', i.buckets.map((b) => `<tr><td>${esc(b.label)}</td><td class="n">${fmt(b.count)}</td></tr>`).join("")) : `<p class="sub">No links yet.</p>`}</section>`);
  add(
    "rank",
    `<section><h2>The 20 strongest confirmed links</h2><p class="sub">The strength score runs from 0 to 100, higher is stronger. It comes from an outside tool and is an estimate.</p>${table(
      '<th>Website</th><th>Page linked</th><th class="n">Strength score</th>',
      i.top.length
        ? i.top.map((t) => `<tr><td>${esc(t.domain)}</td><td>${t.target ? esc(pageName(t.target, { cap: true })) : `<span class="tc">${TO_CONFIRM}</span>`}</td>${t.strength == null ? `<td class="n tc">${TO_CONFIRM}</td>` : `<td class="n">${esc(String(t.strength))}</td>`}</tr>`).join("")
        : `<tr><td colspan="3" class="was">No confirmed links yet. A link is confirmed once it shows in Google's own data and in another source.</td></tr>`,
    )}</section>`,
  );

  const gaps: { what: string; doing: string }[] = [];
  if (i.notListed > 0) gaps.push({ what: `${fmt(i.notListed)} ${plural(i.notListed, "link sits", "links sit")} on pages Google has not listed.`, doing: "These come first: we ask Google to list the page, or contact the website." });
  if (i.unchecked > 0) gaps.push({ what: `${fmt(i.unchecked)} ${plural(i.unchecked, "link", "links")} found by other sources ${plural(i.unchecked, "is", "are")} not in Google's data and ${plural(i.unchecked, "has", "have")} not been checked.`, doing: "Not being in Google's data does not mean Google ignores a link. We run a check to confirm each one." });
  if (i.onlyInGoogle > 0) gaps.push({ what: `${fmt(i.onlyInGoogle)} ${plural(i.onlyInGoogle, "link shows", "links show")} in Google's own data but in none of our other sources.`, doing: "Our other sources have not found them yet." });
  const first = gaps[0];
  add(
    "honest",
    honestBlock({
      band: first ? first.what : "Every link found by our other sources is either confirmed in Google's data or has been checked.",
      ...(first ? { bandDoing: first.doing, bandIsDecline: true } : {}),
      pairs: gaps.slice(1),
      notes: ["Google's link data is a sample, so a link missing from it is 'not in Google's data', which does not mean Google ignores it."],
    }),
  );

  const stats = [
    { value: fmt(i.totalLinks), label: "links found" },
    { value: fmt(i.totalDomains), label: "websites linking to your site" },
    { value: fmt(i.confirmed), label: "confirmed links" },
    { value: i.coveragePct == null ? TO_CONFIRM : `${Math.round(i.coveragePct)}%`, label: "of the links other sources found are also in Google's data" },
  ];
  const bullets = [`${fmt(i.totalDomains)} ${plural(i.totalDomains, "website links", "websites link")} to your site.`, `${fmt(i.confirmed)} ${plural(i.confirmed, "link is", "links are")} confirmed in Google's own data and by another source.`, `${fmt(i.multiSource)} ${plural(i.multiSource, "link was", "links were")} found by two or more sources.`].map(bullet);
  return renderBrandDoc({
    title: `Links to your website, ${plainText(i.reportName)}`,
    year: Number(i.date.slice(0, 4)),
    cover: { eyebrow: COVER_EYEBROW, lines: [i.reportName, "Links to your website"], red: "SEO Report", sub: esc(i.dateText) },
    short: { title: "The links pointing at your site", bullets, stats: statRow(stats) },
    sections: sec,
    closing: { eyebrow: `{brand} &nbsp;&middot;&nbsp; ${esc(i.reportName)}`, line1: "Every link counted.", line2: "Every gap named." },
  }, brand);
}
