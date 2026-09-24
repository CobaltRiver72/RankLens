// ---------------------------------------------------------------------------
// Backlink module — Google disavow file builder.
//
// Turns a set of queued "disavow-review" actions into a valid disavow.txt for
// upload to Google's Disavow Links tool. Everything runs locally; the file is
// built in-memory and handed to the browser's download — nothing is uploaded.
//
// Format (per Google's spec):
//   • lines beginning with `#` are comments (ignored by Google)
//   • `domain:example.com` disavows every link from that registrable domain
//   • a bare URL on its own line disavows that single linking page
//
// Disavowing is destructive to rankings — the caller surfaces that warning.
//
// Every line is VALIDATED, not just trimmed. The URLs come from third-party
// exports, and a raw value can carry a newline the URL parser forgave on the
// way in: written out verbatim, "…/a\ndomain:client.com" is a second line that
// disavows the client. And nothing on the client's own domains is ever written,
// however it got into the queue — crawler exports do include a client's own
// properties linking to each other.
// ---------------------------------------------------------------------------

import { domainKeys } from "@/lib/backlinks/canonical";
import { downloadBlob } from "@/lib/export";

/** Reduce a domainKey / host / URL to a bare registrable-domain host. */
function toRegistrableDomain(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (s === "") return "";
  // Strip scheme, credentials, path/query/fragment, then a leading www.
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.replace(/^[^/@]*@/, "");
  s = s.split(/[/?#]/, 1)[0] ?? s;
  s = s.replace(/^www\./, "");
  return s;
}

/** Whitespace or a control character anywhere means it is not one line's worth of URL. */
const NOT_ONE_LINE = /[\s\u0000-\u001f\u007f]/;

/** A host fit for a `domain:` line — ASCII (punycode), or null. */
function domainLine(raw: string): string | null {
  const host = toRegistrableDomain(raw);
  if (!host || NOT_ONE_LINE.test(host)) return null;
  try {
    // The URL parser's IDNA step: "münchen.de" → "xn--mnchen-3ya.de".
    const ascii = new URL("https://" + host).hostname.replace(/^www\./, "");
    return /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(ascii) ? ascii : null;
  } catch {
    return null;
  }
}

/**
 * A full http(s) URL fit for a line of its own, or null. A scheme-less value
 * (a canonical key: "spam.net/a") is refused rather than guessed at — the key
 * dropped the scheme and www, so no URL rebuilt from it is sure to be the page.
 */
function urlLine(raw: string): string | null {
  const t = raw.trim();
  if (!t || NOT_ONE_LINE.test(t) || !/^https?:\/\//i.test(t)) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export interface DisavowRefusal {
  entry: string;
  reason: "own-domain" | "invalid";
}

/** What would be written, and what was held back and why. */
export interface DisavowPlan {
  domains: string[];
  urls: string[];
  refused: DisavowRefusal[];
}

/**
 * Validate, dedupe and sort the entries, and hold back any on `ownDomains` (the
 * client's own sites — GSC property, client domain, the hosts its backlinks
 * point at) or that cannot be a valid line.
 */
export function planDisavow(opts: { domains: string[]; urls: string[]; ownDomains?: readonly string[] }): DisavowPlan {
  const own = new Set<string>();
  for (const d of opts.ownDomains ?? []) {
    const k = domainKeys(d.replace(/^sc-domain:/i, "")).domainKey;
    if (k) own.add(k);
  }
  const isOwn = (hostOrUrl: string) => {
    const k = domainKeys(hostOrUrl).domainKey;
    return !!k && own.has(k);
  };

  const refused: DisavowRefusal[] = [];
  const domainSet = new Set<string>();
  for (const d of opts.domains) {
    if (!d.trim()) continue;
    const host = domainLine(d);
    if (!host) refused.push({ entry: d, reason: "invalid" });
    else if (isOwn(host)) refused.push({ entry: host, reason: "own-domain" });
    else domainSet.add(host);
  }

  // Dedup + sort the linking-page URLs (skipping any already covered by a
  // domain line is Google's job; we keep them as exported, normalised).
  const urlSet = new Set<string>();
  for (const u of opts.urls) {
    if (!u.trim()) continue;
    const url = urlLine(u);
    if (!url) refused.push({ entry: u, reason: "invalid" });
    else if (isOwn(url)) refused.push({ entry: url, reason: "own-domain" });
    else urlSet.add(url);
  }

  return { domains: [...domainSet].sort(), urls: [...urlSet].sort(), refused };
}

/** The file for a plan. Only planned lines are written — refusals never are. */
export function renderDisavow(plan: DisavowPlan, project?: string): string {
  // A newline in the project name would end the comment and start a live line.
  const label = project && project.trim() !== "" ? project.replace(/[\r\n]+/g, " ").trim() : "project";
  const lines: string[] = [`# RankLens disavow export — ${label} — generated locally`];
  for (const host of plan.domains) lines.push(`domain:${host}`);
  for (const url of plan.urls) lines.push(url);
  return `${lines.join("\n")}\n`;
}

export function buildDisavowText(opts: {
  domains: string[];
  urls: string[];
  project?: string;
  ownDomains?: readonly string[];
}): string {
  return renderDisavow(planDisavow(opts), opts.project);
}

/** Build a text/plain Blob and hand it to the download (mirrors downloadCsv). */
export function downloadDisavow(text: string, projectSlug: string): void {
  downloadBlob(`${projectSlug}-disavow.txt`, new Blob([text], { type: "text/plain;charset=utf-8;" }));
}
