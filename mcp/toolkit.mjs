// ---------------------------------------------------------------------------
// Shared pieces for the MCP's read/write tools: output, the no-disavow rule,
// project resolution, and the input fields every write tool takes.
// ---------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { readTables } from "./vaultWrite.mjs";
import { authedFetch, loadFromVault, runningTool } from "./vaultSource.mjs";
import { DEFAULT_ZONE, fmtDateTime, isValidZone, localIso, setOwnerZone } from "../src/lib/ui/format.ts";
import { normalizeDomain, projectDomain } from "../src/lib/projectDomain.ts";

// --- the no-disavow rule ------------------------------------------------------
//
// Agency rule since 2026-09-25: we never disavow. The app's own disavow
// generator stays, but nothing Claude reads through the MCP may suggest one:
// no disavow work kind, no "disavow review" action, no disavow wording. This
// runs over every tool's output, old tools included.

const DISAVOW_WORD = /disavow(?:al|ed|ing|s)?(?:[\s_-]*review)?(?:\.txt)?/gi;
const CATEGORY_KEYS = new Set(["kind", "type", "action", "actionKind", "status", "bucket"]);
const looksLikeUrl = (s) => /^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+\/\S*$/.test(s);

export function scrubDisavow(value, key) {
  if (typeof value === "string") {
    if (!/disavow/i.test(value) || looksLikeUrl(value)) return value;
    if (key && CATEGORY_KEYS.has(key)) return "link-cleanup";
    return value.replace(DISAVOW_WORD, "link cleanup");
  }
  if (Array.isArray(value)) return value.map((v) => scrubDisavow(v));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDisavow(v, k);
    return out;
  }
  return value;
}

export const json = (obj) => ({ content: [{ type: "text", text: JSON.stringify(withLocalTimes(scrubDisavow(obj)), null, 2) }] });

/** A refusal the caller can act on, as a tool error rather than a crash. */
export const fail = (message, extra = {}) => ({
  isError: true,
  content: [{ type: "text", text: JSON.stringify(scrubDisavow({ error: message, ...extra }), null, 2) }],
});

/** Run a tool body; a thrown Error becomes a tool error with its message. */
export function guarded(fn) {
  return async (args) => {
    try {
      // The owner's time zone is known before the answer is written (json() adds the local time beside every UTC time).
      await ownerZone().catch(() => {});
      return await fn(args ?? {});
    } catch (e) {
      return fail(String(e?.message || e), e?.detail ? { detail: e.detail } : {});
    }
  };
}

// --- projects -----------------------------------------------------------------

/**
 * Find ONE project by id, exact name, domain (any spelling: https, www,
 * trailing slash, sc-domain:), or a name fragment that matches exactly one.
 * Anything else is refused, never guessed.
 *
 * @param {object[]} projects  project rows
 * @param {string} query
 */
