// FIX 21 item 1: a report's month is cut in the CLIENT's own time zone, not in UTC. A map check run at 8 pm in Florida on 31 Oct is 1 Nov in UTC; cut in UTC it fell out of
// October (Reflections lost 8 map readings, SoFlo's ceramic coating map #1 showed blank). One helper cuts every month and names every printed day, so the readings, the printed
// "checked 29 Oct" and the gate agree. No dependency (Hostinger takes root deps only) and no live write: the zone is worked out from what the client already has.
//
// Where the zone comes from, in order: the client's Google Analytics property (its own time zone) -> the state or province in the shop pin's address -> the state or province most of
// its tracked searches are checked in -> America/Los_Angeles (the owner's zone, and what every report used for printed days before).

export const DEFAULT_ZONE = "America/Los_Angeles";

type Zone = string;
const E = "America/New_York", C = "America/Chicago", M = "America/Denver", P = "America/Los_Angeles";
/** A state or province -> the zone most of it lives in. (A state split between two zones takes the larger share: a shop on the other side is off by an hour on 31 Oct evenings only.) */
const STATES: Record<string, [abbr: string, zone: Zone]> = {
  alabama: ["AL", C], alaska: ["AK", "America/Anchorage"], arizona: ["AZ", "America/Phoenix"], arkansas: ["AR", C], california: ["CA", P], colorado: ["CO", M], connecticut: ["CT", E],
  delaware: ["DE", E], "district of columbia": ["DC", E], florida: ["FL", E], georgia: ["GA", E], hawaii: ["HI", "Pacific/Honolulu"], idaho: ["ID", M], illinois: ["IL", C], indiana: ["IN", E],
  iowa: ["IA", C], kansas: ["KS", C], kentucky: ["KY", E], louisiana: ["LA", C], maine: ["ME", E], maryland: ["MD", E], massachusetts: ["MA", E], michigan: ["MI", E], minnesota: ["MN", C],
  mississippi: ["MS", C], missouri: ["MO", C], montana: ["MT", M], nebraska: ["NE", C], nevada: ["NV", P], "new hampshire": ["NH", E], "new jersey": ["NJ", E], "new mexico": ["NM", M],
  "new york": ["NY", E], "north carolina": ["NC", E], "north dakota": ["ND", C], ohio: ["OH", E], oklahoma: ["OK", C], oregon: ["OR", P], pennsylvania: ["PA", E], "rhode island": ["RI", E],
  "south carolina": ["SC", E], "south dakota": ["SD", C], tennessee: ["TN", C], texas: ["TX", C], utah: ["UT", M], vermont: ["VT", E], virginia: ["VA", E], washington: ["WA", P],
  "west virginia": ["WV", E], wisconsin: ["WI", C], wyoming: ["WY", M],
  "british columbia": ["BC", "America/Vancouver"], alberta: ["AB", "America/Edmonton"], saskatchewan: ["SK", "America/Regina"], manitoba: ["MB", "America/Winnipeg"], ontario: ["ON", "America/Toronto"],
  quebec: ["QC", "America/Toronto"], "nova scotia": ["NS", "America/Halifax"], "new brunswick": ["NB", "America/Moncton"],
};
const BY_ABBR = new Map(Object.values(STATES).map(([a, z]) => [a, z]));

/** The zone of the state or province a place text names ("Tacoma,Washington,United States", "12 Main St, Miami, FL 33101, USA"), or null. */
export function zoneOfPlace(text: string | null | undefined): Zone | null {
  const t = String(text ?? "");
  if (!t.trim()) return null;
  const low = t.toLowerCase();
  // the longest state name first, so "west virginia" is never read as "virginia" and "new york" never as "york"
  for (const name of Object.keys(STATES).sort((a, b) => b.length - a.length)) if (new RegExp(`(^|[^a-z])${name}([^a-z]|$)`).test(low)) return STATES[name][1];
  const abbr = /,\s*([A-Z]{2})(?:\s+[A-Z]?\d[\dA-Z -]*)?(?:,|$)/.exec(t);
  return abbr ? BY_ABBR.get(abbr[1]) ?? null : null;
}

export interface ClientZoneInput {
  ga4?: { timeZone?: string | null } | null;
  homePoint?: { address?: string | null } | null;
  /** The locations the client's tracked searches are checked in ("Tacoma,Washington,United States"). */
  locations?: readonly (string | null | undefined)[];
}
/** A zone Intl knows. */
export const validZone = (z: unknown): z is string => {
  if (typeof z !== "string" || !z) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return true; } catch { return false; }
};
/** The client's zone and where it came from ("analytics" | "pin address" | "tracked searches" | "default"). */
export function clientZone(c: ClientZoneInput | null | undefined): { zone: Zone; source: "analytics" | "pin address" | "tracked searches" | "default" } {
  if (validZone(c?.ga4?.timeZone)) return { zone: c!.ga4!.timeZone!, source: "analytics" };
  const pin = zoneOfPlace(c?.homePoint?.address);
  if (pin) return { zone: pin, source: "pin address" };
  const count = new Map<Zone, number>();
  for (const l of c?.locations ?? []) { const z = zoneOfPlace(l); if (z) count.set(z, (count.get(z) ?? 0) + 1); }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? { zone: top[0], source: "tracked searches" } : { zone: DEFAULT_ZONE, source: "default" };
}

const parts = (ms: number, zone: Zone) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
};
/** The local calendar day of a time ("2026-10-31"), in the zone. No zone: the UTC day (what every cut did before). */
export const dayIn = (ms: number, zone?: Zone | null): string => {
  if (!zone) return new Date(ms).toISOString().slice(0, 10);
  const p = parts(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
};
export const monthIn = (ms: number, zone?: Zone | null): string => dayIn(ms, zone).slice(0, 7);

/** The first instant of a local day (the zone's midnight), found by the zone's own clock so a clock change inside the day or month cannot shift it. */
const startOfDay = (day: string, zone: Zone): number => {
  const [y, m, d] = day.split("-").map(Number);
  let guess = Date.UTC(y, m - 1, d);
  // the zone is at most 14 h either side of UTC: walk to the first instant whose local day is `day`
  for (let i = 0; i < 4; i++) {
    const p = parts(guess, zone);
    const localAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    const off = localAsUtc - guess;
    guess = Date.UTC(y, m - 1, d) - off;
  }
  // settle on the earliest instant that is still this local day
  while (dayIn(guess - 60_000, zone) === day) guess -= 60_000;
  while (dayIn(guess, zone) !== day) guess += 60_000;
  return guess;
};
/** A month's first and last instant (ms) as the zone lives it. No zone: UTC, as before. */
export function monthWindow(month: string, zone?: Zone | null): { start: number; end: number } {
  const [y, m] = month.split("-").map(Number);
  if (!zone) return { start: Date.UTC(y, m - 1, 1), end: Date.UTC(y, m, 1) - 1 };
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: startOfDay(`${month}-01`, zone), end: startOfDay(`${next}-01`, zone) - 1 };
}
