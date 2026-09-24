// URL / domain canonicalization for the Backlinks module.
//
// Produces the deterministic keys the reconciler matches on. Two SEO invariants
// hold here: the scheme is dropped (http and https are the same link) and the
// classification/matching never looks at rel. This module is pure + offline
// (tldts ships the PSL); it never throws.

import { getDomain } from "tldts";
import { CANONICAL_VERSION as CANONICAL_VERSION_CONST } from "@/lib/backlinks/types";

/** Re-export so callers can read the version without importing types.ts directly. */
export const CANONICAL_VERSION = CANONICAL_VERSION_CONST;

/**
 * Multi-tenant hosts that are NOT in the PSL private section but where each
 * sub-host is a distinct referring domain. tldts collapses `user.ameblo.jp`
 * down to `ameblo.jp`, which is wrong for backlink attribution, so we split on
 * the label immediately left of these suffixes instead.
 */
export const EXTRA_PRIVATE_SUFFIXES: string[] = [
  "ameblo.jp",
  "note.com",
  "hatenablog.com",
  "hatenablog.jp",
  "hateblo.jp",
  "fc2.com",
  "livedoor.jp",
  "exblog.jp",
  "cocolog-nifty.com",
  "blog.jp",
  "hp.peraichi.com",
];

// --- Tracking-param filter --------------------------------------------------

/** Prefix-matched tracking params (case-insensitive on the lowercased key). */
const TRACKING_PREFIXES = ["utm_", "_hs", "mc_", "pk_", "mtm_"];
/** Exact-match tracking params. */
const TRACKING_EXACT = new Set([
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "twclid",
  "igshid",
  "yclid",
  "ref",
  "ref_src",
  "spm",
  "srsltid",
]);

function isTrackingParam(lowerKey: string): boolean {
  if (TRACKING_EXACT.has(lowerKey)) return true;
  return TRACKING_PREFIXES.some((p) => lowerKey.startsWith(p));
}

// --- Hashing ----------------------------------------------------------------

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const U64_MASK = (1n << 64n) - 1n;

/** Deterministic 64-bit FNV-1a over the UTF-8 bytes, as 16-char lowercase hex. */
export function fnv1a64hex(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let h = FNV_OFFSET;
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i]);
    h = (h * FNV_PRIME) & U64_MASK;
  }
  return h.toString(16).padStart(16, "0");
}

// --- Helpers ----------------------------------------------------------------

