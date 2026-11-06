// Google Search Console — Authorization Code flow with offline access, so the
// companion holds a persistent refresh token instead of the browser holding a
// short-lived (~1hr) access token in a plain JS variable that vanished on every
// reload. That in-memory-only implicit flow is what forced "reconnect every
// time" — a refresh token is the one piece of state that actually fixes it,
// and Google only issues one via this flow (never via the browser-only
// Identity Services token client this used before).
//
// One-time setup: create an OAuth client at
// console.cloud.google.com/apis/credentials.
//   • Local (companion on 127.0.0.1): Application type "Desktop app" — Google's
//     documented pattern for exactly this loopback-redirect case, with no
//     exact-port pre-registration beyond the redirect URI itself.
//   • Hosted: Application type "Web application", with the authorized redirect
//     URI set to exactly `${PUBLIC_BASE_URL}/api/companion/v1/gsc/callback`.
//     A Desktop-app client refuses that redirect (redirect_uri_mismatch), since
//     it only accepts loopback addresses.
// Paste the Client ID + Secret into RankLens (or set GOOGLE_OAUTH_CLIENT_ID /
// GOOGLE_OAUTH_CLIENT_SECRET on the host) once; from then on it's a normal
// "Connect" button. An app left in Google's "Testing" publishing status issues
// refresh tokens that expire after 7 days — publish it to stop the weekly
// reconnect.
//
// Storage: companion/data/gsc-config.json {clientId, clientSecret}
//          companion/data/gsc-token.json  {refreshToken, obtainedAt}
// Both local-only, gitignored — same trust boundary as every other provider
// credential in this project (DataForSEO, Ahrefs), just persisted here instead
// of the browser because a refresh token is server-side-only by design: the
// whole point is that it survives page reloads and works even when no browser
// tab is open (e.g. queried directly via the companion's HTTP API).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";

// RANKLENS_DATA_DIR because the default lives INSIDE the checkout, and a host
// that replaces the app directory on every deploy would destroy the Google
// refresh token and every cache with it. Local dev keeps the old path.
const DATA_DIR = process.env.RANKLENS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const CONFIG_PATH = path.join(DATA_DIR, "gsc-config.json");
const TOKEN_PATH = path.join(DATA_DIR, "gsc-token.json");

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
// Google Analytics (GA4), read only: added to the one Google connection so the owner logs in once. Google's granular consent lets the
// owner untick it; the scopes the token really holds are read from the token response and stored beside the refresh token (hasScope()).
export const SCOPE_ANALYTICS = "https://www.googleapis.com/auth/analytics.readonly";
export const SCOPE_SEARCH_CONSOLE = SCOPE;
// Requested only by the owner's explicit Business Profile connect action. Never added to ordinary Google consent.
export const SCOPE_BUSINESS_PROFILE = "https://www.googleapis.com/auth/business.manage";
const GSC_BASE = "https://www.googleapis.com/webmasters/v3";

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

// Owner-only. These files hold the OAuth client secret and a Google refresh
// token — standing read access to every Search Console property the account
// can see — and the default umask made them readable by every other user on
// a shared host.
function writeJsonAtomic(p, obj) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${p}.tmp${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

export function getConfig() {
  // Env WINS over the stored file, for the same reason every other provider
  // credential does: a stale clientId left in gsc-config.json on the box must
  // not shadow the one the operator set in hPanel — that failure surfaces only
  // as Google's redirect_uri_mismatch, with nothing local to explain it.
  const envId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const envSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId.trim(), clientSecret: envSecret.trim() };
  return readJson(CONFIG_PATH); // {clientId, clientSecret} | null
}

export function saveConfig({ clientId, clientSecret }) {
  if (!clientId?.trim() || !clientSecret?.trim()) throw new Error("clientId and clientSecret are required");
  writeJsonAtomic(CONFIG_PATH, { clientId: clientId.trim(), clientSecret: clientSecret.trim() });
}

function getStoredToken() {
  return readJson(TOKEN_PATH); // {refreshToken, obtainedAt} | null
}

/** "a b c" (Google's token-response scope string) → ["a","b","c"]; null when Google sent none. */
function parseScopes(scope) {
  if (typeof scope !== "string" || !scope.trim()) return null;
  return [...new Set(scope.trim().split(/\s+/))];
}

function saveRefreshToken(refreshToken, scopes) {
  writeJsonAtomic(TOKEN_PATH, { refreshToken, obtainedAt: Date.now(), ...(scopes ? { scopes } : {}) });
  // A new consent may be a different Google account: the access token minted
  // from the old refresh token must not go on answering for up to an hour.
  cached = null;
}

export function disconnect() {
  try {
    fs.unlinkSync(TOKEN_PATH);
  } catch {
    /* already disconnected */
  }
  cached = null;
}

