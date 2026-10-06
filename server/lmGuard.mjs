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

import { AGENCY_RE, DISAVOW_RE, readable } from "../src/lib/placement/guards.ts";

export const WITHHELD = "[withheld: this text breaks a RankLens rule and is not shown]";

const folded = (s) => readable(s).normalize("NFKC");

/** The code of the rule a text breaks, or null. */
export function ruleBroken(text) {
  const t = String(text ?? "");
  if (!t) return null;
  const variants = [t, folded(t), folded(t).replace(/[​-‏⁠﻿]/g, "")];
  let decoded = null;
  try {
    decoded = decodeURIComponent(t);
  } catch {
    /* not percent-encoded */
  }
  if (decoded && decoded !== t) variants.push(decoded, folded(decoded));
  for (const v of variants) {
    if (AGENCY_RE.test(v)) return "agency-name";
    if (DISAVOW_RE.test(v)) return "disavow";
  }
  return null;
}

/**
 * A copy of the payload with every offending text replaced, and the list of what was withheld ({ path, code }).
 * Walks every string in the payload (reasons, suggestions, changes, factor notes, entity names, evidence).
 */
export function guardPayload(payload) {
  const withheld = [];
  const walk = (v, path) => {
    if (typeof v === "string") {
      const code = ruleBroken(v);
      if (code) {
        withheld.push({ path, code });
        return WITHHELD;
      }
      return v;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`));
    if (v && typeof v === "object") {
      // Object KEYS are displayed too (factor names): a key that breaks a rule is renamed, and its value still guarded.
      const out = {};
      let n = 0;
      for (const [k, x] of Object.entries(v)) {
        const code = ruleBroken(k);
        if (code) withheld.push({ path: `${path}{key}`, code });
        let name = code ? `withheld-${++n}` : k;
        while (name in out) name += "_";
        out[name] = walk(x, path ? `${path}.${name}` : name);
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
