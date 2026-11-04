// ---------------------------------------------------------------------------
// The checks shown beside the editor (docs/PR-EDITOR-PLAN.md, Checks). Free: they read the text itself, the client record and the
// client's other copy; nothing is fetched here (the links' answers come from the server's link check and are passed in).
//
//   words        how long it is (against the length asked for, when one was)
//   links        how many (a distribution service usually allows 1 to 3)
//   pictures     alt text on every one; none too large; a featured one
//   targets      every link's target answers (from /api/links/check)
//   main target  a release links to the client's own site; an article's main link is one of the client's pages
//   NAP          a phone number in the text is the client's; a details block still matches the client record
//   anchors      the mix of anchor types the links use, read against the client's keywords and brand
//   similarity   how much it repeats the client's earlier releases and articles (5-word shingles, 80% = the vault-wide "reused")
//   fact check   a release's fact check (still required before Approve)
//
// Warnings are shown and never stop a save; the hard rules (agency name, disavow, clean html, locked copy) live in guards.ts.
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------
import { extractImages, extractLinks, htmlToPlain } from "./extract.ts";
import { displayPhone, napBlock, type BlockClient } from "./blocks.ts";
import { similarity, wordsOf } from "../placement/checks.ts";
import type { KitImage, PrRelease } from "../placement/types.ts";

export type CopyLevel = "ok" | "warn" | "bad" | "info";
export interface CopyFinding {
  id: "words" | "links" | "alt" | "size" | "featured" | "targets" | "main-target" | "nap" | "anchors" | "similar" | "fact-check";
  level: CopyLevel;
  label: string;
  detail?: string;
}

export interface LinkAnswer {
  status: number | null;
  ok: boolean;
  finalUrl?: string;
  redirected?: boolean;
  error?: string;
}

export interface CopyCheckInput {
  kind: "release" | "article";
  /** Sanitized HTML. */
  html: string;
  /** The stored pictures (their files have the size). */
  images?: readonly KitImage[];
  client?: BlockClient;
  /** The client's domain ("acme.com"), to tell its own links from others. */
  clientDomain?: string;
  /** The client's page URLs (site inventory). */
  pages?: readonly string[];
  /** An article's main link target. */
  mainTarget?: string;
  /** Anchor text → "exact" | "partial" | "branded" | "naked" | "generic" | "other". */
  classify?: (anchor: string) => string;
  /** The client's other releases and articles. */
  others?: readonly { label: string; text: string }[];
  /** How many links the distribution service allows (default 3 for a release; none for an article). */
  linkLimit?: number;
  /** The length the vendor asked for, in words. */
  wordTarget?: number;
  factCheck?: PrRelease["factCheck"];
  /** What /api/links/check said, by URL. */
  answers?: Readonly<Record<string, LinkAnswer>>;
}

