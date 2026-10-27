// ---------------------------------------------------------------------------
// What may be shown of a LinkMap result (docs/LINKMAP-API-CONTRACT.md §6).
//
// A result is stored exactly as LinkMap posted it (an audit trail), but every piece of text in it that RankLens DISPLAYS, in the
// app and through the MCP, first passes the same hard rules as everything else RankLens writes (src/lib/placement/guards.ts,
// the rules server/vaultGuards.mjs enforces on every vault write): the agency's name never appears, and nothing mentions a
// disavow. The check reads the text the way a browser would (tags dropped, hidden characters and look-alikes folded), so
// "Shop<b></b>Positioner" does not slip through. A text that breaks a rule is replaced, whole, by a notice, and the result
// says what was withheld.
// ---------------------------------------------------------------------------

import { ruleBrokenBy } from "../src/lib/placement/guards.ts";

export const WITHHELD = "[withheld: this text breaks a RankLens rule and is not shown]";

/** The code of the rule a text breaks, or null (the rule is shared with Decisions: src/lib/placement/guards.ts). */
export const ruleBroken = ruleBrokenBy;

/**
 * A copy of the payload with every offending text replaced, and the list of what was withheld ({ path, code }).
 * Walks every string in the payload (reasons, suggestions, changes, factor notes, entity names, evidence).
 */
export function guardPayload(payload) {
  const withheld = [];
  // A result stored before the depth cap (lmQueue.checkPayload) may nest deeper than a call stack allows: past MAX_DEPTH the rest is withheld, not walked.
  const MAX_DEPTH = 64;
  const walk = (v, path, depth = 0) => {
    if (depth > MAX_DEPTH && v && typeof v === "object") {
      withheld.push({ path, code: "too-deep" });
      return WITHHELD;
    }
    if (typeof v === "string") {
      const code = ruleBroken(v);
      if (code) {
        withheld.push({ path, code });
        return WITHHELD;
      }
      return v;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`, depth + 1));
    if (v && typeof v === "object") {
      // Object KEYS are displayed too (factor names): a key that breaks a rule is renamed, and its value still guarded.
      const out = {};
      let n = 0;
      for (const [k, x] of Object.entries(v)) {
        const code = ruleBroken(k);
        if (code) withheld.push({ path: `${path}{key}`, code });
        let name = code ? `withheld-${++n}` : k;
        while (name in out) name += "_";
        out[name] = walk(x, path ? `${path}.${name}` : name, depth + 1);
      }
      return out;
    }
    return v;
  };
  return { payload: walk(payload, ""), withheld };
}

/** A text the user may see: the text, or the notice when it breaks a rule. */
export const shown = (text) => (text != null && ruleBroken(text) ? WITHHELD : text);

/** A stored result with its payload (keys and values), its version text guarded; `withheld` is added only when something was. */
export function guardResult(r) {
  if (!r) return r;
  const g = guardPayload(r.payload);
  const versionBroken = r.linkmapVersion != null && ruleBroken(r.linkmapVersion);
  if (versionBroken) g.withheld.push({ path: "linkmapVersion", code: versionBroken });
  return { ...r, payload: g.payload, linkmapVersion: versionBroken ? WITHHELD : r.linkmapVersion, ...(g.withheld.length ? { withheld: g.withheld } : {}) };
}

/** A job with the text LinkMap supplied (its error, its worker's name) guarded. */
export function guardJob(j) {
  if (!j) return j;
  return { ...j, error: shown(j.error), worker: shown(j.worker) };
}
