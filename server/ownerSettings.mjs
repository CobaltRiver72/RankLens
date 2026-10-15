// ---------------------------------------------------------------------------
// The owner's settings, kept once on the server (not per browser): today the time zone every time is shown in. The server runs in UTC and
// stores every moment as UTC; the app, the MCP and the reports read this to show the same local time with its zone label.
//
//   GET /api/settings/owner            {timeZone, default, changedAt}
//   PUT /api/settings/owner            {timeZone: "America/Los_Angeles"}  (a zone name Node knows; anything else is refused)
//
// A change is written to the activity log as the owner's ("Changed settings: Time zone, before → after"), so the Log shows it.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_ZONE, isValidZone, setOwnerZone } from "../src/lib/ui/format.ts";

export function createOwnerSettings({ dir, now = Date.now, onChange = null }) {
  const file = path.join(dir, "owner-settings.json");
  let cache = null; // { timeZone, changedAt }

  async function load() {
    if (cache) return cache;
    try {
      const v = JSON.parse(await fs.readFile(file, "utf8"));
      cache = { timeZone: isValidZone(v?.timeZone) ? v.timeZone : DEFAULT_ZONE, changedAt: Number(v?.changedAt) || null };
    } catch {
      cache = { timeZone: DEFAULT_ZONE, changedAt: null };
    }
    // The shared formatter (src/lib/ui/format.ts) reads it too, so the words the server writes (a change's "Thu 15 Oct, 2:29 PM PDT") use the owner's zone.
    setOwnerZone(cache.timeZone);
    return cache;
  }

  return {
    file,
    /** The zone, always a valid one. */
    async timeZone() {
      return (await load()).timeZone;
    },
    async read() {
      const s = await load();
      return { timeZone: s.timeZone, default: DEFAULT_ZONE, changedAt: s.changedAt };
    },
    async setTimeZone(tz) {
      if (!isValidZone(tz)) throw Object.assign(new Error("That is not a time zone this server knows (for example America/Los_Angeles)."), { status: 400 });
      const s = await load();
      if (s.timeZone === tz) return this.read();
      const before = s.timeZone;
      cache = { timeZone: tz, changedAt: now() };
      setOwnerZone(tz);
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(cache), "utf8");
      await fs.rename(tmp, file);
      try {
        await onChange?.({ before, after: tz, at: cache.changedAt });
      } catch {
        /* the log is best effort: the setting is saved */
      }
      return this.read();
    },
  };
}

export function createOwnerSettingsApi({ settings, sendJson }) {
  async function body(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > 4_000) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw Object.assign(new Error("body is not JSON"), { status: 400 });
    }
  }
  return async function handle(req, res, url) {
    if (url.pathname !== "/api/settings/owner") return false;
    try {
      if (req.method === "GET") return sendJson(res, 200, { ok: true, ...(await settings.read()) }), true;
      if (req.method === "PUT") {
        // A setting is the owner's: from a page of this site, not from a script.
        if (req.headers["sec-fetch-site"] !== "same-origin") return sendJson(res, 403, { ok: false, code: "browser-only", message: "The time zone is set in RankLens itself (Imports → Keys and tokens → Time zone)." }), true;
        const b = await body(req);
        return sendJson(res, 200, { ok: true, ...(await settings.setTimeZone(b?.timeZone)) }), true;
      }
      return sendJson(res, 405, { ok: false, code: "method" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: "owner-settings", message: String(e?.message || e) }), true;
    }
  };
}
