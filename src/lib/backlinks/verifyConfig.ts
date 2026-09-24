// ---------------------------------------------------------------------------
// Verification config — LOCAL-ONLY credential + companion settings.
//
// This is the browser-side store for the (optional) verification layer: which
// SERP provider to use for index checks, its credentials, and where the local
// companion process lives. Everything here is machine-local:
//   • provider config          → localStorage["ranklens:verify"]  (persists)
//   • companion bearer token    → sessionStorage["ranklens:companion-token"]
//                                  (cleared when the tab closes; never persisted)
//
// PRIVACY: exportProjectData() MUST NOT include any of this. Provider
// credentials and the companion token are secrets tied to this machine, not to
// a project's data, so they are deliberately excluded from every export/backup.
// ---------------------------------------------------------------------------

export interface VerifyConfig {
  provider: "dataforseo" | "serper" | "none";
  dataforseoLogin?: string;
  dataforseoPassword?: string;
  dataforseoMode?: "standard" | "live";
  serperApiKey?: string;
  companionUrl: string;
  /** Ahrefs API v3 key — powers the domain-rating-free + domain-traffic checks. */
  ahrefsApiKey?: string;
  /** LinkDetective Bearer token (from the user's LinkDetective Profile page) — powers Link Marketplace lookups/refresh. */
  linkDetectiveApiKey?: string;
}

const CONFIG_KEY = "ranklens:verify";
const TOKEN_KEY = "ranklens:companion-token";

/**
 * Where the companion lives.
 *
 * Dev: the loopback process you start with `node companion/server.mjs`.
 * Hosted: same-origin, behind the session cookie. That is not a preference —
 * an HTTPS page cannot call http://127.0.0.1, and even if the browser allowed
 * it, 127.0.0.1 means "the machine running the BROWSER", so a hosted app could
 * only ever reach a companion on the viewer's own laptop.
 */
/**
 * True under `vite dev`, false in a bundle — and false, not a crash, outside
 * Vite altogether.
 *
 * `import.meta.env` is injected by Vite and simply does not exist under a
 * plain Node runner, so the bare `import.meta.env.DEV` this used to be threw
 * a TypeError at module load. Nothing in the app noticed, because the app
 * always runs under Vite; what it blocked was the test suite. Any standalone
 * check whose import graph reached this file — which is most of them, since
 * the companion client is two hops from the schema module — died before its
 * first assertion. Read defensively, the production behaviour is unchanged
 * and the modules become testable.
 */
const IS_DEV = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV;

export const DEFAULT_COMPANION_URL = IS_DEV ? "http://127.0.0.1:7878" : "/api/companion";

const LOOPBACK_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

/**
 * Is the companion reached through the app server's own proxy rather than
 * directly over loopback?
 *
 * This decides whether a BROWSER-HELD token is required at all. Talking to
 * 127.0.0.1 the browser must present the bearer itself. Through /api/companion
 * it must not: companionMount.mjs checks the session cookie and then overwrites
 * the Authorization header with the server's own token, so whatever the browser
 * sent is discarded.
 *
 * Without this distinction the hosted app demanded a token it never uses, and
 * because the token lives in sessionStorage — wiped when the tab closes — the
 * demand reappeared on every new tab and blocked Search Console outright.
 */
export function isProxiedCompanion(url?: string): boolean {
  const u = (url ?? getVerifyConfig().companionUrl).replace(/\/+$/, "");
  return !LOOPBACK_RE.test(u);
}

/**
 * Credentials the SERVER holds. The UI shows "configured on the server" rather
 * than an input, and nothing is ever sent from the browser.
 */
export const SERVER_MANAGED = "__server__";

let providerCaps: Record<string, boolean> = {};

/** Called once at boot from main.tsx with GET /api/providers. */
export function setProviderCaps(caps: Record<string, boolean>): void {
  providerCaps = caps || {};
}
export function isServerManaged(provider: string): boolean {
  return !!providerCaps[provider];
}

function pickCompanionUrl(stored: string | undefined): string {
  const url = stored?.trim();
  if (!url) return DEFAULT_COMPANION_URL;
  if (!IS_DEV && LOOPBACK_RE.test(url)) return DEFAULT_COMPANION_URL;
  return url;
}