/**
 * `connected` means a refresh token Google still accepts — not merely one on
 * disk. After Google rejected it (invalid_grant: revoked, unused for six
 * months, or — for an OAuth app still in "Testing" — simply seven days old),
 * this used to keep answering connected:true, so the app went on saying
 * "Connected — refreshes automatically" while every sync failed in the
 * console. The rejection is now recorded beside the token and reported as
 * needsReconnect until a fresh consent replaces it.
 */
export function status() {
  const cfg = getConfig();
  const tok = getStoredToken();
  const configured = !!(cfg?.clientId && cfg?.clientSecret);
  const needsReconnect = !!(tok?.refreshToken && tok.invalidAt);
  const out = { configured, connected: !!tok?.refreshToken && !needsReconnect };
  // What this login may read, so the app can say "Analytics permission not granted: Reconnect Google" without guessing.
  if (tok?.refreshToken) out.scopes = scopesOf(tok);
  // When the current token was issued — what lets "Switch account" wait for a
  // NEW consent without disconnecting the old one first.
  if (tok?.refreshToken && typeof tok.obtainedAt === "number") out.obtainedAt = tok.obtainedAt;
  if (needsReconnect) {
    out.needsReconnect = true;
    if (tok.invalidReason) out.lastError = String(tok.invalidReason);
  }
  return out;
}

/**
 * The scopes a stored token holds. A token from before Analytics was added has none recorded and is a Search Console-only token, which
 * is exactly what it is: it keeps working for Search Console and simply does not have Analytics.
 */
function scopesOf(tok) {
  return Array.isArray(tok?.scopes) && tok.scopes.length ? tok.scopes : [SCOPE];
}

/** True when the connected login granted `scope` (a full scope URL, e.g. SCOPE_ANALYTICS). False when not connected. */
export function hasScope(scope) {
  const tok = getStoredToken();
  if (!tok?.refreshToken || tok.invalidAt) return false;
  return scopesOf(tok).includes(scope);
}

function markTokenRejected(reason) {
  const tok = getStoredToken();
  if (!tok?.refreshToken || tok.invalidAt) return;
  try {
    writeJsonAtomic(TOKEN_PATH, { ...tok, invalidAt: Date.now(), invalidReason: reason });
  } catch {
    /* status() will just keep saying connected; the sync error still surfaces */
  }
}

// --- connect flow (state guards against a stale/forged callback) -----------

// On disk, not in memory: Hostinger restarts this process on its own schedule,
// and a restart between issuing the connect URL and Google's redirect would
// otherwise lose the state and report "that connect link expired" for reasons
// no amount of retrying explains. Single-use, 10-minute TTL.
const STATE_FILE = path.join(DATA_DIR, "gsc-oauth-state.json");
const STATE_TTL_MS = 10 * 60 * 1000;

function writePendingState(state) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ state, at: Date.now() }), { mode: 0o600 });
  } catch {
    /* falls back to in-memory below */
  }
}
function readPendingStateFile() {
  try {
    const { state, at } = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return typeof state === "string" && typeof at === "number" ? { state, at } : null;
  } catch {
    return null;
  }
}
/**
 * True, and the state consumed, only when `presented` is the live pending one.
 *
 * Single use, for real: the file AND the in-memory copy are consumed together,
 * and both carry the TTL. The in-memory path used to win without ever deleting
 * the file, so a state that had "been used" still verified a second time from
 * disk — and the in-memory copy had no expiry at all.
 *
 * A WRONG state consumes nothing. The callback is reachable without signing
 * in, so consuming on mismatch would let anyone who fires one bogus callback
 * break the operator's real connect in the middle of it.
 */
function takePendingState(presented) {
  const rec = pendingState ?? readPendingStateFile();
  if (!rec || Date.now() - rec.at > STATE_TTL_MS) return false;
  const a = Buffer.from(String(presented ?? ""));
  const b = Buffer.from(rec.state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  pendingState = null;
  try {
    fs.unlinkSync(STATE_FILE);
  } catch {
    /* already gone */
  }
  return true;
}

let pendingState = null; // {state, at} | null

/** @param {string} redirectUri computed by the caller from its own runtime port */
export function buildAuthUrl(redirectUri, { businessProfile = false } = {}) {
  const cfg = getConfig();
  if (!cfg) throw new Error("Google OAuth client not configured yet — paste your Client ID + Secret first.");
  const state = randomBytes(16).toString("hex");
  pendingState = { state, at: Date.now() };
  writePendingState(state);
  const qs = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    // Both permissions in one consent. include_granted_scopes keeps whatever this account already granted RankLens, so asking again
    // never narrows it; the owner may still untick one (granular consent) and Search Console keeps working without Analytics.
    scope: `${SCOPE} ${SCOPE_ANALYTICS}${businessProfile === true ? ` ${SCOPE_BUSINESS_PROFILE}` : ""}`,
    include_granted_scopes: "true",
    access_type: "offline",
    // Forces Google to reissue a refresh_token even if this Google account
    // already granted RankLens access before (otherwise a repeat consent can
    // silently omit refresh_token, which would leave "connected" but broken).
    prompt: "consent",
    state,
  });
  return `${AUTH_ENDPOINT}?${qs}`;
}