export const DEFAULT_RELEASE_LINK_LIMIT = 3;
/** A picture over this is slow for a reader and refused by some services. */
export const BIG_PICTURE_BYTES = 1_500_000;

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
const bare = (d: string | undefined) => (d ?? "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").toLowerCase();
const pageKey = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
const isWeb = (u: string) => /^https?:\/\//i.test(u);
const digits10 = (s: string) => s.replace(/\D/g, "").slice(-10);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** US phone numbers written in a text, as their 10 digits. */
export function phonesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![\d.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\d])/g)) out.push(digits10(m[0]));
  return [...new Set(out)];
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function copyChecks(i: CopyCheckInput): CopyFinding[] {
  const out: CopyFinding[] = [];
  const text = htmlToPlain(i.html);
  const words = wordsOf(text).length;
  const links = extractLinks(i.html).filter((l) => isWeb(l.url));
  const pics = extractImages(i.html);
  const domain = bare(i.clientDomain);
  const own = (u: string) => !!domain && (hostOf(u) === domain || hostOf(u).endsWith(`.${domain}`));

  // words
  if (i.wordTarget) {
    const off = Math.abs(words - i.wordTarget) / i.wordTarget;
    out.push({ id: "words", level: off <= 0.1 ? "ok" : "warn", label: `${words} words`, detail: off <= 0.1 ? `The vendor asked for about ${i.wordTarget}.` : `The vendor asked for ${i.wordTarget}: ${words > i.wordTarget ? `${words - i.wordTarget} over` : `${i.wordTarget - words} short`}.` });
  } else if (i.kind === "release") {
    out.push({ id: "words", level: words === 0 ? "info" : words < 150 ? "warn" : words > 1200 ? "warn" : "ok", label: `${words} words`, detail: words > 0 && words < 150 ? "Short for a release: distribution services usually want 300 to 800 words." : words > 1200 ? "Long for a release: most readers stop well before this." : undefined });
  } else {
    out.push({ id: "words", level: "info", label: `${words} words` });
  }

  // links
  const limit = i.linkLimit ?? (i.kind === "release" ? DEFAULT_RELEASE_LINK_LIMIT : undefined);
  if (limit !== undefined) out.push({ id: "links", level: links.length > limit ? "warn" : "ok", label: `${plural(links.length, "link")}`, detail: links.length > limit ? `A distribution service usually allows up to ${limit}: the extra ${plural(links.length - limit, "link")} may be stripped or cost more.` : `Up to ${limit} is usual for a distribution service.` });
  else out.push({ id: "links", level: "info", label: plural(links.length, "link") });

  // pictures: alt text, size, featured
  const known = i.images ?? [];
  const noAlt = pics.filter((p) => !p.alt.trim()).length;
  if (pics.length) out.push({ id: "alt", level: noAlt ? "bad" : "ok", label: noAlt ? `${plural(noAlt, "picture")} without alt text` : (pics.length === 1 ? "The picture has alt text" : `All ${pics.length} pictures have alt text`), detail: noAlt ? "Every picture needs alt text: it is what a reader who can't see it, and a search engine, gets." : undefined });
  else out.push({ id: "alt", level: "info", label: "No pictures", detail: i.kind === "release" ? "A picture or two make a release easier to place." : undefined });
  const big = known.filter((k) => k.file.size > BIG_PICTURE_BYTES && pics.some((p) => p.sha256 === k.file.sha256));
  if (big.length) out.push({ id: "size", level: "warn", label: `${plural(big.length, "picture")} over ${(BIG_PICTURE_BYTES / 1e6).toFixed(1)} MB`, detail: big.map((b) => `${b.file.name ?? b.file.sha256.slice(0, 8)} (${(b.file.size / 1e6).toFixed(1)} MB)`).join(", ") + ". Resize before sending: large pictures load slowly and some services refuse them." });
  if (pics.length && !pics.some((p) => p.featured) && i.kind === "release") out.push({ id: "featured", level: "info", label: "No featured picture", detail: "Pick one in the picture form: services use it as the release's main image." });

  // targets answer
  if (links.length) {
    const asked = i.answers ? links.filter((l) => i.answers![l.url]) : [];
    if (!i.answers || !asked.length) out.push({ id: "targets", level: "info", label: "Link targets not checked yet", detail: "Check them: a free request to each address, nothing is spent." });
    else {
      const bad = asked.filter((l) => !i.answers![l.url].ok);
      const moved = asked.filter((l) => i.answers![l.url].ok && i.answers![l.url].redirected);
      out.push({
        id: "targets",
        level: bad.length ? "bad" : moved.length ? "warn" : "ok",
        label: bad.length ? `${plural(bad.length, "link target")} did not answer` : moved.length ? `${plural(moved.length, "link")} redirect${moved.length === 1 ? "s" : ""}` : (asked.length === 1 ? "The link target answers" : `All ${asked.length} link targets answer`),
        detail: [...bad.map((l) => `${l.url}: ${i.answers![l.url].status != null ? `HTTP ${i.answers![l.url].status}` : i.answers![l.url].error ?? "no answer"}`), ...moved.map((l) => `${l.url} → ${i.answers![l.url].finalUrl}: link to the final address`), ...asked.filter((l) => i.answers![l.url].ok && !i.answers![l.url].redirected).map((l) => `${l.url}: HTTP ${i.answers![l.url].status}`)].join("; ") || undefined,
      });
    }
  }

  // main target
  if (i.kind === "article") {
    if (i.mainTarget) {
      if (!i.pages?.length) out.push({ id: "main-target", level: "info", label: "Main link not compared to the site", detail: "The client's pages are not stored yet (Pages: run the site inventory)." });
      else {
        const hit = i.pages.some((p) => pageKey(p) === pageKey(i.mainTarget!));
        out.push({ id: "main-target", level: hit ? "ok" : "warn", label: hit ? "The main link goes to one of the client's pages" : "The main link is not one of the client's stored pages", detail: hit ? undefined : "Check the address: a typo, a page that moved, or a page the inventory has not read yet." });
      }
    }
  } else if (domain) {
    const mine = links.filter((l) => own(l.url));
    out.push({ id: "main-target", level: mine.length ? "ok" : "warn", label: mine.length ? `${plural(mine.length, "link")} to the client's site` : "No link to the client's site", detail: mine.length ? undefined : "A release is sent to build the client's links: link the words that name the service to the page that sells it." });
  }

  // NAP
  const nap = i.client ? napBlock(i.client) : null;
  const numbers = phonesIn(text);
  const clientPhone = digits10(i.client?.business?.telephone ?? "");
  const wrong = clientPhone ? numbers.filter((n) => n !== clientPhone) : [];
  const hasBlock = /<div class="rl-block rl-nap"/.test(i.html);
  const blockText = hasBlock ? htmlToPlain(/<div class="rl-block rl-nap"[\s\S]*?<\/div>/.exec(i.html)?.[0] ?? "") : "";
  const blockStale = hasBlock && nap ? norm(htmlToPlain(nap)) !== norm(blockText) : false;
  if (wrong.length) out.push({ id: "nap", level: "bad", label: `Phone ${displayPhone(wrong[0])} is not the client's`, detail: `The client record has ${displayPhone(i.client?.business?.telephone)}. Use the Details button, which fills it from the record.` });
  else if (blockStale) out.push({ id: "nap", level: "warn", label: "The details block no longer matches the client record", detail: "The client's name, address, phone or hours changed (or the block was edited by hand). Remove it and add it again with the Details button." });
  else if (numbers.length || hasBlock) out.push({ id: "nap", level: "ok", label: hasBlock ? "The details match the client record" : "The phone number is the client's" });
  else out.push({ id: "nap", level: "info", label: "No phone or address in the text", detail: "The Details button adds the client's name, address, phone and hours exactly as Google has them." });

  // anchors
  const ownLinks = links.filter((l) => own(l.url) || (i.pages ?? []).some((p) => pageKey(p) === pageKey(l.url)));
  if (ownLinks.length && i.classify) {
    const types = ownLinks.map((l) => l.anchorType || i.classify!(l.anchor));
    const count = (t: string) => types.filter((x) => x === t).length;
    const exact = count("exact");
    const mix = ["exact", "partial", "branded", "naked", "generic", "other"].map((t) => [t, count(t)] as const).filter(([, n]) => n > 0).map(([t, n]) => `${n} ${t}`).join(", ");
    const heavy = exact >= 2 || (ownLinks.length >= 2 && exact / ownLinks.length > 0.5);
    out.push({ id: "anchors", level: heavy ? "warn" : "ok", label: `Anchors: ${mix}`, detail: heavy ? "More than half the links to the client use an exact-match keyword. Vary them: one exact at most, then partial or brand." : undefined });
  }

  // similarity
  if (i.others?.length && words >= 40) {
    let best: { label: string; s: number } | null = null;
    for (const o of i.others) {
      const s = similarity(text, o.text);
      if (!best || s > best.s) best = { label: o.label, s };
    }
    if (best && best.s >= 0.8) out.push({ id: "similar", level: "warn", label: `${Math.round(best.s * 100)}% the same as ${best.label}`, detail: "Search engines treat copy this close to the client's earlier copy as a repeat. Rewrite it." });
    else if (best && best.s >= 0.4) out.push({ id: "similar", level: "info", label: `${Math.round(best.s * 100)}% like ${best.label}`, detail: "Some overlap with earlier copy; under 80% is fine." });
    else out.push({ id: "similar", level: "ok", label: "Not a repeat of the client's earlier copy" });
  }

  // fact check
  if (i.kind === "release") {
    if (!i.factCheck) out.push({ id: "fact-check", level: "warn", label: "No fact check recorded", detail: "Record it before approving (SOP-Press-Release-Verification): an approved release can't be changed." });
    else out.push({ id: "fact-check", level: i.factCheck.result === "pass" ? "ok" : "bad", label: i.factCheck.result === "pass" ? "Fact check passed" : "Fact check failed", detail: i.factCheck.result === "pass" ? undefined : "A failed fact check blocks approval." });
  }
  return out;
}
