// ---------------------------------------------------------------------------
// The editor's powers for Claude (docs/PR-EDITOR-PLAN.md, Claude (MCP)): the same links, pictures, embeds and business blocks the
// toolbar adds, as a `blocks` list on create_pr_release / update_pr_release / create_placement_kit / update_placement_kit.
//
// Every block is built by src/lib/html/blocks.ts (the editor's own builders, from the client record) and goes through the same
// write path as any edit: sanitized, locked once approved, checked against the hard rules, fact check dropped on a change.
// Claude never invents a fact here: names, addresses, phones and the map come from the client record; a quote is a saved person's.
// ---------------------------------------------------------------------------
import { z } from "zod";
import { aboutBlock, authorBioBlock, contactBlock, ctaBlock, directionsEmbedBlock, embedBlock, faqBlock, figureBlock, gbpEmbedBlock, gbpEmbedUrl, linkHtml, napBlock, ownerName, pullQuoteBlock, youtubeEmbedUrl, businessName } from "../../src/lib/html/blocks.ts";
import { cidFromMapsUrl } from "../../src/lib/client/listingId.ts";
import { insertBlock, wrapAnchor } from "../../src/lib/html/edit.ts";
import { sanitizeHtml } from "../../src/lib/html/sanitize.ts";

const AT = z
  .union([z.enum(["start", "end"]), z.object({ afterParagraph: z.number().int().min(1).max(500) })])
  .optional()
  .describe('Where it goes: "start", "end" (the default) or { afterParagraph: n }, after the nth paragraph.');
const FILE_REF = z.object({ key: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), contentType: z.string(), size: z.number(), createdAt: z.number(), name: z.string().optional() });
const REL = z.enum(["nofollow", "sponsored", "ugc"]).optional().describe("Absent = a followed (dofollow) link.");

export const BLOCK = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("link"),
    anchor: z.string().min(1).max(300).describe("The words that carry the link. They must already be in the text (outside a link), unless append is true."),
    url: z.string().max(2000),
    rel: REL,
    newTab: z.boolean().optional(),
    anchorType: z.enum(["exact", "partial", "branded", "naked", "generic", "other"]).optional(),
    occurrence: z.number().int().min(1).max(50).optional().describe("Which place the words occur (default: the first)."),
    append: z.boolean().optional().describe("The words are not in the text: add a new paragraph holding just this link, at `at`."),
    at: AT,
  }),
  z.object({
    type: z.literal("image"),
    file: FILE_REF.optional().describe("The reference upload_file returned."),
    fileId: z.string().regex(/^[0-9a-f]{64}$/).optional().describe("Or the sha256 of a file already on one of this client's records."),
    alt: z.string().min(1).max(500).describe("Alt text. Required. Never contains the agency's name."),
    caption: z.string().max(500).optional(),
    source: z.string().max(300).optional().describe("Credit: who made it."),
    license: z.string().max(300).optional(),
    size: z.enum(["full", "half"]).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    featured: z.boolean().optional().describe("The featured picture (only one)."),
    at: AT,
  }),
  z.object({ type: z.literal("gbp_map"), listing: z.string().max(2000).optional().describe("Another location: its Google Maps link (…?cid=…) or id. Default: the client's own listing (the confirmed pin's, else the saved listing link's)."), at: AT }),
  z.object({ type: z.literal("youtube"), url: z.string().max(500), at: AT }),
  z.object({ type: z.literal("directions"), at: AT }),
  z.object({ type: z.literal("nap"), at: AT }).describe("Name, address, phone, website and hours from the client record."),
  z.object({ type: z.literal("about"), at: AT }).describe("The 'About <client>' boilerplate from the client record."),
  z.object({ type: z.literal("contact"), at: AT }).describe("The media contact from the client record."),
  z.object({ type: z.literal("author_bio"), at: AT }).describe("'About the author': the kit's saved author's bio. Link articles only."),
  z.object({ type: z.literal("cta"), label: z.string().min(1).max(80), url: z.string().max(2000), rel: REL, at: AT }),
  z.object({
    type: z.literal("pull_quote"),
    quote: z.string().min(1).max(1000).describe("The person's own words, as the user gave them or the client said them. Never invented."),
    speaker: z.string().max(200).optional().describe("A saved author profile's name, or the owner on the client record. Default: the owner."),
    title: z.string().max(200).optional().describe("Default: the owner's role on the client record."),
    at: AT,
  }),
  z.object({ type: z.literal("faq"), pairs: z.array(z.object({ q: z.string().min(1).max(300), a: z.string().min(1).max(2000) })).min(1).max(20), at: AT }),
]);

