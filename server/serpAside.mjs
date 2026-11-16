// Stored Google checks, FIX 21: the data the report engine cannot repair by itself. Nothing here posts a task, calls a provider or spends: every function
// reads the market store, and the writes only set a flag (a check set aside, kept) or re-read a stored result's domain (the old one kept in a log).
//
//   findBrokenChecks(store, { project?, from, to, places, projects })   the broken checks of a range (FIX 23): the shop is not in the results and 5+ of the top 10 name places over 60 miles from the shop pin
//   setBrokenAside(store, found, { by, at })              set those aside (asideBy "auto"), each with its reason; running it twice sets nothing twice
//   rereadGoto(store, { project?, from, to, domains, dryRun })   results wrapped as google.com/goto?url=... re-read as the site they point to; the client's rank before and after
//
// Pure of the network and the clock (`now` is passed): the unit tests build a store in memory.
import { OUT_OF_AREA_MILES, outOfAreaOf, stateAbbrOf } from "./outOfArea.mjs";
import { unwrapGoto, wrappedDomain } from "../src/lib/serp/goto.ts";
import { normalizeDomain } from "../src/lib/projectDomain.ts";

const iso = (ms) => new Date(ms).toISOString();
const day = (ms) => iso(ms).slice(0, 10);
const rowOf = (c, extra = {}) => ({ checkId: c.id, client: c.project, keyword: c.keyword, device: c.device, location: c.location, day: day(c.checkedAt), checkedAt: iso(c.checkedAt), ...extra });

/**
 * The checks the broken-check rule would set aside in a time range (any client when `project` is null). FIX 23 rule ("out of area by distance"):
 *   KEEP     the shop is NOT in the check's organic results (goto-unwrapped, subdomains too) AND at least 5 of the top 10 organic results name a place more than 60 miles
 *            from the shop pin (server/outOfArea.mjs; metro neighbours across a state line are local). Google's reported result count is NOT used (it is 0 on nearly every
 *            phone check): the answer says how many KEEP checks reported 0 and how many did not.
 *   HELD     for a person: 3 or 4 of the top 10 out of area; a result set that is mostly state-only / unplaceable names (out + unclear reaches 5); a client with no shop pin;
 *            a client with no website to look for.
 * Each is judged on its own. Checks already set aside (and suspect or failed ones) are not judged again: `alreadyAside` says how many the range holds.
 * `places`: the places lookup (openPlaceLookup). `projects`: client id → { domain, homePoint } (the pin and the shop-found guard). Reads only.
 */
export function findBrokenChecks(store, { project = null, from = 0, to = Date.now(), kind = "organic", places = null, projects = {} } = {}) {
  if (!places?.ok) throw new Error(`The places database is not available (${places?.reason ?? "not opened"}): the out-of-area rule needs it.`);
  const checks = store.checksToJudge({ project, from, to, kind, items: 100 });
  const found = [];
  const heldBack = [];
  const pinOf = new Map();
  const pin = (id) => {
    if (!pinOf.has(id)) pinOf.set(id, shopPin(store, id, projects[id]));
    return pinOf.get(id);
  };
  for (const c of checks) {
    const base = (extra) => rowOf(c, { resultsCount: c.resultsCount ?? null, ...extra });
    const want = normalizeDomain(projects[c.project]?.domain ?? "");
    const p = pin(c.project);
    if (!p) {
      heldBack.push(base({ why: "The client has no shop pin (no home point, no map grid centre): the distance cannot be measured.", pin: "none", heldBack: true }));
      continue;
    }
    if (!want) {
      heldBack.push(base({ why: "The client has no website on its record, so whether the shop is in the results cannot be checked.", pin: p.label, heldBack: true }));
      continue;
    }
    const rank = bestPlace(c.items ?? [], want, unwrappedDomain);
    if (rank != null) continue; // the shop is in the results: a real check, never set aside by this rule
    const o = outOfAreaOf(c.items ?? [], p, places, { homeState: stateAbbrOf(c.location) });
    const detail = { outOfArea: `${o.out} of ${o.of}`, outOfAreaCount: o.out, farthest: o.farthest, pin: p.label };
    if (o.out >= 5) found.push(base({ ...detail, why: `${o.out} of the top ${o.of} results name places more than ${OUT_OF_AREA_MILES} miles from the shop pin (${o.farthest}); the shop is not in them` }));
    else if (o.out >= 3) heldBack.push(base({ ...detail, heldBack: true, why: `${o.out} of the top ${o.of} results are out of area (${o.farthest || "none placed"}): not enough to say, for a person to judge` }));
    else if (o.out + o.unclear >= 5) heldBack.push(base({ ...detail, heldBack: true, why: `${o.unclear} of the top ${o.of} results name only a state or a place we cannot find (${o.out} are clearly out of area): unclear, for a person to judge` }));
  }
  const byClient = {};
  for (const f of found) byClient[f.client] = (byClient[f.client] ?? 0) + 1;
  const heldByClient = {};
  for (const f of heldBack) heldByClient[f.client] = (heldByClient[f.client] ?? 0) + 1;
  const proj = project ? String(project) : null;
  const alreadyAside = Number(store.db.prepare("SELECT COUNT(*) AS n FROM serp_check WHERE (? IS NULL OR project = ?) AND kind = ? AND error IS NULL AND aside_at IS NOT NULL AND checked_at BETWEEN ? AND ?").get(proj, proj, kind, from, to).n);
  const zero = found.filter((f) => f.resultsCount === 0).length;
  return { scanned: checks.length, from: iso(from), to: iso(to), found, heldBack, byClient, heldByClient, alreadyAside, keepResultsCount: { zero, notZero: found.length - zero } };
}

