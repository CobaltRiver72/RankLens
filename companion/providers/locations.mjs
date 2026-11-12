// DataForSEO's free Google locations list (GET /v3/serp/google/locations/us), cached on disk for a week.
//
// A typed place name ("Naples,Florida,United States") is looked up by DataForSEO against this same list, but a name
// can be ambiguous or spelled a little differently; the numeric `location_code` never is. So a check that has no
// coordinate asks by CODE, found here, and the name only goes along when the list does not know the place (docs/
// LOCAL-AND-AI-PLAN.md, phase L0). The list endpoint is free, so a refresh costs nothing but a request a week.

import fs from "node:fs/promises";
import path from "node:path";

export const LOCATIONS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const key = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {{
 *   cacheFile?: string,
 *   fetchRows: () => Promise<Array<{ location_code: number, location_name: string }>>,
 *   now?: () => number,
 *   ttlMs?: number,
 * }} o
 */
export function createLocationBook({ cacheFile, fetchRows, now = Date.now, ttlMs = LOCATIONS_TTL_MS }) {
  let byName = null;
  let loadedAt = 0;
  let loading = null;

  /** Postal codes: "30004" → { code, name }, from the list's own rows ("30004,Georgia,United States"). */
  let byZip = new Map();

  function index(rows) {
    const m = new Map();
    byZip = new Map();
    for (const r of rows) {
      if (!r || typeof r.location_code !== "number" || typeof r.location_name !== "string") continue;
      const k = key(r.location_name);
      if (!m.has(k)) m.set(k, r.location_code);
      const z = /^(\d{5})(?:-\d{4})?,/.exec(r.location_name);
      if (z && !byZip.has(z[1])) byZip.set(z[1], { code: r.location_code, name: r.location_name });
    }
    return m;
  }

  async function readCache() {
    if (!cacheFile) return null;
    try {
      const c = JSON.parse(await fs.readFile(cacheFile, "utf8"));
      if (Array.isArray(c?.rows) && typeof c.fetchedAt === "number") return c;
    } catch {
      /* none yet */
    }
    return null;
  }

  async function load() {
    const cached = await readCache();
    if (cached && now() - cached.fetchedAt < ttlMs) {
      byName = index(cached.rows.map(([location_code, location_name]) => ({ location_code, location_name })));
      loadedAt = cached.fetchedAt;
      return;
    }
    try {
      const rows = await fetchRows();
      byName = index(rows);
      loadedAt = now();
      if (cacheFile && byName.size) {
        await fs.mkdir(path.dirname(cacheFile), { recursive: true });
        const tmp = `${cacheFile}.${process.pid}.tmp`;
        await fs.writeFile(tmp, JSON.stringify({ fetchedAt: loadedAt, rows: rows.map((r) => [r.location_code, r.location_name]) }), "utf8");
        await fs.rename(tmp, cacheFile);
      }
    } catch (e) {
      // The list is a nicety: an old cache beats none, and none means the name goes as typed.
      if (cached) {
        byName = index(cached.rows.map(([location_code, location_name]) => ({ location_code, location_name })));
        loadedAt = cached.fetchedAt;
      } else {
        byName = new Map();
        loadedAt = now() - ttlMs + 10 * 60_000; // try again in ten minutes
      }
    }
  }

  async function ready() {
    if (byName && now() - loadedAt < ttlMs) return;
    loading ??= load().finally(() => {
      loading = null;
    });
    await loading;
  }

  return {
    /** The location code for a DataForSEO location name, or null when the list does not know it. */
    async codeFor(name) {
      await ready();
      return byName.get(key(name)) ?? null;
    },
    /** The code and DataForSEO's own name for a ZIP, or null when the list does not know it. */
    async zipFor(zip) {
      await ready();
      return byZip.get(String(zip ?? "").slice(0, 5)) ?? null;
    },
    /**
     * Put `locationCode` on every item that names a place but has no code and no coordinate. Returns how many were not found.
     * An item with `zip` (a ZIP check, 2026-11-03) is asked by the code of that ZIP; when the list has no such ZIP and does hold
     * other places, the item falls back to `zipFallback` (the city's code or name) and says so with `placeFallback`, so a ZIP the
     * list lacks never costs an errored check and the row says what was really sent.
     */
    async resolveItems(items) {
      await ready();
      let unknown = 0;
      for (const it of items) {
        if (it.zip && !it.locationCoordinate) {
          const z = byZip.get(String(it.zip).slice(0, 5));
          if (z) {
            it.locationCode = z.code;
            it.locationName = z.name;
            continue;
          }
          if (byName.size) {
            const fb = it.zipFallback ?? {};
            it.placeFallback = true;
            if (fb.locationCode != null) (it.locationCode = fb.locationCode, (it.locationName = fb.locationName ?? it.locationName));
            else if (fb.locationName) (it.locationName = fb.locationName, delete it.locationCode);
          }
        }
        if (it.locationCoordinate || it.locationCode != null || !it.locationName) continue;
        const code = byName.get(key(it.locationName));
        if (code != null) it.locationCode = code;
        else unknown++;
      }
      return unknown;
    },
    size: () => byName?.size ?? 0,
  };
}