/** Strip surrounding quotes and angle brackets, then trim. */
function unwrap(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/^[<"']+/, "")
    .replace(/[>"']+$/, "")
    .trim();
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** A leading "scheme:" — but not "host:8080", where the colon starts a port. */
const ANY_SCHEME_RE = /^([a-z][a-z0-9+.-]*):(?!\d)/i;

/** Parse a raw string into a URL, prepending https:// when scheme-less. Null on failure or non-http(s). */
function parseUrl(raw: string): URL | null {
  // Tabs and newlines first: the URL parser ignores them, so "java\tscript:"
  // is javascript: to it and to a browser alike.
  let s = unwrap(raw).replace(/[\t\n\r]/g, "");
  if (!s) return null;
  // A scheme written WITHOUT "//" used to be taken for a bare host: https:// went
  // in front, "javascript:/**/alert(1)" parsed as host "javascript" plus an empty
  // port, the row was kept, and its raw value became a link someone could click.
  // "mailto:a@b.com" came out as "b.com/" the same way. Anything with a scheme
  // other than http(s) is refused; "https:/x.com" still parses, as it always did.
  const scheme = ANY_SCHEME_RE.exec(s);
  if (scheme && !/^https?$/i.test(scheme[1])) return null;
  if (!scheme && !SCHEME_RE.test(s)) s = "https://" + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u;
}

/** Host, lowercased ASCII, one leading "www." stripped, trailing dot stripped. */
function hostForKey(u: URL): string {
  return u.hostname.replace(/\.$/, "").replace(/^www\./, "");
}

/** Canonicalize the path: uppercase %-triplets, collapse slashes, strip trailing slash (case preserved). */
function pathForKey(u: URL): string {
  let path = u.pathname.replace(/%[0-9a-fA-F]{2}/g, (m) => m.toUpperCase());
  path = path.replace(/\/{2,}/g, "/");
  if (path !== "/") path = path.replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/** Rebuild the query: drop tracking + empty-valued params, sort the rest by "key=value". */
function queryForKey(u: URL): string {
  if (!u.search) return "";
  const params: string[] = [];
  for (const part of u.search.slice(1).split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = eq === -1 ? part : part.slice(0, eq);
    const val = eq === -1 ? "" : part.slice(eq + 1);
    if (val === "") continue; // drop empty-valued
    if (isTrackingParam(key.toLowerCase())) continue;
    params.push(key + "=" + val);
  }
  if (params.length === 0) return "";
  params.sort();
  return "?" + params.join("&");
}

// --- Public: URL keys -------------------------------------------------------

/**
 * Strict canonical key: `host[:port]/path[?query]` (scheme dropped, fragment
 * dropped). Null when the input isn't a parseable http(s) URL.
 */
export function canonicalUrlKey(raw: string): string | null {
  const u = parseUrl(raw);
  if (!u) return null;
  const host = hostForKey(u);
  const port = u.port ? ":" + u.port : "";
  return host + port + pathForKey(u) + queryForKey(u);
}

/**
 * Lenient key (match tier 3): strict key with the query dropped, path
 * lowercased, and a trailing /index.(htm|html|php) removed.
 */
export function lenientUrlKey(raw: string): string | null {
  const strict = canonicalUrlKey(raw);
  if (strict === null) return null;
  const q = strict.indexOf("?");
  let key = (q === -1 ? strict : strict.slice(0, q)).toLowerCase();
  key = key.replace(/\/index\.(html?|php)$/i, "");
  return key;
}

// --- Public: domain keys ----------------------------------------------------

/** Pull a bare host out of a URL or a bare host/domain string. */
function extractHost(input: string): string {
  const s = unwrap(input);
  if (!s) return "";
  if (SCHEME_RE.test(s)) {
    try {
      return hostForKey(new URL(s));
    } catch {
      return "";
    }
  }
  // Bare host (maybe with path / port): keep the authority, drop path + port.
  // Leading slashes too, or a protocol-relative "//site.com/x" had no host at all.
  let host = s.replace(/^\/+/, "").split("/")[0].split("?")[0].split("#")[0];
  host = host.replace(/:\d+$/, "");
  return host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

/**
 * The host in the ASCII form the URL parser gives it, for KEYS only.
 *
 * A full URL of münchen.de keys as "xn--mnchen-3ya.de", so the bare "münchen.de"
 * that GSC's Top linking sites (or a refdomains export) writes must key that way
 * too — otherwise one referring domain splits in two and its links never match
 * GSC. displayHost keeps the text as given: metricsCache's key is defined as
 * equal to it, and Marketplace vendor domains are stored in Unicode. Text the
 * parser rejects is returned unchanged.
 */
function asciiHost(host: string): string {
  try {
    return new URL("https://" + host).hostname.replace(/\.$/, "").replace(/^www\./, "");
  } catch {
    return host;
  }
}

/** Longest EXTRA_PRIVATE_SUFFIXES entry that the host sits under, or null. */
function matchExtraSuffix(host: string): string | null {
  let best: string | null = null;
  for (const suffix of EXTRA_PRIVATE_SUFFIXES) {
    if (host === suffix || host.endsWith("." + suffix)) {
      if (best === null || suffix.length > best.length) best = suffix;
    }
  }
  return best;
}

/**
 * Registrable-domain keys for a URL or bare host. `domainKey` is the matching
 * identity (PSL private-aware + EXTRA suffixes); `regDomain` is ICANN-only for
 * UI grouping; `displayHost` is the host for display. Never throws.
 */
export function domainKeys(input: string): { domainKey: string; regDomain: string; displayHost: string } {
  const displayHost = extractHost(input);
  if (!displayHost) return { domainKey: "", regDomain: "", displayHost: "" };
  const host = asciiHost(displayHost);

  let domainKey: string;
  const extra = matchExtraSuffix(host);
  if (extra) {
    if (host === extra) {
      domainKey = extra;
    } else {
      const rest = host.slice(0, host.length - extra.length - 1); // strip ".suffix"
      const label = rest.split(".").pop() ?? "";
      domainKey = label ? label + "." + extra : extra;
    }
  } else {
    domainKey = getDomain(host, { allowPrivateDomains: true }) ?? host;
  }

  const regDomain = getDomain(host, { allowPrivateDomains: false }) ?? host;
  return { domainKey, regDomain, displayHost };
}

/** Compose every key for a source/target URL. Null when the URL is unparseable. */
export function keysForUrl(
  raw: string,
): { urlKey: string; lenient: string; domainKey: string; regDomain: string; displayHost: string } | null {
  const urlKey = canonicalUrlKey(raw);
  if (urlKey === null) return null;
  const lenient = lenientUrlKey(raw)!;
  // The domain comes from the SAME parse as urlKey. Re-reading the raw text took
  // a different road for scheme-less or odd input ("https:/x.com", "münchen.de/x")
  // and produced a domainKey that disagreed with the row's own URL key.
  const { domainKey, regDomain, displayHost } = domainKeys(hostForKey(parseUrl(raw)!));
  return { urlKey, lenient, domainKey, regDomain, displayHost };
}

/** Domain keys for a bare GSC "Site" value (or any host/domain string). */
export function keysForDomain(raw: string): { domainKey: string; regDomain: string; displayHost: string } {
  return domainKeys(raw);
}
