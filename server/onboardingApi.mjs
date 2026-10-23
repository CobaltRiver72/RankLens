// The app's and the MCP's reads of "is tracking ready?" (onboardingStatus.mjs). Read-only, in-process, free. Writing the state (the phase, the
// gate decisions, Kalraj's unlock) is a write to the client's record in the vault: the app writes it like any edit, the MCP's onboarding_set
// writes the phase and gates only.
//   GET /api/onboarding/status?client=<id>[&fresh=1]   the 14 items, ready / locked, what is missing, the phase, the gates, the override
//   GET /api/onboarding/summary[?fresh=1]              every client in one short row (Portfolio): ready, "n of 14", unlocked
//   GET /api/onboarding/lock?client=<id>               whether a locked write must be refused for this client, and the sentence (the MCP's gate)
//   GET /api/onboarding/profiles                       Kalraj's onboarding profiles (Standard and Light), as saved (or as shipped when never edited)
//   PUT /api/onboarding/profiles                       { profiles: [...] } save them (the app's editor: Client → Setup). Kept in the cost store's file, so the daily backup holds them.

import { readJsonBody } from "./v1Api.mjs";
import { normalizeProfiles } from "../src/lib/onboarding/profile.ts";

/** @returns {(req, res, url: URL) => Promise<boolean>} */
export function createOnboardingApi({ onboarding, sendJson, settings = null }) {
  return async function handle(req, res, url) {
    if (url.pathname === "/api/onboarding/profiles") {
      if (req.method === "GET") {
        let saved = null;
        try {
          saved = settings?.get() ?? null;
        } catch {
          saved = null;
        }
        return sendJson(res, 200, { ok: true, profiles: normalizeProfiles(saved), saved: Array.isArray(saved) }), true;
      }
      if (req.method === "PUT") {
        if (!settings) return sendJson(res, 503, { ok: false, code: "store-off", message: "The store the profiles are kept in is not up yet. Try again in a minute." }), true;
        let body;
        try {
          body = await readJsonBody(req, 20_000);
        } catch (e) {
          return sendJson(res, 400, { ok: false, code: "bad-body", message: String(e?.message || e) }), true;
        }
        if (!Array.isArray(body?.profiles)) return sendJson(res, 400, { ok: false, code: "profiles-required", message: "Send { profiles: [...] }." }), true;
        const profiles = normalizeProfiles(body.profiles);
        try {
          settings.set(profiles);
        } catch (e) {
          return sendJson(res, 503, { ok: false, code: "store-off", message: `${String(e?.message || e)} Try again in a minute.` }), true;
        }
        return sendJson(res, 200, { ok: true, profiles, saved: true }), true;
      }
      return false;
    }
    if (req.method !== "GET") return false;
    const q = (k) => url.searchParams.get(k);
    const fresh = q("fresh") === "1";
    if (url.pathname === "/api/onboarding/summary") {
      const clients = await onboarding.summary({ fresh });
      return sendJson(res, 200, { ok: true, clients }), true;
    }
    if (url.pathname === "/api/onboarding/status" || url.pathname === "/api/onboarding/lock") {
      const client = q("client");
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required", message: "Needs a client." }), true;
      const out = url.pathname.endsWith("/lock") ? await onboarding.lock(client) : await onboarding.status(client, { fresh });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      return sendJson(res, 200, { ok: true, ...out }), true;
    }
    return false;
  };
}