/** The credential fields a server can hold instead of this browser. */
const CREDENTIAL_FIELDS = ["dataforseoLogin", "dataforseoPassword", "serperApiKey", "ahrefsApiKey", "linkDetectiveApiKey"] as const;

/**
 * A stored credential — unless it is the placeholder itself, which earlier
 * builds saved over real keys (see setVerifyConfig) and must never be sent to
 * a provider as if it were one.
 */
function stored(v: string | undefined): string | undefined {
  return v === SERVER_MANAGED ? undefined : v;
}

/** What to put on the wire for a credential: nothing when the server holds it and fills it in. */
export function credential(v: string | undefined): string {
  return v === SERVER_MANAGED ? "" : v ?? "";
}

/** The raw saved object, or {} when nothing (readable) was ever saved. */
function readStored(): Partial<VerifyConfig> {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as Partial<VerifyConfig>) : {};
  } catch {
    return {};
  }
}

/**
 * Read the verify config from localStorage, falling back to safe defaults.
 *
 * Every path — including "nothing saved yet" and "storage unreadable" — goes
 * through the server-held substitution. Those two used to return bare defaults
 * BEFORE it ran, so a hosted browser that had never saved a setting reported
 * "No key configured — paste one" for keys the server was holding all along,
 * until the user happened to save something.
 */
export function getVerifyConfig(): VerifyConfig {
  const parsed = readStored();
  const dfsOnServer = isServerManaged("dataforseo");
  const serperOnServer = isServerManaged("serper");
  return {
    // Unset follows what the server can run, so a hosted browser is not stuck
    // on "none" while the server holds a DataForSEO login. An explicit choice,
    // "none" included, is kept.
    provider: parsed.provider ?? (dfsOnServer ? "dataforseo" : serperOnServer ? "serper" : "none"),
    dataforseoLogin: dfsOnServer ? SERVER_MANAGED : stored(parsed.dataforseoLogin),
    dataforseoPassword: dfsOnServer ? SERVER_MANAGED : stored(parsed.dataforseoPassword),
    dataforseoMode: parsed.dataforseoMode,
    serperApiKey: serperOnServer ? SERVER_MANAGED : stored(parsed.serperApiKey),
    // A persisted loopback URL is IGNORED off localhost. Every browser that
    // ever ran the local build has http://127.0.0.1:7878 stored, and carrying
    // that onto the hosted origin produces requests the browser blocks and a
    // UI that says "Companion unreachable — is it running?" while the
    // companion is running perfectly well, one path away.
    companionUrl: pickCompanionUrl(typeof parsed.companionUrl === "string" ? parsed.companionUrl : undefined),
    // Server-held credentials are never read from storage: a stale key left
    // in localStorage must not shadow the one the operator set in hPanel.
    ahrefsApiKey: isServerManaged("ahrefs") ? SERVER_MANAGED : stored(parsed.ahrefsApiKey),
    linkDetectiveApiKey: isServerManaged("linkdetective") ? SERVER_MANAGED : stored(parsed.linkDetectiveApiKey),
  };
}

/**
 * Persist the verify config to localStorage. Never included in exports.
 *
 * The server-held placeholder is what the settings dialog SHOWS, never a
 * value to keep. Saving the whole config on any edit used to write
 * "__server__" over the key this browser really had — and once the server
 * stopped holding one, that string was sent to Ahrefs as the key while the
 * dialog still claimed "configured on the server". Whatever was stored for
 * those fields is kept instead.
 */
export function setVerifyConfig(cfg: VerifyConfig): void {
  const prev = readStored();
  const next: Partial<VerifyConfig> = { ...cfg };
  for (const field of CREDENTIAL_FIELDS) {
    if (next[field] !== SERVER_MANAGED) continue;
    const kept = stored(prev[field]);
    if (kept === undefined) delete next[field];
    else next[field] = kept;
  }
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
}

/** Companion bearer token (session-scoped — printed by the companion on startup). */
export function getCompanionToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? "";
}

export function setCompanionToken(t: string): void {
  sessionStorage.setItem(TOKEN_KEY, t.trim());
}