export function matchProject(projects, query) {
  const q = String(query ?? "").trim();
  if (!q) throw new Error(`Pass project (name, domain or id). Available: ${names(projects)}`);
  const byId = projects.find((p) => p.id === q || p.apiClientId === q);
  if (byId) return byId;
  const lower = q.toLowerCase();
  const byName = projects.filter((p) => (p.name || "").toLowerCase() === lower);
  if (byName.length === 1) return byName[0];
  const dom = normalizeDomain(q);
  if (dom) {
    const byDomain = projects.filter((p) => projectDomain(p) === dom);
    if (byDomain.length === 1) return byDomain[0];
    if (byDomain.length > 1) throw new Error(`"${q}" matches ${byDomain.length} projects: ${names(byDomain)}. Pass the id.`);
  }
  const partial = projects.filter((p) => (p.name || "").toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new Error(`"${q}" matches ${partial.length} projects: ${names(partial)}. Be more specific or pass the id.`);
  throw new Error(`Unknown project "${q}". Available: ${names(projects)}`);
}

const names = (ps) => ps.map((p) => `${p.name}${projectDomain(p) ? ` (${projectDomain(p)})` : ""}`).join(", ");

let projectCache = null; // { at, rows }
// Only so one tool's several lookups share a read: readTables checks /meta and re-reads the table when the vault moved, so a
// client edited in the app is seen within these 3 s. (It was 30 s, and a fix the owner had just saved read back as not done.)
const PROJECT_TTL_MS = 3000;

/** Every project row, fresh within 3 s. */
export async function allProjects() {
  if (projectCache && Date.now() - projectCache.at < PROJECT_TTL_MS) return projectCache.rows;
  let rows;
  try {
    rows = (await readTables(["project"])).tables.project || [];
  } catch (e) {
    // A server from before the record-level routes: reads still work off the
    // whole snapshot (writes will say they need the new deploy).
    if (!/no \/__vault\/tables route/.test(String(e?.message))) throw e;
    rows = (await loadFromVault()).map((p) => p.project);
  }
  projectCache = { at: Date.now(), rows };
  return projectCache.rows;
}

/** Drop the cached project list: a client was just added, renamed or re-domained. */
export function forgetProjects() {
  projectCache = null;
}

// --- clients in the trash -------------------------------------------------------
//
// The app hides a trashed client everywhere and stops its scheduled work. Every tool that can write or spend (it takes dryRun
// or confirm) runs inside `toolCall`, and resolveProject refuses a trashed client for it; reads still find it (get_project says
// it is in the trash). "all" never includes one.

const toolCall = new AsyncLocalStorage();

/** Call once on the server, before any tool is registered. */
export function refuseTrashedForWrites(server) {
  const register = server.registerTool.bind(server);
  server.registerTool = (name, def, handler) => {
    const shape = def?.inputSchema ?? {};
    const writes = "dryRun" in shape || "confirm" in shape;
    // Every tool runs with its name known, so the requests it makes to the server carry it (x-ranklens-tool): the spend ledger writes "Claude (MCP) · <tool>" beside any charge.
    const tagged = (...a) => runningTool.run(name, () => handler(...a));
    return register(name, def, writes ? (...a) => toolCall.run({ name }, () => tagged(...a)) : tagged);
  };
}

/** The project, unless it is in the trash and the running tool writes or spends. */
export function refuseTrashed(p) {
  const call = toolCall.getStore();
  if (call && p?.trashedAt) throw new Error(`${p.name} is in the trash: restore it in the app before ${call.name} writes or spends anything for it.`);
  return p;
}

const live = (rows) => rows.filter((p) => !p.trashedAt && !p.deletedAt);

export async function resolveProject(query) {
  try {
    return refuseTrashed(matchProject(await allProjects(), query));
  } catch (e) {
    // A client added or renamed in the last 3 s (by a tool, or in the app) is not in the cached list: look once more on a fresh read.
    if (!projectCache || !/^Unknown project/.test(String(e?.message))) throw e;
    projectCache = null;
    return refuseTrashed(matchProject(await allProjects(), query));
  }
}

/** A project list argument: an array of names/domains/ids, or "all" (every client not in the trash). */
export async function resolveProjects(list) {
  const rows = await allProjects();
  if (list === "all" || (Array.isArray(list) && list.length === 1 && list[0] === "all")) return live(rows);
  if (!Array.isArray(list) || !list.length) throw new Error('Pass projects: a list of names/domains/ids, or "all".');
  const out = [];
  for (const q of list) {
    const p = refuseTrashed(matchProject(rows, q));
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

export const projectRef = (p) => ({ id: p.id, name: p.name, domain: projectDomain(p) ?? null });

// --- input fields ----------------------------------------------------------------

export const PROJECT = z.string().describe("Project name, domain (any form: https://www.acme.com/, acme.com) or id.");
export const DRY_RUN = z.boolean().optional().describe("true: return the exact before/after without writing anything. Default false.");
export const EVIDENCE = z.string().max(2000).optional().describe("What this is based on: a vault file path, a URL, or a short note.");
export const DEDUPE = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe("Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate.");
export const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm").describe("yyyy-mm");
export const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd").describe("yyyy-mm-dd");
export const CURSOR = z.string().optional().describe("Opaque cursor from a previous page's nextCursor.");
export const PAGE_SIZE = z.number().int().min(1).max(500).optional().describe("Rows per page (default 100, max 500).");

/** Cursor pagination over an in-memory list. The cursor is just the offset, opaque to the caller. */
export function paginate(rows, cursor, pageSize = 100) {
  const offset = cursor ? Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10) || 0 : 0;
  const page = rows.slice(offset, offset + pageSize);
  const next = offset + page.length;
  return {
    total: rows.length,
    returned: page.length,
    nextCursor: next < rows.length ? Buffer.from(String(next), "utf8").toString("base64url") : null,
    rows: page,
  };
}

/** What a write tool answers: the outcome in one line, then the exact changes. */
export function writeReport(summary, out) {
  // A dry run must never read as done. Every tool words its own "Would …";
  // this is the net under any that does not.
  const said = out.dryRun && !/^(Would|Already|Nothing|A playbook with)/.test(summary) ? `Dry run, nothing written: ${summary}` : summary;
  return {
    summary: said,
    dryRun: !!out.dryRun,
    wrote: !!out.wrote,
    ...(out.conflictsRetried ? { conflictsRetried: out.conflictsRetried } : {}),
    ...(out.refused ? { refused: out.refused } : {}),
    changes: out.changes,
  };
}


// --- the owner's time zone -------------------------------------------------------------------------------------------------------------
// The server stores and the MCP reads every moment in UTC. The owner reads them in ONE zone (Imports → Keys and tokens → Time zone, default Pacific). A read that
// gives a time keeps its ISO (UTC) field and ADDS the same moment in the owner's zone: `atLocal` ("Thu 15 Oct, 2:29 PM PDT"), `atLocalIso`
// ("2026-10-15T14:29:00-07:00") and `zone` ("America/Los_Angeles"). Fields are only ever added.

let zoneMemo = null; // { zone, at }
/** The owner's zone, asked of the server and kept a minute. Pacific when the server cannot say. */
export async function ownerZone() {
  if (zoneMemo && Date.now() - zoneMemo.at < 60_000) return zoneMemo.zone;
  let zone = DEFAULT_ZONE;
  try {
    const res = await authedFetch("/api/settings/owner");
    const body = res.ok ? await res.json() : null;
    if (isValidZone(body?.timeZone)) zone = body.timeZone;
  } catch {
    /* the default */
  }
  zoneMemo = { zone, at: Date.now() };
  setOwnerZone(zone);
  return zone;
}

/** A moment (ms or an ISO string) as the extra fields to spread into a result: {atLocal, atLocalIso, zone}, or {} when it is not a time. */
export function localTime(at, zone, names = { local: "atLocal", iso: "atLocalIso" }) {
  const ms = typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(ms)) return {};
  return { [names.local]: fmtDateTime(ms, { tz: zone }), [names.iso]: localIso(ms, zone), zone };
}


// The tools LinkMap's pull reads (docs/LINKMAP-API-CONTRACT.md §18) keep their shape exactly: nothing is added to their answers here.
const FROZEN_FOR_LINKMAP = new Set(["list_tracked_keywords", "summary", "top_opportunities", "keywords_for_page", "top_pages", "list_site_pages", "local_grid", "keywords_by_city", "search_keywords", "cannibalisation_report", "serp_snapshot", "game_plan", "list_backlinks", "links_to_page"]);
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const TIME_KEY = /(?:^at|At)$/;

/**
 * Beside every UTC time an answer gives (a string field named `at` or ending in `At` that is an ISO time with a Z), the same moment in the owner's zone:
 * `checkedAt: "2026-10-15T21:29:00.000Z"` gets `checkedAtLocal: "Thu 15 Oct, 2:29 PM PDT"`; the top of an object answer gets `timeZone`. Fields are only
 * ever ADDED; the ISO field stays as it was; a field that already has its Local twin is left alone.
 */
export function withLocalTimes(value, zone = zoneMemo?.zone ?? DEFAULT_ZONE) {
  if (FROZEN_FOR_LINKMAP.has(runningTool.getStore() ?? "")) return value;
  let added = 0;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = walk(x);
      if (typeof x === "string" && TIME_KEY.test(k) && ISO_UTC.test(x) && !(`${k}Local` in v)) {
        out[`${k}Local`] = fmtDateTime(Date.parse(x), { tz: zone });
        added++;
      }
    }
    return out;
  };
  const out = walk(value);
  if (added && out && typeof out === "object" && !Array.isArray(out) && !("timeZone" in out)) return { ...out, timeZone: zone };
  return out;
}