/** The shop's pin for the distance: the confirmed home point, else the centre of the client's newest map grid scan, else an unconfirmed home point (labelled), else null. */
export function shopPin(store, clientId, project) {
  const h = project?.homePoint;
  const ok = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
  if (ok(h) && h.confirmedAt) return { lat: h.lat, lng: h.lng, label: "shop pin (confirmed home point)" };
  const c = store.scansOf(clientId, { limit: 1, includeSetAside: true })[0]?.center;
  if (ok(c)) return { lat: c.lat, lng: c.lng, label: "map grid centre" };
  if (ok(h)) return { lat: h.lat, lng: h.lng, label: "home point (suggested, not yet confirmed)" };
  return null;
}

/** Set a found list aside, each with its own reason. `ids` limits it to the checks the dry run showed. Returns { setAside, alreadyAside, notFound, rows }. */
export function setBrokenAside(store, found, { by = "auto", at = Date.now(), ids = null } = {}) {
  const only = ids ? new Set(ids.map(String)) : null;
  const out = { setAside: 0, alreadyAside: 0, notFound: 0, rows: [] };
  for (const f of found) {
    if (only && !only.has(f.checkId)) continue;
    const r = store.setCheckAside(f.checkId, true, { reason: f.why, by, at });
    if (r.error) out.notFound++;
    else if (r.changed) {
      out.setAside++;
      out.rows.push(f);
    } else out.alreadyAside++;
  }
  return out;
}

export const DEFAULT_APPLY_REASON = "Broken check reviewed by SEO-Main PM (FIX-21 apply list)";

/**
 * Apply an EXACT list of check ids (a person reviewed a dry run): each is read from the store directly, not through the detector, so an id the detector no longer
 * finds is still handled. Per id, one answer:
 *   setAside          set aside now (kept, hidden from every number, with `reason`)
 *   alreadyAside      it already was
 *   skippedShopFound  the client's own site is in the check's organic results (goto-unwrapped; subdomains too): NOT set aside, returned with its rank
 *   notInStore        no such check
 *   failed            the check errored (nothing to count), is not an organic Google check, or the client has no website on its record (the guard cannot run)
 * setAside + alreadyAside + skippedShopFound + notInStore + failed always equals `given` (the distinct ids; `duplicatesIgnored` counts repeats).
 * `domains`: client id → the client's own website. With `dryRun` (the default) nothing is written: `rows` still says what each id would do.
 */
export function applyCheckIds(store, ids, { domains = {}, reason = DEFAULT_APPLY_REASON, by = "claude", at = Date.now(), dryRun = true } = {}) {
  const list = [...new Set((ids ?? []).map(String))];
  const out = { dryRun: !!dryRun, given: list.length, duplicatesIgnored: (ids ?? []).length - list.length, setAside: 0, alreadyAside: 0, skippedShopFound: [], notInStore: [], failed: [], rows: [], applied: [] };
  const why = String(reason || DEFAULT_APPLY_REASON).slice(0, 300);
  for (const id of list) {
    const c = store.checkById(id, { items: 100 });
    if (!c) {
      out.notInStore.push({ checkId: id });
      continue;
    }
    const meta = rowOf(c, { kind: c.kind ?? "organic" });
    if (c.error) {
      out.failed.push({ ...meta, why: `The check failed (${String(c.error).slice(0, 100)}): nothing to count.` });
      continue;
    }
    if ((c.kind ?? "organic") !== "organic") {
      out.failed.push({ ...meta, why: "Not an organic Google check." });
      continue;
    }
    if (c.asideAt != null) {
      out.alreadyAside++;
      out.rows.push({ ...meta, action: "already aside" });
      continue;
    }
    const want = normalizeDomain(domains[c.project] ?? "");
    if (!want) {
      out.failed.push({ ...meta, why: "The client has no website on its record: the shop-found guard cannot run, so it was not set aside." });
      continue;
    }
    const rank = bestPlace(c.items ?? [], want, unwrappedDomain);
    if (rank != null) {
      out.skippedShopFound.push({ ...meta, rank, clientDomain: want });
      out.rows.push({ ...meta, action: "shop found", rank });
      continue;
    }
    if (dryRun) {
      out.setAside++;
      out.rows.push({ ...meta, action: "would set aside" });
      continue;
    }
    const r = store.setCheckAside(id, true, { reason: why, by, at });
    if (r.error) out.failed.push({ ...meta, why: r.error === "errored" ? "The check failed: nothing to count." : "Not in the store." });
    else if (r.changed) {
      out.setAside++;
      out.applied.push(meta);
      out.rows.push({ ...meta, action: "set aside" });
    } else {
      out.alreadyAside++;
      out.rows.push({ ...meta, action: "already aside" });
    }
  }
  out.reconciled = out.setAside + out.alreadyAside + out.skippedShopFound.length + out.notInStore.length + out.failed.length === out.given;
  return out;
}

