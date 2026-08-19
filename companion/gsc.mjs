// Google Search Console — Authorization Code flow with offline access, so the
// companion holds a persistent refresh token instead of the browser holding a
// short-lived (~1hr) access token in a plain JS variable that vanished on every
// reload. That in-memory-only implicit flow is what forced "reconnect every
// time" — a refresh token is the one piece of state that actually fixes it,
// and Google only issues one via this flow (never via the browser-only
// Identity Services token client this used before).
//
// One-time setup: create an OAuth client at
// console.cloud.google.com/apis/credentials — Application type "Desktop app"
// (NOT "Web application"; Desktop app is Google's documented pattern for
// exactly this loopback-redirect case and needs no exact-port pre-registration
// beyond the redirect URI itself). Paste the Client ID + Secret into RankLens
// once; from then on it's a normal "Connect" button, no reconnecting.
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
import { randomBytes } from "node:crypto";

// RANKLENS_DATA_DIR because the default lives INSIDE the checkout, and a host
// that replaces the app directory on every deploy would destroy the Google
// refresh token and every cache with it. Local dev keeps the old path.
const DATA_DIR = process.env.RANKLENS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const CONFIG_PATH = path.join(DATA_DIR, "gsc-config.json");
const TOKEN_PATH = path.join(DATA_DIR, "gsc-token.json");

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const GSC_BASE = "https://www.googleapis.com/webmasters/v3";

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(p, obj) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${p}.tmp${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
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

function saveRefreshToken(refreshToken) {
  writeJsonAtomic(TOKEN_PATH, { refreshToken, obtainedAt: Date.now() });
}

export function disconnect() {
  try {
    fs.unlinkSync(TOKEN_PATH);
  } catch {
    /* already disconnected */
  }
  cached = null;
}

export function status() {
  const cfg = getConfig();
  const tok = getStoredToken();
  return { configured: !!(cfg?.clientId && cfg?.clientSecret), connected: !!tok?.refreshToken };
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
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ state, at: Date.now() }));
  } catch {
    /* falls back to in-memory below */
  }
}
function takePendingState() {
  try {
    const { state, at } = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    fs.unlinkSync(STATE_FILE); // single use
    if (Date.now() - at > STATE_TTL_MS) return null;
    return state;
  } catch {
    return null;
  }
}

let pendingState = null;

/** @param {string} redirectUri computed by the caller from its own runtime port */
export function buildAuthUrl(redirectUri) {
  const cfg = getConfig();
  if (!cfg) throw new Error("Google OAuth client not configured yet — paste your Client ID + Secret first.");
  const state = randomBytes(16).toString("hex");
  pendingState = state;
  writePendingState(state);
  const qs = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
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
  const stored = pendingState ?? takePendingState();
  if (!stored || state !== stored) {
    throw new Error("That connect link expired or was already used — start again from RankLens.");
  }
  pendingState = null;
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
  saveRefreshToken(json.refresh_token);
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
    // not a generic error.
    throw new Error(
      `Google token refresh failed (${json?.error || res.status}) — reconnect Google Search Console in RankLens.`,
    );
  }
  cached = { accessToken: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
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
  if (!res.ok) throw new Error(json?.error?.message || `GSC API ${res.status}`);
  return json;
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
