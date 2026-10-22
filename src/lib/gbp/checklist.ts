// ---------------------------------------------------------------------------
// The profile checklist (Local → Profile gap): what the top 3 on Google Maps have on their Business Profile and the client's lacks, as a list the
// owner works through and ticks. Categories (the main one and the extra ones), services, attributes, photos, opening hours, the description's
// length and products.
//
// Every line is EVIDENCE: it names the rivals that have it and the day each profile was read. A line the client already satisfies says so and
// needs no tick. A tick is the OWNER saying "done on Google"; it is kept per client and never deleted, and the next profile read confirms it (a
// ticked line the data still shows missing says "ticked, not seen yet"). RankLens never changes a profile.
//
// Honest gaps: DataForSEO's profile read has no products, so that line is always "look on Google". A thing the data can't say (the client's
// services when its profile was never read) is `unknown`, never "missing".
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import type { GbpRow } from "./compare.ts";
import type { GbpProfile } from "./types.ts";

export interface ChecklistBusiness {
  cid: string | null;
  name: string;
  isYou: boolean;
  /** The day its numbers were read (yyyy-mm-dd). */
  readOn: string | null;
  source: "profile" | "maps";
  primaryCategory: string | null;
  categories: string[];
  /** null = the profile was never read, so not known (an empty list means it lists none). */
  services: string[] | null;
  attributes: string[] | null;
  photos: number | null;
  hoursPerWeek: number | null;
  openDays: number | null;
  descriptionLength: number | null;
}

/** A business's checklist facts from its comparison row and, when GBP tracking or the posts and photos read has one, its profile snapshot. */
export function factsOf(r: GbpRow, profile?: GbpProfile | null): ChecklistBusiness {
  const p = profile ?? null;
  return {
    cid: r.cid,
    name: r.name,
    isYou: r.isYou,
    readOn: r.source === "profile" ? (r.asOf ?? null) : r.checkedAt ? new Date(r.checkedAt).toISOString().slice(0, 10) : null,
    source: r.source,
    primaryCategory: r.primaryCategory ?? null,
    categories: [...r.categories],
    services: p ? [...(p.services ?? r.services ?? [])] : (r.services ?? null),
    attributes: p ? [...(p.attributes?.available ?? r.attributes ?? [])] : (r.attributes ?? null),
    photos: r.photos ?? null,
    hoursPerWeek: r.hoursPerWeek ?? null,
    openDays: r.openDays ?? null,
    descriptionLength: p ? (p.description ? p.description.length : 0) : null,
  };
}

export type CheckGroup = "Categories" | "Services" | "Attributes" | "Photos" | "Opening hours" | "Description" | "Products";
const GROUP_ORDER: CheckGroup[] = ["Categories", "Services", "Attributes", "Photos", "Opening hours", "Description", "Products"];

export interface Tick {
  key: string;
  ticked: boolean;
  at: number;
}

export interface CheckItem {
  key: string;
  group: CheckGroup;
  label: string;
  detail: string;
  /** Who has it, read on which day. */
  evidence: string[];
  /** How many of the top 3 have it (null for a number line). */
  count: number | null;
  of: number;
  /** Most of the top 3 have it. */
  majority: boolean;
  /** What the data says about the client: has it, lacks it, or can't say. */
  status: "have" | "lacks" | "unknown";
  ticked: boolean;
  tickedAt: number | null;
  /** Done: the client has it, or the owner ticked it. */
  state: "done" | "open";
  /** Ticked but the data still shows it missing (the profile has not been read since). */
  notSeenYet: boolean;
}

export interface Checklist {
  items: CheckItem[];
  rivals: { cid: string | null; name: string; readOn: string | null }[];
  notRead: { cid: string; name: string }[];
  /** Client side known: its profile row exists. */
  youKnown: boolean;
  summary: { open: number; done: number; total: number };
  /** One line per group when the data for it is missing. */
  notes: string[];
}