/** The client's best organic place in a list of results: `domainFor(item)` says which site each belongs to. */
const bestPlace = (items, want, domainFor) => {
  let best = null;
  for (const it of items) {
    if (it.type !== "organic" || it.rankGroup == null) continue;
    const d = domainFor(it);
    if (d && (d === want || d.endsWith(`.${want}`)) && (best == null || it.rankGroup < best)) best = it.rankGroup;
  }
  return best;
};
const storedDomain = (it) => normalizeDomain(it.domain) ?? normalizeDomain(it.url) ?? null;
const unwrappedDomain = (it) => wrappedDomain(it) ?? storedDomain(it);

/**
 * Re-read the stored results of organic checks for goto-wrapped addresses (google.com/goto?url=...). FREE: nothing is asked of Google or DataForSEO.
 * `domains`: project id → the client's own domain, so the dry run can say the client's rank before and after. Without `dryRun: false` nothing is written.
 * With it, each wrapped result's stored domain is replaced by the site it points to (the old one is kept in serp_item_goto_log); running it twice changes nothing twice.
 * `unreadable`: wrapped results whose address names no site (nothing to re-read). `rankChanges`: checks where the client's place changes.
 */
export function rereadGoto(store, { project = null, from = 0, to = Date.now(), domains = {}, dryRun = true, by = "claude", at = Date.now() } = {}) {
  const wrapped = store.wrappedResults({ project, from, to });
  const todo = [];
  let unreadable = 0;
  let already = 0;
  for (const w of wrapped) {
    const target = unwrapGoto(w.url);
    const newDomain = target ? normalizeDomain(target) : null;
    if (!newDomain) {
      unreadable++;
      continue;
    }
    if (w.domain === newDomain) {
      already++;
      continue;
    }
    todo.push({ checkId: w.check_id, pos: w.pos, url: w.url, oldDomain: w.domain ?? null, newDomain, project: w.project, keyword: w.keyword, device: w.device, checkedAt: w.checked_at });
  }
  const byCheck = new Map();
  for (const t of todo) {
    if (!byCheck.has(t.checkId)) byCheck.set(t.checkId, []);
    byCheck.get(t.checkId).push(t);
  }
  const checks = [];
  for (const [checkId, list] of byCheck) {
    const c = store.checkById(checkId, 100);
    const first = list[0];
    const want = normalizeDomain(domains[first.project] ?? "");
    const before = want && c ? bestPlace(c.items ?? [], want, storedDomain) : null;
    const after = want && c ? bestPlace(c.items ?? [], want, unwrappedDomain) : null;
    checks.push({
      checkId,
      client: first.project,
      keyword: first.keyword,
      device: first.device,
      day: day(first.checkedAt),
      resultsWrapped: list.length,
      pointsTo: [...new Set(list.map((x) => x.newDomain))].slice(0, 6),
      clientDomain: want ?? null,
      clientRankBefore: before,
      clientRankAfter: after,
      ...(want && before !== after ? { rankChanged: true } : {}),
    });
  }
  const rankChanges = checks.filter((x) => x.rankChanged);
  const out = {
    dryRun: !!dryRun,
    from: iso(from),
    to: iso(to),
    checksAffected: checks.length,
    resultsToRead: todo.length,
    alreadyRead: already,
    unreadable,
    // Results stored under a google.* domain whose address is not a goto wrapper: not read by this, listed so one can be looked at.
    googleDomainNotGoto: store.googleDomainResults({ project, from, to }).notGoto,
    clientRankChanges: rankChanges.length,
    ...(Object.keys(domains).length ? {} : { note: "No client domains were given, so ranks before and after are not shown." }),
    checks,
  };
  if (dryRun) return out;
  return { ...out, resultsChanged: store.applyWrappedDomains(todo, { by, at }) };
}
