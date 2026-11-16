// Stored Google checks, FIX 21: the data the report engine cannot repair by itself. Nothing here posts a task, calls a provider or spends: every function
// reads the market store, and the writes only set a flag (a check set aside, kept) or re-read a stored result's domain (the old one kept in a log).
//
//   findBrokenChecks(store, { project?, from, to })       the broken checks of a range: Google reported 0 results and most of the results are other states' shops
//   setBrokenAside(store, found, { by, at })              set those aside (asideBy "auto"), each with its reason; running it twice sets nothing twice
//   rereadGoto(store, { project?, from, to, domains, dryRun })   results wrapped as google.com/goto?url=... re-read as the site they point to; the client's rank before and after
//
// Pure of the network and the clock (`now` is passed): the unit tests build a store in memory.
import { locationState, zeroResultsVerdict } from "../src/lib/serp/suspect.ts";
import { unwrapGoto, wrappedDomain } from "../src/lib/serp/goto.ts";
import { normalizeDomain } from "../src/lib/projectDomain.ts";

const iso = (ms) => new Date(ms).toISOString();
const day = (ms) => iso(ms).slice(0, 10);
const rowOf = (c, extra = {}) => ({ checkId: c.id, client: c.project, keyword: c.keyword, device: c.device, location: c.location, day: day(c.checkedAt), checkedAt: iso(c.checkedAt), ...extra });

/**
 * The checks the broken-check rule would set aside in a time range (any client when `project` is null): Google reported 0 results for the search and most
 * of the results it did list name another state (src/lib/serp/suspect.ts zeroResultsVerdict). Each is judged on its own, so a streak of days is all found.
 * `heldBack`: checks with 0 results Google reported whose results do not say they are from elsewhere: not set aside, listed for a person to judge.
 * Already set aside (by anyone) or flagged suspect checks are not listed again, so a second run finds only what is new.
 */
export function findBrokenChecks(store, { project = null, from = 0, to = Date.now(), kind = "organic" } = {}) {
  const checks = store.checksToJudge({ project, from, to, kind, items: 100 });
  const found = [];
  const heldBack = [];
  // A check whose location name carries no state (a ZIP, a pin) belongs to the state the client's other checks are in (the most common one).
  const homeOf = new Map();
  const homeState = (p) => {
    if (!homeOf.has(p)) {
      const count = new Map();
      for (const r of store.db.prepare("SELECT location, COUNT(*) AS n FROM serp_check WHERE project = ? GROUP BY location").all(String(p))) {
        const st = locationState(r.location);
        if (st) count.set(st, (count.get(st) ?? 0) + Number(r.n));
      }
      homeOf.set(p, [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null);
    }
    return homeOf.get(p);
  };
  for (const c of checks) {
    const v = zeroResultsVerdict({ resultsCount: c.resultsCount ?? null, locationName: c.location, homeState: homeState(c.project), items: c.items ?? [] });
    if (!v) continue;
    if ("broken" in v) found.push(rowOf(c, { why: v.broken, resultsCount: 0 }));
    else heldBack.push(rowOf(c, { why: v.heldBack, resultsCount: 0, heldBack: true }));
  }
  const byClient = {};
  for (const f of found) byClient[f.client] = (byClient[f.client] ?? 0) + 1;
  return { scanned: checks.length, from: iso(from), to: iso(to), found, heldBack, byClient };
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