const lc = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const slug = (s: string) => lc(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const who = (bs: readonly ChecklistBusiness[]) => bs.map((b) => `${b.name}${b.readOn ? `, read ${b.readOn}` : ""}`);
const CAP = 15;

export function buildChecklist(o: { you: ChecklistBusiness | null; rivals: readonly ChecklistBusiness[]; ticks?: readonly Tick[]; notRead?: readonly { cid: string; name: string }[] }): Checklist {
  const { you, rivals } = o;
  const n = rivals.length;
  if (!you) return { items: [], rivals: rivals.map((r) => ({ cid: r.cid, name: r.name, readOn: r.readOn })), notRead: [...(o.notRead ?? [])], youKnown: false, summary: { open: 0, done: 0, total: 0 }, notes: ["The client's own listing isn't in the stored Maps checks yet, so there is nothing to compare."] };
  const half = Math.max(1, Math.ceil(n / 2));
  const tick = new Map((o.ticks ?? []).map((t) => [t.key, t]));
  const items: CheckItem[] = [];
  const notes: string[] = [];
  const push = (it: Omit<CheckItem, "ticked" | "tickedAt" | "state" | "notSeenYet" | "majority" | "of"> & { count: number | null; majority?: boolean }) => {
    const t = tick.get(it.key);
    const ticked = !!t?.ticked;
    items.push({ ...it, of: n, majority: it.majority ?? (it.count != null && it.count >= half), ticked, tickedAt: ticked ? (t?.at ?? null) : null, state: it.status === "have" || ticked ? "done" : "open", notSeenYet: ticked && it.status === "lacks" });
  };

  // --- categories ---------------------------------------------------------------------------------------------------------------
  const mains = new Map<string, { label: string; bs: ChecklistBusiness[] }>();
  for (const r of rivals) if (r.primaryCategory) mains.set(lc(r.primaryCategory), { label: r.primaryCategory, bs: [...(mains.get(lc(r.primaryCategory))?.bs ?? []), r] });
  const myMain = you?.primaryCategory ? lc(you.primaryCategory) : null;
  const rivalMains = [...mains.entries()].sort((a, b) => b[1].bs.length - a[1].bs.length);
  const wantedMain = rivalMains.filter(([, v]) => v.bs.length >= half);
  if (you && wantedMain.length && !(myMain && mains.has(myMain))) {
    for (const [k, v] of wantedMain.slice(0, 2)) push({ key: `cat:main:${slug(k)}`, group: "Categories", label: `Main category: ${v.label}`, detail: `${v.bs.length} of ${n} use "${v.label}" as their main category${you.primaryCategory ? `; yours is "${you.primaryCategory}"` : "; your main category isn't known"}.`, evidence: who(v.bs), count: v.bs.length, status: you.primaryCategory ? "lacks" : "unknown" });
  } else if (you && myMain && mains.has(myMain)) {
    const v = mains.get(myMain)!;
    push({ key: `cat:main:${slug(myMain)}`, group: "Categories", label: `Main category: ${v.label}`, detail: `You use "${v.label}", like ${v.bs.length} of ${n}.`, evidence: who(v.bs), count: v.bs.length, status: "have" });
  }
  const extras = new Map<string, { label: string; bs: ChecklistBusiness[] }>();
  for (const r of rivals) for (const c of new Set(r.categories)) extras.set(lc(c), { label: c, bs: [...(extras.get(lc(c))?.bs ?? []), r] });
  const mine = new Set([...(you?.categories ?? []), ...(you?.primaryCategory ? [you.primaryCategory] : [])].map(lc));
  for (const [k, v] of [...extras.entries()].sort((a, b) => b[1].bs.length - a[1].bs.length || a[1].label.localeCompare(b[1].label)).slice(0, CAP)) {
    if (!you) break;
    const has = mine.has(k);
    push({ key: `cat:extra:${slug(k)}`, group: "Categories", label: `Extra category: ${v.label}`, detail: has ? `You list it too (${v.bs.length} of ${n} do).` : `${v.bs.length} of ${n} list it as an extra category.`, evidence: who(v.bs), count: v.bs.length, status: has ? "have" : you.primaryCategory || you.categories.length ? "lacks" : "unknown" });
  }

  // --- services and attributes ---------------------------------------------------------------------------------------------------
  const tally = (pick: (b: ChecklistBusiness) => string[] | null) => {
    const known = rivals.filter((r) => pick(r) != null);
    const by = new Map<string, { label: string; bs: ChecklistBusiness[] }>();
    for (const r of known) for (const s of new Set(pick(r) ?? [])) by.set(lc(s), { label: s, bs: [...(by.get(lc(s))?.bs ?? []), r] });
    return { known: known.length, by: [...by.entries()].sort((a, b) => b[1].bs.length - a[1].bs.length || a[1].label.localeCompare(b[1].label)) };
  };
  for (const [group, pick, prefix, noun] of [
    ["Services", (b: ChecklistBusiness) => b.services, "svc", "service"],
    ["Attributes", (b: ChecklistBusiness) => b.attributes, "attr", "attribute"],
  ] as const) {
    const t = tally(pick);
    if (!t.known) {
      if (n) notes.push(`No profile of the top ${n} was read yet, so their ${noun}s aren't known. The Posts and photos read, or GBP tracking, reads profiles.`);
      continue;
    }
    const mineList = you ? pick(you) : null;
    const mineSet = mineList ? new Set(mineList.map(lc)) : null;
    for (const [k, v] of t.by.slice(0, CAP)) {
      const has = mineSet ? mineSet.has(k) : null;
      push({ key: `${prefix}:${slug(k)}`, group, label: v.label, detail: has === true ? `You list it too (${v.bs.length} of ${t.known} do).` : `${v.bs.length} of ${t.known} list this ${noun}.`, evidence: who(v.bs), count: v.bs.length, status: has == null ? "unknown" : has ? "have" : "lacks" });
    }
    if (you && mineList == null) notes.push(`Your own profile was not read yet, so it isn't known which ${noun}s you list.`);
  }

  // --- photos, hours, description ------------------------------------------------------------------------------------------------
  const nums = (pick: (b: ChecklistBusiness) => number | null) => rivals.map((r) => ({ r, v: pick(r) })).filter((x): x is { r: ChecklistBusiness; v: number } => x.v != null);
  const ph = nums((b) => b.photos);
  if (you && ph.length) {
    const med = median(ph.map((x) => x.v)) as number;
    const mineV = you.photos;
    const behind = mineV != null && med >= 10 && mineV < med * 0.6;
    push({ key: "photos", group: "Photos", label: "Photos", detail: `The top ${ph.length} have ${ph.map((x) => x.v).sort((a, b) => b - a).join(" / ")} photos; you have ${mineV ?? "an unknown number"}.`, evidence: who(ph.map((x) => x.r)), count: null, majority: behind, status: mineV == null ? "unknown" : behind ? "lacks" : "have" });
  }
  const hr = nums((b) => b.hoursPerWeek);
  if (you && hr.length) {
    const med = median(hr.map((x) => x.v)) as number;
    const have = you.hoursPerWeek != null;
    const days = nums((b) => b.openDays).map((x) => x.v);
    const fewer = have && days.length && you.openDays != null && you.openDays < (median(days) as number) - 1;
    push({ key: "hours", group: "Opening hours", label: have ? "Opening hours" : "Fill in opening hours", detail: have ? `You list ${you.hoursPerWeek} hours a week; the top ${hr.length} list ${hr.map((x) => x.v).sort((a, b) => b - a).join(" / ")}.${fewer ? ` They are open more days (${days.join(" / ")}) than you (${you.openDays}).` : ""}` : `The top ${hr.length} fill in their opening hours (about ${Math.round(med)} hours a week); yours are empty.`, evidence: who(hr.map((x) => x.r)), count: null, majority: !have || !!fewer, status: have && !fewer ? "have" : "lacks" });
  }
  const ds = nums((b) => b.descriptionLength);
  if (you && ds.length) {
    const med = median(ds.map((x) => x.v)) as number;
    const mineV = you.descriptionLength;
    const behind = mineV != null && med >= 200 && mineV < med * 0.6;
    push({ key: "description", group: "Description", label: "Description", detail: `The top ${ds.length} write ${ds.map((x) => x.v).sort((a, b) => b - a).join(" / ")} characters; yours is ${mineV == null ? "unknown (your profile was not read)" : `${mineV} characters`}.`, evidence: who(ds.map((x) => x.r)), count: null, majority: behind, status: mineV == null ? "unknown" : behind ? "lacks" : "have" });
  } else if (n && !ds.length) notes.push("No profile of the top 3 was read yet, so their descriptions' length isn't known.");

  // --- products: not in the data ------------------------------------------------------------------------------------------------
  if (you && n) push({ key: "products", group: "Products", label: "Products", detail: "DataForSEO's profile read has no products, so RankLens can't see them. Open each profile on Google and compare its Products tab with yours.", evidence: who(rivals), count: null, majority: false, status: "unknown" });

  items.sort((a, b) => Number(a.state === "done") - Number(b.state === "done") || GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  const open = items.filter((i) => i.state === "open").length;
  return { items, rivals: rivals.map((r) => ({ cid: r.cid, name: r.name, readOn: r.readOn })), notRead: [...(o.notRead ?? [])], youKnown: !!you, summary: { open, done: items.length - open, total: items.length }, notes };
}
