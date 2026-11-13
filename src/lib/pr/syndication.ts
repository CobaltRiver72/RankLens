// ---------------------------------------------------------------------------
// Syndication URLs: a monthly PR release is picked up by other sites. This is
// the pure side of recording those pickups in bulk.
//
//   parseUrlList      pasted text -> clean, de-duplicated URLs (+ what was refused)
//   controlUrl        a page on the same host that cannot exist
//   classifyControl   what that page answering says about the host's status codes
//   judgeSyndication  page result + control result -> what we can honestly say
//
// The 404 control test: some sites answer 200 (or redirect to the home page)
// for any address, so a "200" on a syndicated URL proves nothing there, and a
// page that has gone can look alive. One made-up address per HOST tells us
// whether that host's status codes can be trusted. The fetching lives in
// server/syndication.mjs; this file does no I/O.
//
// Pure, erasable TypeScript only: the MCP and the server load it directly.
// ---------------------------------------------------------------------------
import { getDomain } from "tldts";

export type ControlVerdict =
  /** The made-up page returned 404/410: status codes on this host mean something. */
  | "honest-404"
  /** It returned 200 at its own address: every address "exists". */
  | "soft-200"
  /** It was redirected to another page that returned 200 (usually the home page). */
  | "soft-redirect"
  /** The host refuses robots (401/403/429/503/999): nothing learned. */
  | "blocked"
  /** A server error or an odd 4xx: nothing learned. */
  | "error"
  /** The host could not be reached. */
  | "unreachable";

export interface ControlResult {
  host: string;
  controlUrl: string;
  verdict: ControlVerdict;
  statusCode: number | null;
  /** Where it ended up, when that is not the control URL itself. */
  finalUrl?: string;
  checkedAt: number;
  note: string;
  /** The made-up page, when the host answered it with a page, carried a link to the client (a box that appears on every page). */
  clientLinkOnControl?: boolean;
}

/** What a syndicated URL turned out to be. */
export type SyndicationState =
  /** The page answered 2xx and carries a link to the client, on a host whose status codes can be trusted. */
  | "live"
  /** A link is in the page, but the host answers 200 to pages that do not exist, so the page itself can't be shown to exist. Never counted live. */
  | "live-unverified"
  /** The page answered 2xx on a host with honest 404s, and has no link to the client. */
  | "link-missing"
  /** 2xx, no link, and the host answers 200 for anything: may be a soft 404. */
  | "suspect-soft-404"
  /** The control was rate-limited; no conclusion about the page. */
  | "control-inconclusive"
  /** The page answered 404 or 410. */
  | "gone"
  /** The host refused the check (nothing concluded). */
  | "blocked"
  /** The page could not be fetched (nothing concluded). */
  | "unreachable";

export interface SyndicationJudgement {
  state: SyndicationState;
  /** True when a 2xx on this host is evidence the page exists (honest-404 control). */
  statusTrusted: boolean;
  reason: string;
}

// --- URLs ---------------------------------------------------------------------

const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|msclkid|mc_cid|mc_eid|igshid|ref_src)$/i;

