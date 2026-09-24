// ---------------------------------------------------------------------------
// Resolving a place to a real entity, via Wikidata.
//
// Needed because the generator this replaces identified a city by slicing a URL
// slug, and a slug is not an identity: the same town became two entities, two
// different towns collided on one id, and "Fortworth" was published as the name
// of a place. A resolved QID fixes all three at once — it is stable, it is
// checkable by a human, and it carries the county and coordinates with it.
//
// KEYLESS AND UNAUTHENTICATED. Wikidata's SPARQL endpoint needs no account and
// no key, which matters because this runs inside the hosted app process where
// another credential is another thing to leak. GeoNames was considered and
// rejected: it requires a registered username, and every field wanted here —
// coordinates, containing county, Wikipedia article — is already in Wikidata.
//
// ONE QUERY PER STATE, NOT PER CITY. A client's whole service area resolves in
// a single request, because the expensive part is the round trip and a batch of
// twenty names costs the same as one. Batching by state also happens to be what
// makes the answers unambiguous.
//
// THE STATE IS THE WHOLE TRICK. Unconstrained, "Lakewood" returns 30 candidates
// and "Sheridan" 22. Constrained to the client's state, every one of them comes
// back single and correct. So a place with no known state is NOT guessed at —
// it comes back as candidates for a human to choose between.
// ---------------------------------------------------------------------------

const SPARQL = "https://query.wikidata.org/sparql";

// Wikimedia asks for a descriptive agent that identifies the tool. Requests
// without one are throttled or refused outright.
const UA = "RankLensBot/1.0 (local SEO workspace; https://github.com/ranklens)";

/** US states, and DC, which is not a state and so needs its own row. */
const STATE_QID = {
  "Alabama": "Q173", "Alaska": "Q797", "Arizona": "Q816", "Arkansas": "Q1612",
  "California": "Q99", "Colorado": "Q1261", "Connecticut": "Q779", "Delaware": "Q1393",
  "Florida": "Q812", "Georgia": "Q1428", "Hawaii": "Q782", "Idaho": "Q1221",
  "Illinois": "Q1204", "Indiana": "Q1415", "Iowa": "Q1546", "Kansas": "Q1558",
  "Kentucky": "Q1603", "Louisiana": "Q1588", "Maine": "Q724", "Maryland": "Q1391",
  "Massachusetts": "Q771", "Michigan": "Q1166", "Minnesota": "Q1527", "Mississippi": "Q1494",
  "Missouri": "Q1581", "Montana": "Q1212", "Nebraska": "Q1553", "Nevada": "Q1227",
  "New Hampshire": "Q759", "New Jersey": "Q1408", "New Mexico": "Q1522", "New York": "Q1384",
  "North Carolina": "Q1454", "North Dakota": "Q1207", "Ohio": "Q1397", "Oklahoma": "Q1649",
  "Oregon": "Q824", "Pennsylvania": "Q1400", "Rhode Island": "Q1387",
  "South Carolina": "Q1456", "South Dakota": "Q1211", "Tennessee": "Q1509", "Texas": "Q1439",
  "Utah": "Q829", "Vermont": "Q16551", "Virginia": "Q1370", "Washington": "Q1223",
  "West Virginia": "Q1371", "Wisconsin": "Q1537", "Wyoming": "Q1214",
  "District of Columbia": "Q61",
};

export function stateQid(region) {
  return STATE_QID[String(region ?? "").trim()] ?? null;
}

/** SPARQL string literal. Backslash first or it re-escapes its own escapes. */
function lit(s) {
  return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"@en';
}

async function ask(query, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(SPARQL + "?query=" + encodeURIComponent(query), {
      headers: { "user-agent": UA, accept: "application/sparql-results+json" },
      signal: ctrl.signal,
    });
    if (resp.status === 429) throw new Error("Wikidata is rate-limiting; try again shortly");
    if (!resp.ok) throw new Error(`Wikidata returned HTTP ${resp.status}`);
    const json = await resp.json();
    return json?.results?.bindings ?? [];
  } finally {
    clearTimeout(timer);
  }
}

const qidOf = (row, key) => (row?.[key]?.value ?? "").split("/").pop() || undefined;

/** "Point(-104.992 39.6469)" -> {latitude, longitude}. Longitude comes first. */
function pointOf(value) {
  const m = /^Point\(([-\d.]+)\s+([-\d.]+)\)$/.exec(String(value ?? "").trim());
  if (!m) return {};
  return { longitude: Number(m[1]), latitude: Number(m[2]) };
}

/**
 * Resolve many place names within ONE state.
 *
 * Labels are bound as language-tagged literals rather than compared with a
 * FILTER, which is the difference between an indexed lookup and a scan of every
 * label in Wikidata — the FILTER form timed the endpoint out at six names.
 */
