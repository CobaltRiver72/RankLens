// In-browser OAuth for Google Search Console via Google Identity Services (GIS).
// No backend, no client secret: the public OAuth Client ID yields a short-lived
// access token held in memory and used directly against the GSC API.

const GIS_SRC = "https://accounts.google.com/gsi/client";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const CLIENT_ID_KEY = "ranklens.gsc.clientId";

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}
interface TokenClient {
  requestAccessToken(opts?: { prompt?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (resp: TokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }): TokenClient;
        };
      };
    };
  }
}

let token: { value: string; expiresAt: number } | null = null;
let tokenClient: TokenClient | null = null;
let gisPromise: Promise<void> | null = null;

export function getClientId(): string {
  return localStorage.getItem(CLIENT_ID_KEY) ?? "";
}
export function setClientId(id: string): void {
  localStorage.setItem(CLIENT_ID_KEY, id.trim());
  tokenClient = null; // force re-init with the new id
  token = null;
}

export function isConnected(): boolean {
  return !!token && token.expiresAt > Date.now() + 10_000;
}
export function signOut(): void {
  token = null;
}

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SRC}"]`);
    const onload = () => (window.google?.accounts?.oauth2 ? resolve() : reject(new Error("GIS failed to initialize")));
    if (existing) {
      existing.addEventListener("load", onload);
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Identity Services")));
      return;
    }
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.defer = true;
    s.onload = onload;
    s.onerror = () => reject(new Error("Failed to load Google Identity Services"));
    document.head.appendChild(s);
  });
  return gisPromise;
}

/**
 * Trigger the consent/token popup and resolve once we hold a valid token.
 * `prompt: "select_account"` lets the user switch which Google account is used.
 */
export async function connect(prompt: "consent" | "select_account" = "consent"): Promise<void> {
  const clientId = getClientId();
  if (!clientId) throw new Error("Add your Google OAuth Client ID first.");
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    tokenClient = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || "Authorization was cancelled"));
          return;
        }
        token = { value: resp.access_token, expiresAt: Date.now() + (resp.expires_in ?? 3600) * 1000 };
        resolve();
      },
      error_callback: (err) => reject(new Error(err.message || err.type || "Authorization failed")),
    });
    tokenClient.requestAccessToken({ prompt });
  });
}

/** Return a valid access token, prompting for consent if needed/expired. */
export async function ensureToken(): Promise<string> {
  if (isConnected()) return token!.value;
  await connect();
  return token!.value;
}