/** One clean http(s) URL, or null. Default scheme https; host lowercased; #fragment and tracking params dropped. */
export function normalizeSyndicationUrl(raw: string): string | null {
  let s = String(raw ?? "").trim();
  s = s.replace(/^[<("'[]+/, "").replace(/[>)"'\],;.]+$/, "");
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    // "example.com/story" is a URL; "hello" and "a@b.com" are not.
    if (!/^[^\s/@]+\.[a-z]{2,}([/?#:]|$)/i.test(s)) return null;
    s = `https://${s}`;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname || !u.hostname.includes(".")) return null;
  u.hash = "";
  u.username = "";
  u.password = "";
  for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
  let out = u.toString();
  if (u.pathname === "/" && !u.search) out = out.replace(/\/$/, "");
  return out;
}

export interface ParsedUrlList {
  urls: string[];
  duplicates: number;
  rejected: { text: string; reason: string }[];
}

/** Pasted lines (or comma/space separated) -> clean URLs. A line that is not a URL is reported, never guessed at. */
export function parseUrlList(text: string): ParsedUrlList {
  const tokens = String(text ?? "")
    .replace(/,(?=\s*(https?:\/\/|www\.))/gi, "\n")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const urls: string[] = [];
  const rejected: ParsedUrlList["rejected"] = [];
  let duplicates = 0;
  for (const t of tokens) {
    const n = normalizeSyndicationUrl(t);
    if (!n) {
      rejected.push({ text: t, reason: "not a web address" });
      continue;
    }
    const key = dedupeKey(n);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    urls.push(n);
  }
  return { urls, duplicates, rejected };
}

/** Two spellings of one page (www or not, a trailing slash, http/https) are one. */
export function dedupeKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    // Decode safe path characters only; encoded separators still identify different pages.
    const path = u.pathname.replace(/%[0-9a-f]{2}/gi, token => {
      const char = String.fromCharCode(parseInt(token.slice(1), 16));
      return /[A-Za-z0-9._~+ -]/.test(char) ? char : token.toUpperCase();
    }).replace(/\/+$/, "") || "";
    return `${host}${path}${u.search}`;
  } catch {
    return url.toLowerCase();
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** The registrable domain (news.example.co.uk -> example.co.uk); the host itself when there is none. */
export function registrableDomain(urlOrHost: string): string {
  const host = /^[a-z][a-z0-9+.-]*:\/\//i.test(urlOrHost) ? hostOf(urlOrHost) : urlOrHost.toLowerCase();
  return getDomain(host) || host;
}

// --- the control test ----------------------------------------------------------

function shortHash(s: string): string {
  // FNV-1a, 32 bits: only needs to be stable and look unlike a real page.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * An address that does not exist, in the SAME FOLDER as the URL on the same
 * origin (a host can 404 at its root and answer everything under /news/). Stable
 * for a folder, so a re-run asks the same question.
 */
export function controlUrl(url: string): string {
  const u = new URL(url);
  // The folder the page is IN: a trailing slash is part of the page ("/press/story/" is a page in /press/, not a folder of its own), so a host that sends an unknown sub-path back up to its parent doesn't send the invented page to the article.
  const path = u.pathname.replace(/\/+$/, "");
  const folder = path.slice(0, path.lastIndexOf("/") + 1) || "/";
  return `${u.protocol}//${u.host}${folder}ranklens-control-${shortHash(`${u.host.toLowerCase()}${folder}`)}-not-a-page`;
}

const strip = (u: string) => u.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/i, "").toLowerCase();
/** The same page, ignoring scheme, www, a trailing slash, query and fragment. */
export const sameUrl = (a: string, b: string): boolean => strip(a) === strip(b);

const BLOCKED_STATUS = new Set([401, 402, 403, 407, 429, 503, 999]);

/** What the made-up page's answer says about the host. `hops` is how many redirects were followed to get there. */
export function classifyControl(input: { host: string; controlUrl: string; statusCode: number | null; finalUrl?: string | null; hops?: number; checkedAt?: number }): ControlResult {
  const { host, statusCode } = input;
  const checkedAt = input.checkedAt ?? Date.now();
  const finalUrl = input.finalUrl && input.finalUrl !== input.controlUrl ? input.finalUrl : undefined;
  const base = { host, controlUrl: input.controlUrl, statusCode, checkedAt, ...(finalUrl ? { finalUrl } : {}) };
  if (statusCode == null) return { ...base, verdict: "unreachable", note: "The host could not be reached." };
  if (statusCode === 404 || statusCode === 410) return { ...base, verdict: "honest-404", note: "A page that does not exist returns 404: status codes here can be trusted." };
  if (BLOCKED_STATUS.has(statusCode)) return { ...base, verdict: "blocked", note: `The host answered ${statusCode} to the check: it may refuse robots, so status codes tell us nothing.` };
  if (statusCode >= 200 && statusCode < 300) {
    // A redirect that only adds a trailing slash is still the same address.
    const moved = (input.hops ?? 0) > 0 && finalUrl && !sameUrl(finalUrl, input.controlUrl);
    return moved
      ? { ...base, verdict: "soft-redirect", note: `A page that does not exist was redirected to ${finalUrl}: a 200 here proves nothing.` }
      : { ...base, verdict: "soft-200", note: "A page that does not exist returned 200: a 200 here proves nothing." };
  }
  return { ...base, verdict: "error", note: `The host answered ${statusCode} to the check: nothing concluded about its status codes.` };
}

// --- the verdict ---------------------------------------------------------------

/**
 * What can be said about one syndicated URL, given how its page answered and
 * whether its host's status codes mean anything. A link found in the page is
 * evidence on its own (the page exists to carry it); the control test matters
 * when there is NO link: a 200 without one may be a soft 404 on a host that
 * says 200 to everything.
 */
export function judgeSyndication(input: { statusCode: number | null; linkPresent: boolean; control?: ControlResult | null; finalUrl?: string | null; url?: string | null }): SyndicationJudgement {
  const { statusCode, linkPresent, control, finalUrl, url } = input;
  const statusTrusted = control?.verdict === "honest-404";
  const soft = control?.verdict === "soft-200" || control?.verdict === "soft-redirect";
  // The control test said nothing (refused, errored, unreachable): the host is not shown to be honest either.
  const untrusted = soft || !!control?.clientLinkOnControl || (control?.verdict === "blocked" && control.statusCode !== 429) || control?.verdict === "error" || control?.verdict === "unreachable";
  if (statusCode == null) return { state: "unreachable", statusTrusted, reason: "The page could not be fetched; nothing concluded." };
  if (statusCode === 404 || statusCode === 410) return { state: "gone", statusTrusted, reason: `The page answered ${statusCode}.` };
  if (BLOCKED_STATUS.has(statusCode)) return { state: "blocked", statusTrusted, reason: `The page answered ${statusCode} to the check; nothing concluded.` };
  if (statusCode >= 200 && statusCode < 300) {
    // The page ITSELF was redirected, and to the same place as a page that does not exist (the home page, say): it is gone.
    // (Not when the invented page was sent to the syndicated URL: that is a host that sends unknown paths to their parent.)
    if (
      control?.verdict === "soft-redirect" &&
      control.finalUrl &&
      finalUrl &&
      url &&
      !sameUrl(finalUrl, url) &&
      sameUrl(finalUrl, control.finalUrl) &&
      !sameUrl(control.finalUrl, url)
    ) {
      return { state: "gone", statusTrusted, reason: "The page redirects to the same place as a page that does not exist." };
    }
    if (linkPresent && untrusted) {
      return {
        state: "live-unverified",
        statusTrusted,
        reason: control?.clientLinkOnControl
          ? "The link is on every page of this host (a page that does not exist carries it too), so it proves nothing."
          : soft
            ? "This host answers 200 to pages that do not exist, so the page can't be shown to exist; the link is in it."
            : `The host's status codes could not be tested (${control?.verdict}), so the page can't be shown to exist; the link is in it.`,
      };
    }
    if (linkPresent) return { state: "live", statusTrusted, reason: control ? "The page is up and carries the link." : "The page carries the link (this host's status codes were not tested)." };
    if (control?.verdict === "blocked" && control.statusCode === 429) return { state: "control-inconclusive", statusTrusted, reason: "The control check was rate limited; retry it before concluding whether the page exists." };
    if (statusTrusted) return { state: "link-missing", statusTrusted, reason: "The page is up (this host returns 404 for missing pages) and does not link to the client." };
    return { state: "suspect-soft-404", statusTrusted, reason: control ? `No link, and this host answers 200 for pages that do not exist (${control.verdict}): the page may be gone.` : "No link, and the host's status codes were not tested: the page may be gone." };
  }
  return { state: "unreachable", statusTrusted, reason: `The page answered ${statusCode}; nothing concluded.` };
}
