// "Out of area" by distance (FIX 23): is a Google result a shop from somewhere else? Read the place a result names (title and address: "Dallas, TX",
// "Los Angeles California", "in Plano", /locations/dallas-tx/) against the offline US places database (server/data/places.sqlite) and measure the miles from
// the client's shop pin. NOT by state name: metro neighbours across a state line are local (Vancouver WA / Portland OR, Pennsauken NJ / Philadelphia PA).
// No network, no geocoder. Pure of the clock; the places database is read-only.
import { fileURLToPath } from "node:url";
import { ABBR_TO_NAME } from "../src/lib/serp/suspect.ts";
import { distanceKm } from "../src/lib/serp/point.ts";
import { openPlacesStore } from "./placesStore.mjs";

export const OUT_OF_AREA_MILES = 60;
const KM_TO_MI = 0.621371;

const STATE_NAME_TO_ABBR = Object.fromEntries([["DC", "District of Columbia"], ...Object.entries(ABBR_TO_NAME)].map(([a, n]) => [n.toLowerCase(), a]));
const ABBRS = Object.values(STATE_NAME_TO_ABBR);
const NAMES_BY_LENGTH = Object.keys(STATE_NAME_TO_ABBR).sort((a, b) => b.length - a.length);
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean).join(" ");
const miles = (a, b) => distanceKm({ lat: a.lat, lng: a.lon ?? a.lng }, { lat: b.lat, lng: b.lon ?? b.lng }) * KM_TO_MI;

/** A reader of the places database: find(name, "TX") → the most populous match in that state; anywhere(name) → every match in any state. */
export async function openPlaceLookup(file = process.env.RANKLENS_PLACES_FILE || fileURLToPath(new URL("./data/places.sqlite", import.meta.url))) {
  const s = await openPlacesStore(file);
  if (!s.ok) return s;
  const cache = new Map();
  const rows = (n, states) => {
    const k = `${n}|${states.join(",")}`;
    if (!cache.has(k)) cache.set(k, s.search(n, states));
    return cache.get(k);
  };
  const variants = (n) => [n, n.replace(/\bsaint\b/g, "st"), n.replace(/\bmount\b/g, "mt"), n.replace(/\bfort\b/g, "ft")].filter((v, i, a) => a.indexOf(v) === i);
  const top = (list) => list.filter((r) => r.lat != null && r.lon != null).sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0] ?? null;
  return {
    ok: true,
    find: (name, st) => {
      for (const v of variants(norm(name))) {
        const r = top(rows(v, [st]));
        if (r) return r;
      }
      return null;
    },
    anywhere: (name) => {
      for (const v of variants(norm(name))) {
        const r = rows(v, ABBRS).filter((x) => x.lat != null && x.lon != null);
        if (r.length) return r;
      }
      return [];
    },
    close: s.close,
  };
}