async function resolveInState(names, qid, timeoutMs) {
  const query = `SELECT ?lbl ?item ?itemDescription ?countyLabel ?coord ?article WHERE {
  VALUES ?lbl { ${names.map(lit).join(" ")} }
  ?item rdfs:label ?lbl .
  ?item wdt:P31/wdt:P279* wd:Q486972 .
  # Two shapes, because US geography has two. An ordinary city sits in a county
  # which sits in the state; an INDEPENDENT city or consolidated city-county
  # sits directly in the state. Requiring the county hop returned "none" for
  # Denver, San Francisco, Baltimore, St. Louis and every independent city in
  # Virginia — looked up, nothing matched, when the answer was right there.
  #
  # A UNION of two bounded patterns rather than a transitive wdt:P131+ : the
  # closure is correct too, but California timed it out at 51 seconds with a
  # 502, where this answers in one.
  { ?item wdt:P131 wd:${qid} }
  UNION
  { ?item wdt:P131 ?county . ?county wdt:P131 wd:${qid} }
  OPTIONAL { ?item wdt:P625 ?coord }
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en" }
}`;
  const rows = await ask(query, timeoutMs);

  // Group by name, then by entity: a city inside several counties returns one
  // row per county, and those are the same place, not competing answers.
  const byName = new Map();
  for (const r of rows) {
    const name = r.lbl?.value;
    const q = qidOf(r, "item");
    if (!name || !q) continue;
    if (!byName.has(name)) byName.set(name, new Map());
    const ents = byName.get(name);
    const e = ents.get(q) ?? {
      qid: q,
      counties: [],
      // So a human choosing between a town and the village inside it sees
      // "town in Monroe County" rather than two bare Q-numbers.
      description: r.itemDescription?.value,
      wikipedia: r.article?.value,
      ...pointOf(r.coord?.value),
    };
    const county = r.countyLabel?.value;
    if (county && !e.counties.includes(county)) e.counties.push(county);
    ents.set(q, e);
  }
  return byName;
}

/** Candidates for a name with no state, so a human can choose. Never auto-picked. */
async function candidatesFor(name, timeoutMs) {
  const query = `SELECT ?item ?itemDescription ?coord ?article WHERE {
  ?item rdfs:label ${lit(name)} .
  ?item wdt:P31/wdt:P279* wd:Q486972 .
  OPTIONAL { ?item wdt:P625 ?coord }
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en" }
} LIMIT 25`;
  const rows = await ask(query, timeoutMs);
  const seen = new Map();
  for (const r of rows) {
    const q = qidOf(r, "item");
    if (!q || seen.has(q)) continue;
    seen.set(q, {
      qid: q,
      label: name,
      description: r.itemDescription?.value,
      wikipedia: r.article?.value,
      ...pointOf(r.coord?.value),
    });
  }
  return [...seen.values()];
}

/**
 * Resolve a batch of places.
 *
 * items: [{ id, name, region }]. Results carry a `status` saying what happened,
 * because "resolved", "several possibilities" and "nothing matched" call for
 * three different things from the operator and must not arrive as one shrug.
 */
export async function resolvePlaces(items, settings = {}, onResult) {
  const timeoutMs = Math.min(Math.max(Number(settings.timeoutMs) || 30000, 5000), 120000);
  const emit = (r) => { if (onResult) onResult(r); };

  // Grouped by state so each state costs one request.
  const byRegion = new Map();
  const stateless = [];
  for (const it of items) {
    if (!it || !it.name) continue;
    const qid = stateQid(it.region);
    if (!qid) { stateless.push(it); continue; }
    if (!byRegion.has(qid)) byRegion.set(qid, []);
    byRegion.get(qid).push(it);
  }

  for (const [qid, group] of byRegion) {
    if (settings.signal?.aborted) return;
    let byName;
    try {
      byName = await resolveInState([...new Set(group.map((g) => g.name))], qid, timeoutMs);
    } catch (e) {
      for (const it of group) emit({ id: it.id, status: "error", error: String(e?.message || e) });
      continue;
    }
    for (const it of group) {
      const ents = byName.get(it.name);
      if (!ents || ents.size === 0) { emit({ id: it.id, status: "none" }); continue; }
      if (ents.size > 1) {
        emit({
          id: it.id,
          status: "ambiguous",
          candidates: [...ents.values()].map((e) => ({
            ...e,
            label: it.name,
            // The same single-county rule as a resolved place, so picking a
            // candidate stores its county instead of silently dropping it.
            containedIn: e.counties.length === 1 ? e.counties[0] : undefined,
          })),
        });
        continue;
      }
      const e = [...ents.values()][0];
      emit({
        id: it.id,
        status: "resolved",
        qid: e.qid,
        // Only when it is the single answer. A city spanning three counties has
        // no one containing county, and naming one of them would be a claim
        // nobody made — the state above it is still true and is the fallback.
        containedIn: e.counties.length === 1 ? e.counties[0] : undefined,
        counties: e.counties,
        latitude: e.latitude,
        longitude: e.longitude,
        wikipedia: e.wikipedia,
      });
    }
  }

  // No state: never guessed. Ask, and hand back the options.
  for (const it of stateless) {
    if (settings.signal?.aborted) return;
    try {
      const candidates = await candidatesFor(it.name, timeoutMs);
      // Even ONE worldwide match is a candidate, not an answer. Without a state
      // the single hit for "Springfield" is simply whichever one Wikidata has
      // labelled exactly that — the header's rule, never guess, applies to it too.
      if (candidates.length === 0) emit({ id: it.id, status: "none" });
      else emit({ id: it.id, status: "ambiguous", candidates });
    } catch (e) {
      emit({ id: it.id, status: "error", error: String(e?.message || e) });
    }
  }
}

export const __test = { lit, pointOf, stateQid };
