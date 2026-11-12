// ---------------------------------------------------------------------------
// Google Search Console auth — proxied through the local companion.
//
// This used to run entirely in the browser via Google Identity Services'
// implicit token flow: a short-lived access token held in a plain JS variable
// that vanished on every page reload and expired after ~1 hour, forcing a
// fresh consent popup constantly. Implicit flow structurally cannot issue a
// refresh token (that's an Authorization-Code-flow-only feature), so there was
// no way to fix that from the browser alone.
//
// The companion now holds the refresh token instead (see companion/gsc.mjs):
// connect once, and every future request — from this browser, a reload, or a
// different tab — just works, silently, no popup. See companionClient.ts for
// the shared bearer-auth/timeout plumbing this reuses.
// ---------------------------------------------------------------------------

import { companionGet, companionPost } from "@/lib/backlinks/companionClient";
import { checkCompanion, type CompanionStatus } from "@/lib/backlinks/verify";

export interface GscStatus {
  configured: boolean; // has a Client ID + Secret been saved?
  connected: boolean; // is a refresh token stored (i.e. actually connected)?
  /**
   * Google refused the stored refresh token (revoked, password changed, idle
   * for six months, or a "Testing"-mode OAuth app's 7-day expiry). `connected`
   * is false then too, but this is a different state to show: nothing local
   * is missing, the user has to approve access again.
   */
  needsReconnect?: boolean;
  /** Google's reason for the refusal, when needsReconnect is set. */
  lastError?: string;
  /** When the stored refresh token was issued (ms epoch). */
  obtainedAt?: number;
  /** Actual permissions Google granted, never inferred from a consent request. */
  scopes?: string[];
}

/** Companion reachability + token validity — same check every other companion feature uses. */
export async function checkGscCompanion(): Promise<CompanionStatus> {
  return checkCompanion();
}

export async function getGscStatus(): Promise<GscStatus> {
  return companionGet<GscStatus>("/v1/gsc/status");
}

/** One-time: save the Desktop-app OAuth Client ID + Secret. */
export async function saveGscOAuthConfig(clientId: string, clientSecret: string): Promise<GscStatus> {
  return companionPost<GscStatus>("/v1/gsc/setup", { clientId, clientSecret });
}

export async function disconnectGsc(): Promise<GscStatus> {
  return companionPost<GscStatus>("/v1/gsc/disconnect", {});
}

/**
 * Open Google's consent screen in a new tab, then poll the companion until it
 * reports `connected: true` (the companion's own /v1/gsc/callback route
 * completes the token exchange once the user approves — this function just
 * waits for that to land). Rejects on timeout or if the tab is closed without
 * completing (best-effort — we can't observe a popup closing from here, so a
 * generous timeout is the only signal).
 */
/**
 * Open the consent tab NOW, while the click that asked for it still counts as
 * a user gesture — before any await. Returns null when the browser blocked it.
 *
 * The old code opened it AFTER awaiting the consent URL, with "noopener" — and
 * window.open with noopener returns null BY SPEC, so every connect threw
 * "your browser blocked the popup" while the Google tab had in fact opened.
 * The status poll below never started, and the app never noticed the
 * connection completing. An about:blank tab with its opener cut by hand gives
 * the same isolation and a handle that actually says whether it opened.
 */
export function openConsentTab(): Window | null {
  const tab = window.open("about:blank", "_blank");
  if (tab) {
    try {
      tab.opener = null;
    } catch {
      /* already detached */
    }
  }
  return tab;
}

export async function startGscConnect(
  onProgress?: (msg: string) => void,
  // Evaluated at call time, i.e. synchronously inside the caller's click handler.
  tab: Window | null = openConsentTab(),
  // Ends the wait when the screen that started it goes away. The Google tab is
  // left alone — the callback still completes the connection server-side.
  signal?: AbortSignal,
  // What counts as "the connection landed". Plain `connected` for a first
  // connect; "Switch account" waits for a token newer than the current one, so
  // it no longer has to disconnect first — which left anyone who abandoned
  // Google's screen with no connection at all.
  done: (s: GscStatus) => boolean = (s) => s.connected,
  options: { businessProfile?: boolean } = {},
): Promise<void> {
  if (!tab) throw new Error("Your browser blocked the popup — allow popups for this site and try again.");
  let url: string;
  try {
    ({ url } = await companionGet<{ url: string }>(`/v1/gsc/connect-url${options.businessProfile === true ? "?businessProfile=1" : ""}`));
  } catch (e) {
    tab.close();
    throw e;
  }
  tab.location.href = url;

  onProgress?.("Waiting for you to approve access in the Google tab…");
  const deadline = Date.now() + 5 * 60_000; // 5 minutes to complete the consent screen
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    if (signal?.aborted) throw Object.assign(new Error("Stopped waiting for Google."), { name: "AbortError" });
    const status = await getGscStatus().catch(() => null);
    if (status && done(status)) return;
  }
  throw new Error("Didn't detect a completed connection within 5 minutes — try again.");
}

/** Explicit owner action for the additional profile scope. Never invoked by onboarding/report builds. */
export async function startGbpConnect(onProgress?: (msg:string)=>void,tab:Window|null=openConsentTab(),signal?:AbortSignal):Promise<void>{
  const previous=await getGscStatus().catch(()=>null);
  return startGscConnect(onProgress,tab,signal,s=>s.connected && !!s.scopes?.includes("https://www.googleapis.com/auth/business.manage") && (s.obtainedAt??0)>(previous?.obtainedAt??0),{businessProfile:true});
}
