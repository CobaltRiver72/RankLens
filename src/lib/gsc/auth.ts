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
export async function startGscConnect(onProgress?: (msg: string) => void): Promise<void> {
  const { url } = await companionGet<{ url: string }>("/v1/gsc/connect-url");
  const popup = window.open(url, "_blank", "noopener");
  if (!popup) throw new Error("Your browser blocked the popup — allow popups for this site and try again.");

  onProgress?.("Waiting for you to approve access in the Google tab…");
  const deadline = Date.now() + 5 * 60_000; // 5 minutes to complete the consent screen
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await getGscStatus().catch(() => null);
    if (status?.connected) return;
  }
  throw new Error("Didn't detect a completed connection within 5 minutes — try again.");
}