export const BLOCKS = z.array(BLOCK).min(1).max(30).optional().describe("Editor helpers, applied in order to the article's HTML: add a link on words in the text, a picture (with alt text), the client's Business Profile map, the business details (NAP), a quote, a call to action… Same as the app's toolbar.");

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * Apply blocks to HTML. `ctx`: { client: the project row, authors: the client's saved profiles, files: FileRefs on the client's records, kitAuthor? }.
 * Returns { html, images: new KitImage rows, notes } or throws a plain refusal.
 */
export function applyBlocks(html, blocks, ctx) {
  let out = sanitizeHtml(html);
  const images = [];
  const notes = [];
  const known = new Map((ctx.files ?? []).map((f) => [f.sha256, f]));
  const place = (block, b) => {
    if (!block) return false;
    out = insertBlock(out, block, b.at ?? "end");
    return true;
  };
  blocks.forEach((b, i) => {
    const n = `blocks[${i}] (${b.type})`;
    switch (b.type) {
      case "link": {
        const mk = (text) => linkHtml(clean({ url: b.url, anchor: text, rel: b.rel, newTab: b.newTab, anchorType: b.anchorType }));
        if (!mk(b.anchor)) throw new Error(`${n}: "${b.url}" can't be a link: use http(s)://, mailto: or tel:.`);
        const r = wrapAnchor(out, b.anchor, mk, b.occurrence ?? 1);
        if (r.anchor) {
          out = r.html;
          notes.push(`Linked “${r.anchor}” to ${b.url}${r.found > 1 ? ` (the ${b.occurrence ?? 1}${(b.occurrence ?? 1) === 1 ? "st" : "th"} of ${r.found} places)` : ""}.`);
        } else if (b.append) {
          place(`<p>${mk(b.anchor)}</p>`, b);
          notes.push(`Added a paragraph with the link “${b.anchor}” → ${b.url}.`);
        } else {
          throw new Error(`${n}: the words “${b.anchor}” are ${r.found ? `only ${r.found} place(s) outside a link, so occurrence ${b.occurrence} doesn't exist` : "not in the text (outside a link)"}. Use words that are in the text, or pass append: true to add a paragraph with the link.`);
        }
        break;
      }
      case "image": {
        const file = b.file ?? (b.fileId ? known.get(b.fileId) : undefined);
        if (!file) throw new Error(`${n}: ${b.fileId ? `the file ${b.fileId} is not on any of this client's records` : "give `file` (the reference upload_file returned) or `fileId`"}. Store it with upload_file first.`);
        if (!file.contentType?.startsWith("image/")) throw new Error(`${n}: that file is ${file.contentType}, not a picture.`);
        const fig = figureBlock(clean({ sha256: file.sha256, alt: b.alt, caption: b.caption, source: b.source, license: b.license, size: b.size, align: b.align, featured: b.featured }));
        if (!fig) throw new Error(`${n}: a picture needs alt text.`);
        known.set(file.sha256, file);
        images.push({ file, alt: b.alt });
        place(fig, b);
        notes.push(`Added a picture (${b.alt}).`);
        break;
      }
      case "gbp_map": {
        let block;
        if (b.listing) {
          const cid = /^\d{5,}$/.test(b.listing.trim()) ? b.listing.trim() : cidFromMapsUrl(b.listing);
          const url = cid ? gbpEmbedUrl(cid) : null;
          if (!url) throw new Error(`${n}: no listing id in "${b.listing}": it needs …?cid=<digits> or the digits themselves.`);
          block = embedBlock("gbp", url, `${businessName(ctx.client) || "Business"} on Google Maps`);
        } else {
          block = gbpEmbedBlock(ctx.client);
          if (!block) throw new Error(`${n}: this client has no listing id (a confirmed pin, or a saved listing link with ?cid=). Set the pin first, or pass listing.`);
        }
        place(block, b);
        notes.push("Added the Business Profile map.");
        break;
      }
      case "youtube": {
        const url = youtubeEmbedUrl(b.url);
        if (!url) throw new Error(`${n}: "${b.url}" is not a YouTube video link.`);
        place(embedBlock("youtube", url, "Video", 340), b);
        notes.push("Added the video.");
        break;
      }
      case "directions": {
        const block = directionsEmbedBlock(ctx.client);
        if (!block) throw new Error(`${n}: the client record has no street address.`);
        place(block, b);
        notes.push("Added directions to the shop.");
        break;
      }
      case "nap": {
        const block = napBlock(ctx.client);
        if (!block) throw new Error(`${n}: the client record has no business name.`);
        place(block, b);
        notes.push("Added the business details from the client record.");
        break;
      }
      case "about": {
        const block = aboutBlock(ctx.client);
        if (!block) throw new Error(`${n}: the client record has no business description (Client → Business).`);
        place(block, b);
        notes.push("Added the About boilerplate from the client record.");
        break;
      }
      case "contact": {
        const block = contactBlock(ctx.client);
        if (!block) throw new Error(`${n}: the client record has no owner, phone or email to name as the media contact.`);
        place(block, b);
        notes.push("Added the media contact from the client record.");
        break;
      }
      case "author_bio": {
        const a = ctx.kitAuthor;
        const block = a ? authorBioBlock(a.name, a.bio) : null;
        if (!block) throw new Error(`${n}: ${a ? `${a.name} has no bio saved` : "the kit has no saved author yet (pass author on the kit first)"}.`);
        place(block, b);
        notes.push(`Added the author bio for ${a.name}.`);
        break;
      }
      case "cta": {
        const block = ctaBlock(b.label, b.url, b.rel);
        if (!block) throw new Error(`${n}: "${b.url}" can't be a link.`);
        place(block, b);
        notes.push(`Added the button “${b.label}”.`);
        break;
      }
      case "pull_quote": {
        const owner = ownerName(ctx.client);
        const want = (b.speaker ?? owner).trim();
        if (!want) throw new Error(`${n}: the client record has no owner; name a saved author profile as the speaker.`);
        const norm = (s) => s.trim().toLowerCase();
        const person = norm(want) === norm(owner) ? { name: owner, title: (ctx.client.owner?.roleLabel || ctx.client.owner?.role || "") } : (ctx.authors ?? []).filter((a) => !a.archived).map((a) => ({ name: a.name, title: "" })).find((a) => norm(a.name) === norm(want));
        if (!person) throw new Error(`${n}: "${want}" is not the client's owner or one of its saved author profiles. A quote is only ever a real, saved person's.`);
        const title = b.title ?? (person.title ? String(person.title)[0].toUpperCase() + String(person.title).slice(1) : "");
        place(pullQuoteBlock(b.quote, person.name, title), b);
        notes.push(`Added a quote from ${person.name}.`);
        break;
      }
      case "faq": {
        place(faqBlock(b.pairs), b);
        notes.push(`Added ${b.pairs.length} question${b.pairs.length === 1 ? "" : "s"} and answers.`);
        break;
      }
    }
  });
  return { html: out, images, notes };
}

/** Every FileRef on a client's records (releases, kits, author headshots): what `fileId` can name. */
export function knownFiles(tables, projectId) {
  const refs = [];
  for (const r of tables.prRelease || []) if (r.projectId === projectId) refs.push(...(r.images || []).map((i) => i.file));
  for (const k of tables.placementKit || []) if (k.projectId === projectId) refs.push(...(k.images || []).map((i) => i.file));
  for (const a of tables.authorProfile || []) if (a.projectId === projectId && a.headshot) refs.push(a.headshot);
  return refs.filter((f) => f?.sha256);
}
