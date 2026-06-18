// Minimal port of RankLens's engine so the MCP returns the same signals as the app.

const CURVE = {
  1: 0.285, 2: 0.155, 3: 0.1, 4: 0.073, 5: 0.053, 6: 0.04, 7: 0.033, 8: 0.028, 9: 0.024, 10: 0.021,
  11: 0.018, 12: 0.016, 13: 0.014, 14: 0.012, 15: 0.011, 16: 0.01, 17: 0.009, 18: 0.0085, 19: 0.008, 20: 0.0075,
};

export function expectedCtr(position) {
  if (!Number.isFinite(position) || position <= 1) return CURVE[1];
  if (position >= 20) return Math.max(0.002, CURVE[20] * (20 / position));
  const lo = Math.floor(position);
  const hi = Math.min(20, lo + 1);
  return CURVE[lo] + (CURVE[hi] - CURVE[lo]) * (position - lo);
}

export function targetPosition(position) {
  if (position <= 3) return 1;
  if (position <= 10) return 3;
  if (position <= 20) return 8;
  return 12;
}

export function computeOpp(m) {
  const exp = expectedCtr(m.position);
  const ctrGap = exp - m.ctr;
  const target = targetPosition(m.position);
  const uplift = Math.max(0, expectedCtr(target) - m.ctr);
  const opportunityScore = Math.min(m.impressions * expectedCtr(target), m.impressions * uplift);
  const striking = m.position >= 3.5 && m.position <= 15 && m.impressions >= 50;
  return { expectedCtr: exp, ctrGap, targetPos: target, opportunityScore: Math.round(opportunityScore), striking };
}

const norm = (s) => String(s ?? "").toLowerCase().trim().replace(/\s+/g, " ");

export function scoreMatch(query, candidate) {
  const q = norm(query);
  if (!q) return 1;
  const c = norm(candidate);
  if (!c) return 0;
  if (c === q) return 1000;
  if (c.startsWith(q)) return 900;
  const idx = c.indexOf(q);
  if (idx >= 0) return 800 - Math.min(100, idx);
  const qTokens = q.split(" ").filter(Boolean);
  const cTokens = new Set(c.split(" ").filter(Boolean));
  let hit = 0;
  for (const t of qTokens) if (cTokens.has(t)) hit++;
  return qTokens.length ? (hit / qTokens.length) * 500 : 0;
}

export function makeExcluder(project) {
  const patterns = (project?.excludedPatterns ?? []).map((p) => p.toLowerCase());
  const pages = new Set((project?.excludedPages ?? []).map((u) => u.toLowerCase()));
  return (url) => {
    const u = String(url).toLowerCase();
    return pages.has(u) || patterns.some((p) => p && u.includes(p));
  };
}
