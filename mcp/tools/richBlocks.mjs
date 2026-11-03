// ---------------------------------------------------------------------------
// The editor's powers for Claude (docs/PR-EDITOR-PLAN.md, Claude (MCP)): the same links, pictures, embeds and business blocks the
// toolbar adds, as a `blocks` list on create_pr_release / update_pr_release / create_placement_kit / update_placement_kit.
//
// Every block is built by src/lib/html/blocks.ts (the editor's own builders, from the client record) and goes through the same
// write path as any edit: sanitized, locked once approved, checked against the hard rules, fact check dropped on a change.
// Claude never invents a fact here: names, addresses, phones and the map come from the client record; a quote is a saved person's.
// ---------------------------------------------------------------------------
import { z } from "zod";
import { aboutBlock, authorBioBlock, contactBlock, ctaBlock, directionsEmbedBlock, embedBlock, faqBlock, figureBlock, gbpEmbedBlock, gbpEmbedUrl, linkHtml, napBlock, ownerName, pullQuoteBlock, tableBlock, youtubeEmbedUrl, businessName } from "../../src/lib/html/blocks.ts";
import { cidFromMapsUrl } from "../../src/lib/client/listingId.ts";
import { changeLink, removeAt, replaceAt, splitBlocks, wrapAnchor } from "../../src/lib/html/edit.ts";
import { extractImages, extractLinks } from "../../src/lib/html/extract.ts";
import { blockIndex, kindOf, outline } from "../../src/lib/html/outline.ts";
import { copyChecks } from "../../src/lib/html/copyChecks.ts";
import { sanitizeHtml } from "../../src/lib/html/sanitize.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { loadFromVault } from "../vaultSource.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { anchorClassifier } from "../anchors.mjs";

const AT = z
  .union([z.enum(["start", "end"]), z.object({ afterParagraph: z.number().int().min(1).max(500) }), z.object({ afterBlock: z.string().max(40) }), z.object({ beforeBlock: z.string().max(40) })])
  .optional()
  .describe('Where it goes: "start", "end" (the default), { afterParagraph: n }, or { afterBlock: "nap1" } / { beforeBlock: "faq1" } (a block id from the outline the last answer gave).');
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
  z.object({ type: z.literal("table"), rows: z.array(z.array(z.string().max(500)).min(1).max(8)).min(1).max(40).describe("Rows of cell text; the first row is the header unless header is false."), header: z.boolean().optional(), at: AT }),
  z.object({ type: z.literal("html"), html: z.string().min(1).max(100_000).describe("A paragraph, heading, list or section as HTML. Cleaned like everything else."), at: AT }),
  z.object({ type: z.literal("faq"), pairs: z.array(z.object({ q: z.string().min(1).max(300), a: z.string().min(1).max(2000) })).min(1).max(20), at: AT }),
]);