const STATE_TOKEN = new RegExp(`(?:,\\s*|\\s+)(${ABBRS.join("|")}|${NAMES_BY_LENGTH.map((n) => n.replace(/\s+/g, "\\s+")).join("|")})(?![A-Za-z])`, "gi");
const stateOfToken = (t) => (t.length === 2 ? t : STATE_NAME_TO_ABBR[t.toLowerCase().replace(/\s+/g, " ")]);
/** The last 1 to 4 words of a text segment, longest first: the possible city names before a state ("Elite Wraps Dallas" → "Elite Wraps Dallas", "Wraps Dallas", "Dallas"). */
function tails(text) {
  const seg = text.split(/\s[|\-–—:]\s|[|–—:()[\]]/).pop() ?? "";
  const words = seg.trim().split(/\s+/).filter(Boolean).slice(-4);
  return words.map((_, i) => words.slice(i).join(" ")).filter((t) => /[A-Za-z]/.test(t));
}
function inTitle(title, lookup) {
  const placed = [];
  const states = new Set();
  for (const m of title.matchAll(STATE_TOKEN)) {
    const tok = m[1];
    // A bare two-letter abbreviation counts only in capitals ("Dallas TX"; " in", " or", " me" are words), and a full state name in any case.
    if (tok.length === 2 && tok !== tok.toUpperCase()) continue;
    const st = stateOfToken(tok.length === 2 ? tok : tok);
    if (!st) continue;
    states.add(st);
    let hit = null;
    for (const t of tails(title.slice(0, m.index))) {
      hit = lookup.find(t, st);
      if (hit) break;
    }
    if (hit) placed.push(hit);
  }
  return { placed, states };
}
function inPhrase(title, lookup) {
  const placed = [];
  for (const m of title.matchAll(/\b(?:in|near|serving|of)\s+([A-Z][\w.'’]*(?:\s+[A-Z][\w.'’]*){0,3})/g)) {
    const words = m[1].split(/\s+/);
    for (let n = words.length; n >= 1; n--) {
      const cand = words.slice(0, n).join(" ");
      if (STATE_NAME_TO_ABBR[norm(cand)]) break; // "in Texas": a state, read as one (inTitle), not as a small town of that name
      const rows = lookup.anywhere(cand).filter((r) => (r.population ?? 0) >= 500);
      if (rows.length) {
        placed.push(...rows);
        break;
      }
    }
  }
  return placed;
}
function inPath(url, lookup) {
  const placed = [];
  const states = new Set();
  let path = "";
  try {
    path = decodeURIComponent(String(url).replace(/^https?:\/\/[^/]+/, "")).toLowerCase();
  } catch {
    return { placed, states };
  }
  for (const seg of path.split(/[/?#]/)) {
    for (const m of seg.matchAll(/([a-z0-9]+(?:-[a-z0-9]+){0,3})-([a-z]{2}|[a-z]+(?:-[a-z]+)?)(?=-|$)/g)) {
      const st = m[2].length === 2 ? m[2].toUpperCase() : STATE_NAME_TO_ABBR[m[2].replace(/-/g, " ")];
      if (!st || !ABBRS.includes(st)) continue;
      const w = m[1].split("-");
      for (let i = 0; i < w.length; i++) {
        const hit = lookup.find(w.slice(i).join(" "), st);
        if (hit) {
          placed.push(hit);
          break;
        }
      }
      states.add(st);
    }
  }
  return { placed, states };
}

/**
 * What place does one result name? { kind: "placed", place, miles } (the NEAREST to the pin when a result names several), { kind: "state", states } (only a state, or a
 * city we cannot find), or { kind: "none" } (names no place at all: an ordinary business title). `pin`: { lat, lng }.
 */
export function placeOfResult(item, pin, lookup) {
  const title = String(item.title ?? "");
  const a = inTitle(title, lookup);
  let placed = a.placed;
  const states = a.states;
  if (!placed.length) {
    const b = inPhrase(title, lookup);
    // "in Portland" with no state: any state's Portland; the one nearest the pin is the one a local searcher means (so a stray namesake never makes a result look far).
    if (b.length) placed = [b.sort((x, y) => miles(pin, x) - miles(pin, y))[0]];
  }
  if (!placed.length) {
    const c = inPath(item.url ?? "", lookup);
    placed = c.placed;
    for (const s of c.states) states.add(s);
  }
  if (placed.length) {
    const nearest = placed.map((p) => ({ p, mi: miles(pin, p) })).sort((x, y) => x.mi - y.mi)[0];
    return { kind: "placed", place: { name: nearest.p.name, state: nearest.p.state }, miles: nearest.mi };
  }
  return states.size ? { kind: "state", states: [...states] } : { kind: "none" };
}

const fmtMi = (n) => Math.round(n).toLocaleString("en-US");

/**
 * Judge one check's top 10 organic results from the shop pin. `homeState`: the state abbreviation of where the check was run (a result naming only THAT state is
 * ordinary, not unclear). Returns { out, of, unclear, farthest, typical, placed } where out = results whose named place is more than OUT_OF_AREA_MILES from the pin.
 */
export function outOfAreaOf(items, pin, lookup, { homeState = null, limit = OUT_OF_AREA_MILES } = {}) {
  const top = items.filter((i) => i.type === "organic" && i.rankGroup != null && i.rankGroup <= 10);
  const placed = [];
  let out = 0;
  let unclear = 0;
  for (const it of top) {
    const r = placeOfResult(it, pin, lookup);
    if (r.kind === "placed") {
      const far = r.miles > limit;
      if (far) out++;
      placed.push({ rank: it.rankGroup, place: `${r.place.name} ${r.place.state}`, miles: Math.round(r.miles), out: far });
    } else if (r.kind === "state" && !(homeState && r.states.length === 1 && r.states[0] === homeState)) unclear++;
  }
  const far = placed.filter((p) => p.out).sort((a, b) => b.miles - a.miles);
  const mid = far[Math.floor(far.length / 2)];
  const distinct = [...new Map(far.map((p) => [p.place, { ...p, n: far.filter((q) => q.place === p.place).length }])).values()];
  return { out, of: top.length, unclear, placed, farthest: distinct.slice(0, 3).map((p) => `${p.place} ${fmtMi(p.miles)} mi${p.n > 1 ? ` x${p.n}` : ""}`).join(", "), typical: mid ? `${mid.place} ${fmtMi(mid.miles)} mi` : null };
}

/** Where the check was run, as a state abbreviation, from a DataForSEO location name ("Naples,Florida,United States" → "FL"). */
export function stateAbbrOf(locationName) {
  for (const p of String(locationName ?? "").split(",").map((x) => x.trim().toLowerCase())) if (STATE_NAME_TO_ABBR[p]) return STATE_NAME_TO_ABBR[p];
  return null;
}
