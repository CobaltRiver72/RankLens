// ---------------------------------------------------------------------------
// The blocks the editor inserts, as HTML — built from the client record, never typed by hand, so a
// name, address or phone in a release is the one on the Google listing (docs/PR-EDITOR-PLAN.md).
//
// Used by the editor's toolbar and by the MCP helpers (add the NAP block, add the Business Profile
// map): the same strings both ways. Everything returned is already inside the sanitizer's allow-list.
// Pure: the app, the MCP and the server load it.
// ---------------------------------------------------------------------------
import type { BusinessFacts, DayHours, OwnerIdentity } from "../client/types.ts";
import { clientCid } from "../client/listingId.ts";
import { sanitizeHtml, safeEmbedUrl, safeLinkUrl } from "./sanitize.ts";

/** What the blocks read from a client (a Project fits). */
export interface BlockClient {
  name?: string;
  client?: string;
  business?: Partial<BusinessFacts> | null;
  owner?: Partial<OwnerIdentity> | null;
  homePoint?: { cid?: string | number | null } | null;
}

export const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const SHORT: Record<string, string> = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };

/** "17:30" → "5:30 PM". */
export function clock12(hhmm: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  if (!m) return hhmm ?? "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** Opening hours in one line per run of days that share them: "Mon–Fri 8:00 AM–5:00 PM; Sat closed". */
export function formatHours(hours: readonly DayHours[] | undefined): string {
  if (!hours?.length) return "";
  const order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const byDay = new Map<string, string[]>();
  for (const h of hours) {
    const t = h.closed ? "closed" : h.opens && h.closes ? `${clock12(h.opens)}–${clock12(h.closes)}` : "";
    if (!t) continue;
    byDay.set(h.day, [...(byDay.get(h.day) ?? []), t]);
  }
  const runs: { from: string; to: string; text: string }[] = [];
  for (const d of order) {
    const text = byDay.get(d)?.join(", ");
    if (!text) continue;
    const last = runs[runs.length - 1];
    if (last && last.text === text && order.indexOf(last.to) === order.indexOf(d) - 1) last.to = d;
    else runs.push({ from: d, to: d, text });
  }
  return runs.map((r) => `${r.from === r.to ? SHORT[r.from] : `${SHORT[r.from]}–${SHORT[r.to]}`} ${r.text}`).join("; ");
}

/** "+13038565983" → "(303) 856-5983" (US numbers); anything else is returned as it is. */
export function displayPhone(tel: string | undefined): string {
  const d = (tel ?? "").replace(/[^\d+]/g, "");
  const m = /^(?:\+?1)?(\d{3})(\d{3})(\d{4})$/.exec(d);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (tel ?? "").trim();
}

const telHref = (tel: string) => `tel:${tel.replace(/[^\d+]/g, "")}`;

/** The business name as Google shows it (GBP name first), else the client's name. */
export function businessName(c: BlockClient): string {
  return (c.business?.gmbName || c.business?.legalName || c.name || "").trim();
}

/** One line: "123 Main St, Suite 4, Town, ST 12345". */
export function addressLine(c: BlockClient): string {
  const b = c.business ?? {};
  const cityState = [b.addressLocality, [b.addressRegion, b.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [b.streetAddress, b.addressLine2, cityState].filter((x) => x && String(x).trim()).join(", ");
}

export function websiteOf(c: BlockClient): string {
  const w = (c.business?.website || "").trim();
  if (w) return /^https?:\/\//i.test(w) ? w : `https://${w}`;
  const d = (c.client || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  return d ? `https://${d}` : "";
}

const hostOf = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/** Name, address, phone, website and hours, with the facts as the client record holds them. Null when there is no name. */
export function napBlock(c: BlockClient): string | null {
  const name = businessName(c);
  if (!name) return null;
  const b = c.business ?? {};
  const addr = addressLine(c);
  const web = websiteOf(c);
  const hours = formatHours(b.hours);
  const parts = [
    `<p><strong>${esc(name)}</strong></p>`,
    addr ? `<p>${esc(addr)}</p>` : "",
    b.telephone ? `<p>Phone: <a href="${esc(telHref(b.telephone))}">${esc(displayPhone(b.telephone))}</a></p>` : "",
    web ? `<p>Website: <a href="${esc(web)}">${esc(hostOf(web))}</a></p>` : "",
    hours ? `<p>Hours: ${esc(hours)}</p>` : "",
  ];
  return sanitizeHtml(`<div class="rl-block rl-nap" data-block="nap">${parts.join("")}</div>`);
}

/** The "About <client>" boilerplate: the Google Business Profile description, else the short one. Null when the client record has none. */
export function aboutBlock(c: BlockClient): string | null {
  const name = businessName(c);
  const b = c.business ?? {};
  const text = (b.gbpDescription || b.description || b.disambiguatingDescription || "").trim();
  if (!name || !text) return null;
  const paras = text.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`);
  return sanitizeHtml(`<div class="rl-block rl-about" data-block="about"><h3>About ${esc(name)}</h3>${paras.join("")}</div>`);
}

/** The owner's name as printed. */
export function ownerName(c: BlockClient): string {
  const o = c.owner ?? {};
  return (o.displayName || [o.firstName, o.lastName].filter(Boolean).join(" ")).trim();
}

/** The media contact: the owner (name and role), the shop's phone, and an email. Null when there is nobody to name. */
export function contactBlock(c: BlockClient): string | null {
  const o = c.owner ?? {};
  const b = c.business ?? {};
  const person = ownerName(c);
  const role = (o.roleLabel || (o.role && o.role !== "other" ? o.role[0].toUpperCase() + o.role.slice(1) : "")).trim();
  const tel = o.telephone || b.telephone;
  const mail = o.email || b.email;
  if (!person && !tel && !mail) return null;
  const parts = [
    person ? `<p><strong>${esc(person)}</strong>${role ? `, ${esc(role)}` : ""}${businessName(c) ? `, ${esc(businessName(c))}` : ""}</p>` : businessName(c) ? `<p><strong>${esc(businessName(c))}</strong></p>` : "",
    tel ? `<p>Phone: <a href="${esc(telHref(tel))}">${esc(displayPhone(tel))}</a></p>` : "",
    mail ? `<p>Email: <a href="${esc(`mailto:${mail}`)}">${esc(mail)}</a></p>` : "",
  ];
  return sanitizeHtml(`<div class="rl-block rl-contact" data-block="contact"><h3>Media contact</h3>${parts.join("")}</div>`);
}

/** "About the author": the saved person's name and bio, the same wording on every placement. Null without a bio. */
export function authorBioBlock(name: string, bio: string): string | null {
  if (!name.trim() || !bio.trim()) return null;
  const paras = bio.trim().split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`);
  return sanitizeHtml(`<div class="rl-block rl-about" data-block="about"><h3>About ${esc(name.trim())}</h3>${paras.join("")}</div>`);
}

/** A button-style link: Book now, Call us, Get a quote. */
export function ctaBlock(label: string, url: string, rel?: "nofollow" | "sponsored" | "ugc"): string | null {
  const href = safeLinkUrl(url);
  if (!href || !label.trim()) return null;
  return sanitizeHtml(`<div class="rl-block rl-cta" data-block="cta"><p><a class="rl-button" href="${esc(href)}"${rel ? ` rel="${rel}"` : ""}>${esc(label.trim())}</a></p></div>`);
}

/** A pull quote from a person: their words, then "— Name, Title". */
export function pullQuoteBlock(quote: string, name: string, title?: string): string {
  return sanitizeHtml(`<blockquote class="rl-pullquote" data-block="pullquote"><p>“${esc(quote.trim().replace(/^[“"]|[”"]$/g, ""))}”</p><footer class="rl-attrib">— ${esc(name.trim())}${title?.trim() ? `, ${esc(title.trim())}` : ""}</footer></blockquote>`);
}

/** A table from rows of cell text (the first row is the header unless `header` is false). Null without rows. */
export function tableBlock(rows: readonly (readonly string[])[], header = true): string | null {
  const body = rows.filter((r) => r.length);
  if (!body.length) return null;
  const cols = Math.max(...body.map((r) => r.length));
  const cell = (tag: "th" | "td", t: string | undefined) => `<${tag}>${esc(t ?? "").replace(/\n/g, "<br>")}</${tag}>`;
  const tr = (r: readonly string[], tag: "th" | "td") => `<tr>${Array.from({ length: cols }, (_, i) => cell(tag, r[i])).join("")}</tr>`;
  return sanitizeHtml(`<table><tbody>${body.map((r, i) => tr(r, header && i === 0 ? "th" : "td")).join("")}</tbody></table>`);
}

/** Question and answer pairs: each question a small heading, each answer a paragraph. */
export function faqBlock(pairs: readonly { q: string; a: string }[]): string {
  const body = pairs
    .filter((p) => p.q.trim() && p.a.trim())
    .map((p) => `<h3>${esc(p.q.trim())}</h3><p>${esc(p.a.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return sanitizeHtml(`<div class="rl-block rl-faq" data-block="faq">${body}</div>`);
}

// ---- embeds -----------------------------------------------------------------

/** A Google Business Profile map for a listing id (the cid): https://www.google.com/maps?cid=<cid>&output=embed. */
export function gbpEmbedUrl(cid: string | number): string | null {
  const id = String(cid).trim();
  return /^\d{5,}$/.test(id) ? `https://www.google.com/maps?cid=${id}&output=embed` : null;
}

/** Directions TO an address: https://www.google.com/maps?daddr=<address>&output=embed. */
export function directionsEmbedUrl(address: string): string | null {
  const a = address.trim();
  return a ? `https://www.google.com/maps?daddr=${encodeURIComponent(a)}&output=embed` : null;
}

/** The embed URL of a YouTube link (watch, youtu.be, shorts or embed); null for anything else. */
export function youtubeEmbedUrl(link: string): string | null {
  try {
    const u = new URL(link.trim());
    const host = u.hostname.replace(/^www\.|^m\./, "");
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") id = u.searchParams.get("v") ?? "";
      else {
        const m = /^\/(?:embed|shorts|live)\/([^/?]+)/.exec(u.pathname);
        id = m?.[1] ?? "";
      }
    }
    return /^[A-Za-z0-9_-]{6,15}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  } catch {
    return null;
  }
}

export type EmbedKind = "gbp" | "youtube" | "directions";

/** An embed block around an allowed iframe URL. Null when the URL is not one the sanitizer allows. */
export function embedBlock(kind: EmbedKind, url: string, title: string, height = 360): string | null {
  const src = safeEmbedUrl(url);
  if (!src) return null;
  return sanitizeHtml(`<div class="rl-embed" data-kind="${kind}"><iframe src="${esc(src)}" title="${esc(title)}" width="600" height="${Math.round(height)}"${kind === "youtube" ? " allowfullscreen" : ""}></iframe></div>`);
}

/** The client's Business Profile map block, from its listing id (the pin's, else the saved listing link's). Null when there is no id. */
export function gbpEmbedBlock(c: BlockClient): string | null {
  const cid = clientCid(c as Parameters<typeof clientCid>[0]);
  const url = cid ? gbpEmbedUrl(cid) : null;
  return url ? embedBlock("gbp", url, `${businessName(c) || "Business"} on Google Maps`) : null;
}

export function directionsEmbedBlock(c: BlockClient): string | null {
  const addr = addressLine(c);
  const url = addr ? directionsEmbedUrl(addr) : null;
  return url ? embedBlock("directions", url, `Directions to ${businessName(c) || "the shop"}`) : null;
}

// ---- pictures and links -------------------------------------------------------

export interface FigureInput {
  /** The file store id (a picture of ours) or an https URL. */
  sha256?: string;
  src?: string;
  alt: string;
  caption?: string;
  source?: string;
  license?: string;
  size?: "full" | "half";
  align?: "left" | "center" | "right";
  featured?: boolean;
}

/** A picture with its caption and credit. Null without alt text (required) or without a usable source. */
export function figureBlock(f: FigureInput): string | null {
  if (!f.alt.trim()) return null;
  const src = f.sha256 ? `/api/files/${f.sha256}` : (f.src ?? "");
  const credit = [f.source ? `Photo: ${f.source}` : "", f.license ? `Licence: ${f.license}` : ""].filter(Boolean).join(" · ");
  const cap = [f.caption?.trim() ? esc(f.caption.trim()) : "", credit ? `<span class="rl-credit">${esc(credit)}</span>` : ""].filter(Boolean).join(" ");
  const html = `<figure class="rl-img" data-size="${f.size ?? "full"}" data-align="${f.align ?? "center"}"${f.featured ? ' data-featured="true"' : ""}><img src="${esc(src)}" alt="${esc(f.alt.trim())}"${f.sha256 ? ` data-file="${esc(f.sha256)}"` : ""}${f.source ? ` data-source="${esc(f.source)}"` : ""}${f.license ? ` data-license="${esc(f.license)}"` : ""}>${cap ? `<figcaption>${cap}</figcaption>` : ""}</figure>`;
  const clean = sanitizeHtml(html);
  return clean.includes("<img") ? clean : null;
}

/** An inline link: the anchor text linking to the URL. Null when the URL is not one a link may carry. */
export function linkHtml(o: { url: string; anchor: string; rel?: "nofollow" | "sponsored" | "ugc"; newTab?: boolean; anchorType?: string }): string | null {
  const href = safeLinkUrl(o.url);
  if (!href || !o.anchor.trim()) return null;
  return sanitizeHtml(`<a href="${esc(href)}"${o.rel ? ` rel="${o.rel}"` : ""}${o.newTab ? ' target="_blank"' : ""}${o.anchorType ? ` data-anchor-type="${esc(o.anchorType)}"` : ""}>${esc(o.anchor.trim())}</a>`);
}
