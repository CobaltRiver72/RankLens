// ---------------------------------------------------------------------------
// qualify_keywords' rule and its verdict (docs/ONBOARDING-PLAN.md Part 2 #3): which filed keywords earn tracking.
//
// The rule is what Kalraj applied by hand to Precision's city keywords: a live check, deep enough to answer, on each device from the
// keyword's own place; track the keyword when it is found in the top N on EITHER device (default 50), and check it every two weeks.
// A keyword that fails stays filed: nothing is deleted and nothing is tracked.
//
// Pure: the server's job engine, the MCP tool and the tests load it.
// ---------------------------------------------------------------------------

export const QUALIFY_CADENCES = ["daily", "weekly", "biweekly", "monthly"] as const;
export type QualifyCadence = (typeof QUALIFY_CADENCES)[number];

export interface QualifyRule {
  /** Found at this place or better counts as found (10-100). */
  topN: number;
  /** "either": found on any device checked; "all": found on every device checked. */
  devices: "either" | "all";
  /** How often a passing keyword is checked once tracked. */
  cadence: QualifyCadence;
  /** True: being in the local pack (the Businesses box) also passes, wherever the organic result is. */
  mapPackPasses: boolean;
}

export const DEFAULT_QUALIFY_RULE: QualifyRule = { topN: 50, devices: "either", cadence: "biweekly", mapPackPasses: false };

const CADENCE_WORDS: Record<QualifyCadence, string> = { daily: "every day", weekly: "every week", biweekly: "every 2 weeks", monthly: "every month" };

export function normalizeRule(input: Partial<QualifyRule> | null | undefined): QualifyRule {
  const topN = input?.topN == null ? DEFAULT_QUALIFY_RULE.topN : Math.round(Number(input.topN));
  if (!Number.isFinite(topN) || topN < 1 || topN > 100) throw new Error("rule.topN must be 1 to 100");
  const devices = input?.devices ?? DEFAULT_QUALIFY_RULE.devices;
  if (devices !== "either" && devices !== "all") throw new Error('rule.devices must be "either" or "all"');
  const cadence = input?.cadence ?? DEFAULT_QUALIFY_RULE.cadence;
  if (!(QUALIFY_CADENCES as readonly string[]).includes(cadence)) throw new Error(`rule.cadence must be one of ${QUALIFY_CADENCES.join(", ")}`);
  return { topN, devices, cadence, mapPackPasses: !!input?.mapPackPasses };
}

export const ruleText = (r: QualifyRule): string =>
  `track a keyword if it is found in the top ${r.topN} ${r.devices === "either" ? "on either device" : "on every device checked"}${r.mapPackPasses ? " (or in the local pack)" : ""}, then check it ${CADENCE_WORDS[r.cadence]}`;

/** One answered (or reused, or failed) check of one keyword on one device. */
export interface QualifyCell {
  keyword: string;
  location: string;
  device: "desktop" | "mobile";
  status: "answered" | "reused" | "failed" | "pending";
  position?: number | null;
  page?: string | null;
  /** "#2", "not in pack", "no pack". */
  mapPack?: string;
  inPack?: boolean;
  depth?: number;
  error?: string;
}

export interface QualifyVerdict {
  keyword: string;
  location: string;
  /** null = not decided yet (a check still pending) or none could be read. */
  pass: boolean | null;
  reason: string;
  cells: QualifyCell[];
}

const key = (k: string, loc: string) => `${k.trim().toLowerCase()}|${loc.trim().toLowerCase()}`;

/** A keyword's verdict from its cells: the rule applied to what came back. A failed check is never read as "not found". */
export function judgeKeyword(cells: readonly QualifyCell[], rule: QualifyRule): QualifyVerdict {
  const head = cells[0];
  const read = cells.filter((c) => c.status === "answered" || c.status === "reused");
  const pending = cells.filter((c) => c.status === "pending").length;
  const failed = cells.filter((c) => c.status === "failed");
  const found = (c: QualifyCell) => (c.position != null && c.position <= rule.topN) || (rule.mapPackPasses && !!c.inPack);
  const where = (c: QualifyCell) => (c.position != null ? `#${c.position} on ${c.device === "mobile" ? "a phone" : "a computer"}` : `not found on ${c.device === "mobile" ? "a phone" : "a computer"}`);
  let pass: boolean | null = null;
  let reason: string;
  if (rule.devices === "either") {
    const hit = read.find(found);
    if (hit) {
      pass = true;
      reason = hit.position != null && hit.position <= rule.topN ? `found ${where(hit)}` : `in the local pack (${where(hit)})`;
    } else if (pending) reason = `waiting for ${pending} more check${pending === 1 ? "" : "s"}`;
    else if (!read.length) reason = failed.length ? `the check failed: ${failed[0].error ?? "no answer"}` : "no check";
    else {
      pass = failed.length ? null : false;
      reason = failed.length ? `not found where it was read (${read.map(where).join(", ")}), but ${failed.length} check${failed.length === 1 ? "" : "s"} failed: not judged` : `not in the top ${rule.topN} (${read.map(where).join(", ")})`;
    }
  } else {
    const miss = read.find((c) => !found(c));
    if (miss) {
      pass = false;
      reason = `not in the top ${rule.topN}: ${where(miss)}`;
    } else if (pending) reason = `waiting for ${pending} more check${pending === 1 ? "" : "s"}`;
    else if (failed.length || !read.length) reason = `${failed.length || "no"} check${failed.length === 1 ? "" : "s"} failed: not judged`;
    else {
      pass = true;
      reason = `in the top ${rule.topN} on every device (${read.map(where).join(", ")})`;
    }
  }
  return { keyword: head?.keyword ?? "", location: head?.location ?? "", pass, reason, cells: [...cells] };
}

/** Every keyword's verdict, in the order the keywords first appear. */
export function judgeAll(cells: readonly QualifyCell[], rule: QualifyRule): QualifyVerdict[] {
  const by = new Map<string, QualifyCell[]>();
  for (const c of cells) {
    const k = key(c.keyword, c.location);
    const list = by.get(k) ?? [];
    list.push(c);
    by.set(k, list);
  }
  return [...by.values()].map((list) => judgeKeyword(list, rule));
}
