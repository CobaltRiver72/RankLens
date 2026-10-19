// ---------------------------------------------------------------------------
// Sign-ins: who got in, who tried, and the "sign out every device" switch.
//
// The session cookie is stateless (auth.mjs) and carries an epoch. The epoch it
// must match is built here from three parts, and changing any one signs every
// browser out:
//   - RANKLENS_SESSION_EPOCH (hPanel), the old switch, still works;
//   - a counter kept on disk, bumped by "Sign out every device" in the app;
//   - a fingerprint of RANKLENS_PASSWORD_HASH, so a new password signs out every
//     browser that signed in with the old one. Before this, a changed password
//     left every old cookie working for up to 30 days.
//
// The log keeps the last 300 attempts (time, result, address, browser). Never
// the password, never the cookie. The address is what the host's proxy says it
// saw (the last X-Forwarded-For hop) beside the socket peer: for reading, not a
// security decision (the throttle keys on clientIp.mjs).
//
// Kept in STATE_DIR/secrets/signins.json (owner-only).
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { looksLikeIp } from "./clientIp.mjs";

const KEEP = 300;

/** What the proxy in front saw (the last X-Forwarded-For hop), else the socket peer. Display only. */
export function seenFrom(req) {
  const xff = String(req?.headers?.["x-forwarded-for"] ?? "");
  const last = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
  if (last && looksLikeIp(last)) return last;
  return req?.socket?.remoteAddress || "unknown";
}

export function createSignins({ dir, envEpoch = "1", passwordHash = "", now = Date.now }) {
  const file = path.join(dir, "signins.json");
  const pw = crypto.createHash("sha256").update(String(passwordHash)).digest("base64url").slice(0, 12);
  let state = { revokes: 0, revokedAt: null, events: [] };

  let chain = Promise.resolve();
  function write() {
    const run = async () => {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ version: 1, ...state }), { mode: 0o600 });
      await fs.rename(tmp, file);
      await fs.chmod(file, 0o600).catch(() => {});
    };
    const next = chain.then(run, run);
    chain = next.catch(() => {});
    return next;
  }

  return {
    async load() {
      try {
        const j = JSON.parse(await fs.readFile(file, "utf8"));
        state = {
          revokes: Number.isInteger(j?.revokes) && j.revokes >= 0 ? j.revokes : 0,
          revokedAt: Number.isFinite(j?.revokedAt) ? j.revokedAt : null,
          events: Array.isArray(j?.events) ? j.events.slice(-KEEP) : [],
        };
      } catch {
        /* first start, or an unreadable file: an empty log and counter 0 */
      }
    },
    /** The epoch every session cookie must carry right now. */
    epoch() {
      return `${envEpoch}.${state.revokes}.${pw}`;
    },
    /**
     * One attempt. result: "ok" | "wrong-password" | "throttled".
     * A failed write never blocks a sign-in; the event stays in memory until the next save.
     */
    record(req, result, { device = null } = {}) {
      const ua = String(req?.headers?.["user-agent"] ?? "").slice(0, 200);
      const from = seenFrom(req);
      const t = now();
      // A refused flood from one place is one row with a count, so it cannot push real sign-ins out of the log or write the file per request.
      const last = state.events[state.events.length - 1];
      if (result === "throttled" && last?.result === "throttled" && last.from === from && t - last.at < 15 * 60 * 1000) {
        last.count = (last.count ?? 1) + 1;
        last.at = t;
        if (last.count % 25 === 0) void write().catch(() => {});
        return;
      }
      state.events.push({ at: t, result, from, ua, device: device ? String(device).slice(0, 8) : null });
      if (state.events.length > KEEP) state.events = state.events.slice(-KEEP);
      void write().catch((e) => console.error("[ranklens] sign-in log not saved:", e?.message || e));
    },
    list() {
      return { events: [...state.events].reverse(), revokedAt: state.revokedAt };
    },
    /** Every browser signed out (the next epoch). The caller hands the asking browser a fresh cookie. */
    async signOutEverywhere() {
      state.revokes += 1;
      state.revokedAt = now();
      await write();
      return this.epoch();
    },
  };
}

/**
 * GET  /api/settings/signins                       the log, newest first
 * POST /api/settings/signins/sign-out-everywhere   browser-only; signs out every browser, then signs the asking one back in
 */
export function createSigninsApi({ signins, sendJson, freshCookie }) {
  return async function handle(req, res, url) {
    if (url.pathname === "/api/settings/signins" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, ...signins.list() }), true;
    }
    if (url.pathname === "/api/settings/signins/sign-out-everywhere") {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, code: "method" }), true;
      // Only a person clicking in the app: not the MCP, not a script, not the server calling itself.
      if (req.headers["sec-fetch-site"] !== "same-origin" || req.headers["x-ranklens-internal"]) {
        return sendJson(res, 403, { ok: false, code: "browser-only", message: "Signing every device out is done in RankLens itself (Imports → API connections)." }), true;
      }
      await signins.signOutEverywhere();
      res.setHeader("Set-Cookie", freshCookie());
      return sendJson(res, 200, { ok: true, ...signins.list() }), true;
    }
    return false;
  };
}