/** Insert a block of HTML at a position: start, end, after the nth paragraph, or next to a block by its id. */
export function insertAt(html, block, at = "end") {
  const parts = splitBlocks(html);
  let index = parts.length;
  if (at === "start") index = 0;
  else if (typeof at === "object") {
    if (at.afterParagraph) {
      let n = 0;
      for (let i = 0; i < parts.length; i++) if (kindOf(parts[i]) === "p" && ++n === at.afterParagraph) index = i + 1;
    } else {
      const id = at.afterBlock ?? at.beforeBlock;
      const at0 = blockIndex(html, id);
      if (at0 < 0) throw new Error(`There is no block "${id}" in the text. The outline in the last answer lists the ids.`);
      index = at.afterBlock ? at0 + 1 : at0;
    }
  }
  parts.splice(index, 0, block);
  return sanitizeHtml(parts.join(""));
}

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
    out = insertAt(out, block, b.at ?? "end");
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
      case "table": {
        const block = tableBlock(b.rows, b.header ?? true);
        if (!block) throw new Error(`${n}: the table has no rows.`);
        place(block, b);
        notes.push(`Added a table (${b.rows.length} rows).`);
        break;
      }
      case "html": {
        const block = sanitizeHtml(b.html);
        if (!block.trim()) throw new Error(`${n}: nothing is left of that HTML after cleaning (scripts and unsafe markup are removed).`);
        place(block, b);
        notes.push("Added the HTML.");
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

// ---- changing and removing what is there -------------------------------------------------------------------------

const REL_EDIT = z.enum(["nofollow", "sponsored", "ugc"]);
export const EDIT = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("set_link"),
    link: z.string().min(1).max(300).describe('The link: its id from the outline ("link2") or its anchor text.'),
    occurrence: z.number().int().min(1).max(50).optional().describe("When the link is named by anchor text and several share it: which one (default the first)."),
    url: z.string().max(2000).optional(),
    anchor: z.string().min(1).max(300).optional().describe("New anchor text (replaces the link's words)."),
    rel: REL_EDIT.nullable().optional().describe("null makes it a followed link."),
    newTab: z.boolean().optional(),
    anchorType: z.enum(["exact", "partial", "branded", "naked", "generic", "other"]).nullable().optional().describe("null clears it."),
  }),
  z.object({ op: z.literal("remove_link"), link: z.string().min(1).max(300), occurrence: z.number().int().min(1).max(50).optional() }).describe("Takes the link off and keeps its words."),
  z.object({
    op: z.literal("set_image"),
    image: z.string().min(1).max(80).describe('The picture: its id from the outline ("image1") or its file id (sha256).'),
    alt: z.string().min(1).max(500).optional(),
    caption: z.string().max(500).nullable().optional().describe("null clears it."),
    source: z.string().max(300).nullable().optional().describe("The credit. null clears it."),
    license: z.string().max(300).nullable().optional(),
    size: z.enum(["full", "half"]).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    featured: z.boolean().optional(),
  }),
  z.object({ op: z.literal("remove"), target: z.string().min(1).max(80).describe('A block id from the outline ("nap1", "faq1", "gbp1", "youtube1", "image1", "table1", "pullquote1", "p3", "h2"…) or a picture\'s file id.') }).describe("Takes a whole block out: a paragraph, a picture, an embed, the business details, a table, a quote."),
  z.object({ op: z.literal("replace"), target: z.string().min(1).max(80), with: BLOCK }).describe("Replaces a block by another one in the same place (a paragraph by new HTML, the NAP block by a fresh one from the client record, an FAQ by new questions…)."),
]);
export const EDITS = z.array(EDIT).min(1).max(40).optional().describe("Changes to what is already in the text, applied in order after bodyHtml and before blocks: change or take off a link, change a picture, remove or replace a block. Ids come from the outline in the last answer (get_pr_release / get_placement_kit, or any write): they are the nth thing of its kind, so re-read them after a change.");

function linkNumber(html, key, occurrence = 1) {
  const m = /^link(\d+)$/i.exec(key.trim());
  const links = extractLinks(html);
  if (m) {
    const n = Number(m[1]);
    if (n < 1 || n > links.length) throw new Error(`There is no ${key}: the text has ${links.length} link${links.length === 1 ? "" : "s"}.`);
    return n;
  }
  const hits = links.map((l, i) => [l, i + 1]).filter(([l]) => l.anchor.toLowerCase() === key.trim().toLowerCase());
  if (!hits.length) throw new Error(`No link with the anchor text “${key}”. The outline lists the links with their ids.`);
  if (occurrence > hits.length) throw new Error(`Only ${hits.length} link${hits.length === 1 ? " has" : "s have"} the anchor text “${key}”.`);
  return hits[occurrence - 1][1];
}

