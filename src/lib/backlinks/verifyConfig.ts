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

/** Default companion base URL (127.0.0.1 only — the companion binds loopback). */
export const DEFAULT_COMPANION_URL = "http://127.0.0.1:7878";

function defaultConfig(): VerifyConfig {
  return { provider: "none", companionUrl: DEFAULT_COMPANION_URL };
}

/** Read the verify config from localStorage, falling back to safe defaults. */
export function getVerifyConfig(): VerifyConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return defaultConfig();
    const parsed = JSON.parse(raw) as Partial<VerifyConfig>;
    return {
      provider: parsed.provider ?? "none",
      dataforseoLogin: parsed.dataforseoLogin,
      dataforseoPassword: parsed.dataforseoPassword,
      dataforseoMode: parsed.dataforseoMode,
      serperApiKey: parsed.serperApiKey,
      companionUrl: parsed.companionUrl?.trim() || DEFAULT_COMPANION_URL,
      ahrefsApiKey: parsed.ahrefsApiKey,
      linkDetectiveApiKey: parsed.linkDetectiveApiKey,
    };
  } catch {
    return defaultConfig();
  }
}

/** Persist the verify config to localStorage. Never included in exports. */
export function setVerifyConfig(cfg: VerifyConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
}

/** Companion bearer token (session-scoped — printed by the companion on startup). */
export function getCompanionToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? "";
}

export function setCompanionToken(t: string): void {
  sessionStorage.setItem(TOKEN_KEY, t.trim());
}