/** @param {string} redirectUri MUST match the one used in buildAuthUrl exactly (Google checks it). */
export async function handleCallback(code, state, redirectUri) {
  if (typeof state !== "string" || !takePendingState(state)) {
    throw new Error("That connect link expired or was already used — start again from RankLens.");
  }
  if (typeof code !== "string" || !code) throw new Error("Google did not send an authorization code.");
  const cfg = getConfig();
  if (!cfg) throw new Error("Google OAuth client not configured.");
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`Google token exchange failed: ${json?.error_description || json?.error || res.status}`);
  }
  if (!json.refresh_token) {
    throw new Error(
      "Google didn't return a refresh token. Remove RankLens's access at " +
        "https://myaccount.google.com/permissions and connect again.",
    );
  }
  saveRefreshToken(json.refresh_token, parseScopes(json.scope));
}

// --- access token cache (in-memory; minted on demand from the stored refresh_token) ---

let cached = null; // {accessToken, expiresAt}

export async function getAccessToken() {
  if (cached && cached.expiresAt > Date.now() + 10_000) return cached.accessToken;
  const cfg = getConfig();
  const tok = getStoredToken();
  if (!cfg || !tok?.refreshToken) throw new Error("Google Search Console is not connected yet.");
  const body = new URLSearchParams({
    refresh_token: tok.refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: "refresh_token",
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // Most often means the refresh token was revoked (account permissions page,
    // or 6 months unused) — surface a message that points at reconnecting,
    // not a generic error. Only invalid_grant is a verdict on the token itself;
    // a 5xx or a network failure says nothing about it and is not recorded.
    if (json?.error === "invalid_grant") markTokenRejected(json?.error_description || "invalid_grant");
    throw new Error(
      `Google token refresh failed (${json?.error || res.status}) — reconnect Google Search Console in RankLens.`,
    );
  }
  cached = { accessToken: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
  // A refresh answers with the scopes the token holds today: keep the stored list true (an older token had none recorded).
  const granted = parseScopes(json.scope);
  if (granted && granted.slice().sort().join(" ") !== (Array.isArray(tok.scopes) ? tok.scopes.slice().sort().join(" ") : "")) {
    try {
      writeJsonAtomic(TOKEN_PATH, { ...tok, scopes: granted });
    } catch {
      /* the next refresh records it */
    }
  }
  return cached.accessToken;
}

// --- GSC REST calls (mirror src/lib/gsc/api.ts's shape) ---------------------

async function gscRequest(path, init) {
  const token = await getAccessToken();
  const res = await fetch(`${GSC_BASE}${path}`, {
    ...init,
    headers: { ...init?.headers, authorization: `Bearer ${token}`, "content-type": "application/json" },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // The status rides along so a caller can tell "slow down" (429, 5xx:
    // worth waiting for) from "not allowed" (403: waiting will not help).
    const err = new Error(json?.error?.message || `GSC API ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

/**
 * Google's URL Inspection for one page of a property (docs/LINKMAP-API-CONTRACT.md §13.7): read-only and free, but Google allows 2,000 a
 * day and 600 a minute per property, so the caller (server/urlInspection.mjs) paces it. Works with the read-only scope RankLens already
 * holds. Returns Google's indexStatusResult (verdict, coverageState, lastCrawlTime, googleCanonical …), or {} when it has none.
 */
export async function inspectUrl(siteUrl, inspectionUrl) {
  const token = await getAccessToken();
  const res = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ inspectionUrl, siteUrl, languageCode: "en-US" }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(json?.error?.message || `URL Inspection API ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json?.inspectionResult?.indexStatusResult ?? {};
}

export async function listSites() {
  const data = await gscRequest("/sites", { method: "GET" });
  return (data?.siteEntry ?? []).slice().sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

export async function searchAnalyticsQuery(siteUrl, body) {
  const data = await gscRequest(`/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: "POST",
    body: JSON.stringify({ type: "web", dataState: "all", ...body }),
  });
  return data?.rows ?? [];
}

/**
 * GSC's searchAnalytics.query returns each row's dimension values as a
 * positional `keys[]` array matching the request's `dimensions[]` order, not
 * named fields. This maps them back to names (date/query/page/device/country/
 * searchAppearance) so a consumer never has to know GSC's row shape at all.
 * @param {string[]} dimensions
 * @param {object[]} rows raw SaRow[] from searchAnalyticsQuery
 */
export function namedRows(dimensions, rows) {
  return rows.map((r) => {
    const out = { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position };
    dimensions.forEach((d, i) => {
      out[d] = r.keys?.[i];
    });
    return out;
  });
}