/** Apply the edits, then the blocks. Returns { html, images (new pictures to keep a file reference for), notes }. */
export function applyChanges(html, { edits, blocks }, ctx) {
  let out = sanitizeHtml(html);
  const images = [];
  const notes = [];
  (edits ?? []).forEach((e, i) => {
    const n = `edits[${i}] (${e.op})`;
    try {
      if (e.op === "set_link" || e.op === "remove_link") {
        const num = linkNumber(out, e.link, e.occurrence);
        const change = e.op === "remove_link" ? { unlink: true } : { url: e.url, anchor: e.anchor, rel: e.rel, newTab: e.newTab, anchorType: e.anchorType };
        if (e.op === "set_link" && e.url !== undefined && !linkHtml({ url: e.url, anchor: "x" })) throw new Error(`"${e.url}" can't be a link: use http(s)://, mailto: or tel:.`);
        const next = changeLink(out, num, Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)));
        if (next === null) throw new Error(`there is no link ${num}`);
        out = next;
        notes.push(e.op === "remove_link" ? `Took the link off “${e.link}” (the words stay).` : `Changed link ${e.link}.`);
      } else if (e.op === "set_image") {
        const idx = blockIndex(out, e.image);
        const part = idx >= 0 ? splitBlocks(out)[idx] : "";
        if (idx < 0 || kindOf(part) !== "image") throw new Error(`there is no picture "${e.image}" in the text`);
        const cur = extractImages(part)[0];
        const pick = (k, v) => (v === undefined ? cur[k] : (v ?? undefined));
        const fig = figureBlock({ sha256: cur.sha256, alt: e.alt ?? cur.alt, caption: pick("caption", e.caption), source: pick("source", e.source), license: pick("license", e.license), size: e.size ?? cur.size, align: e.align ?? cur.align, featured: e.featured ?? cur.featured });
        if (!fig) throw new Error("a picture needs alt text");
        out = replaceAt(out, idx, fig);
        if (e.featured) {
          // Only one featured picture: the others lose the flag.
          const parts = splitBlocks(out);
          out = sanitizeHtml(parts.map((p, k) => (k !== idx && kindOf(p) === "image" ? p.replace(' data-featured="true"', "") : p)).join(""));
        }
        notes.push(`Changed the picture ${e.image}.`);
      } else if (e.op === "remove") {
        const idx = blockIndex(out, e.target);
        if (idx < 0) throw new Error(`there is no block "${e.target}"`);
        out = removeAt(out, idx);
        notes.push(`Removed ${e.target}.`);
      } else if (e.op === "replace") {
        const idx = blockIndex(out, e.target);
        if (idx < 0) throw new Error(`there is no block "${e.target}"`);
        const r = applyBlocks("", [{ ...e.with, at: "start" }], ctx);
        out = replaceAt(out, idx, r.html);
        images.push(...r.images);
        notes.push(`Replaced ${e.target}.`);
      }
    } catch (err) {
      throw new Error(`${n}: ${err.message}`);
    }
  });
  if (blocks?.length) {
    const r = applyBlocks(out, blocks, ctx);
    out = r.html;
    images.push(...r.images);
    notes.push(...r.notes);
  }
  return { html: out, images, notes };
}

// ---- reading it all, with the checks -------------------------------------------------------------------------------

/**
 * The outline (every block, link and picture with its id) and the checks the editor shows, for a piece of HTML.
 * `kind` "release" or "article"; `tables` needs sitePage, prRelease and placementKit. With checkLinks the server asks each link's target (free); with withAnchors the anchor mix is judged too (reads only).
 */
export async function copyView({ kind, html, p, tables, images = [], factCheck, mainTarget, wordTarget, selfId, month, checkLinks = false, withAnchors = false }) {
  const pages = (tables.sitePage || []).filter((s) => s.projectId === p.id).map((s) => s.url);
  const others = [];
  for (const r of tables.prRelease || []) if (r.projectId === p.id && r.id !== selfId && !(kind === "release" && r.month === month)) others.push({ label: `the ${r.month} release`, text: r.body || "" });
  for (const k of tables.placementKit || []) if (k.projectId === p.id && k.id !== selfId) others.push({ label: `the article “${k.title}”`, text: k.copyText || "" });
  let classify;
  // The anchor mix needs the client's backlink data (the whole vault is read): the reads ask for it, the writes' answers leave it out.
  if (withAnchors) try {
    const exp = (await loadFromVault()).find((x) => x.project.id === p.id);
    if (exp) classify = (await anchorClassifier(exp)).classify;
  } catch {
    /* the anchor mix is left out */
  }
  let answers;
  if (checkLinks) {
    const urls = [...new Set(extractLinks(html).map((l) => l.url).filter((u) => /^https?:\/\//i.test(u)))];
    answers = {};
    for (let i = 0; i < urls.length; i += 12) {
      const res = await authedFetch("/api/links/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: urls.slice(i, i + 12) }) });
      const body = await res.json().catch(() => null);
      for (const r of body?.results ?? []) answers[r.url] = r;
    }
  }
  const checks = copyChecks({ kind, html, images, client: p, clientDomain: projectDomain(p) ?? undefined, pages, mainTarget, classify, others, wordTarget, factCheck, answers });
  return { outline: outline(html), checks: checks.map((c) => ({ id: c.id, level: c.level, label: c.label, ...(c.detail ? { detail: c.detail } : {}) })) };
}
