// The app's and the MCP's reads of "is tracking ready?" (onboardingStatus.mjs). Read-only, in-process, free. Writing the state (the phase, the
// gate decisions, Kalraj's unlock) is a write to the client's record in the vault: the app writes it like any edit, the MCP's onboarding_set
// writes the phase and gates only.
//   GET /api/onboarding/status?client=<id>[&fresh=1]   the 14 items, ready / locked, what is missing, the phase, the gates, the override
//   GET /api/onboarding/summary[?fresh=1]              every client in one short row (Portfolio): ready, "n of 14", unlocked
//   GET /api/onboarding/lock?client=<id>               whether a locked write must be refused for this client, and the sentence (the MCP's gate)

/** @returns {(req, res, url: URL) => Promise<boolean>} */
export function createOnboardingApi({ onboarding, sendJson }) {
  return async function handle(req, res, url) {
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
