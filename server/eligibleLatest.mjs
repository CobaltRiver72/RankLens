import { eligibleCheck } from "../src/lib/rank/checkEligibility.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
/** Filter before choosing a winner. Exploratory checks remain in history, including those saved under the usual city label. */
export function eligibleLatest(store, project, tracked, { items = 100, kind = "organic", includeSetAside = false } = {}) {
  const rows = store.latest(project.id, { items, kind, includeSetAside });
  // A check set aside (src/lib/serp/aside.ts) is not eligible, unless the caller asked to see set-aside checks (includeSetAside).
  const seen = (c) => (includeSetAside && c && c.asideAt != null ? { ...c, asideAt: null } : c);
  const eligibleChecks = (list, pr, tr) => list.filter((c) => eligibleCheck(seen(c), pr, tr));
  const good = eligibleChecks(rows, project, tracked);
  const retry = new Set(rows.filter((c) => !eligibleCheck(seen(c), project, tracked) || (c.previous && !eligibleCheck(seen(c.previous), project, tracked))).map((c) => rosterKey(c.keyword)));
  const recovered = new Map();
  for (const keyword of retry) {
    if (!tracked.some((k) => k.status !== "retired" && rosterKey(k.query) === keyword)) continue;
    const history = eligibleChecks(store.history(project.id, keyword, { from: 0, items, kind, limit: 10000, includeSetAside }), project, tracked).sort((a, b) => a.checkedAt - b.checkedAt);
    for (const c of history) {
      const key = `${keyword}|${c.device ?? "desktop"}`;
      const previous = recovered.get(key);
      recovered.set(key, { ...c, previous: previous ? { ...previous, previous: undefined } : null });
    }
  }
  const out = new Map();
  for (const c of [...good, ...recovered.values()]) {
    const key = `${rosterKey(c.keyword)}|${c.device ?? "desktop"}`;
    if (!out.has(key) || out.get(key).checkedAt <= c.checkedAt) out.set(key, c);
  }
  return [...out.values()].sort((a, b) => a.keyword.localeCompare(b.keyword));
}
