// ---------------------------------------------------------------------------
// Before → after, in words, for the change Log. Builds on activityFormat's describeValue, and adds what a Business Profile edit needs:
// nested records flattened to a dotted path ("business.hours"), a friendly label for the fields people edit, and hours / lists read as
// text. Pure.
// ---------------------------------------------------------------------------

import { describeValue } from "../activityFormat.ts";
import type { FieldDiff } from "./types.ts";

type Row = Record<string, unknown>;

/** Fields that change on every write and say nothing. */
const NOISE = new Set(["depthAuto", "updatedAt", "updatedBy", "createdAt", "createdBy", "id", "projectId", "dedupeKey", "trackingReadySince"]);

const LABELS: Record<string, string> = {
  name: "Name",
  domain: "Domain",
  client: "Website",
  gscProperty: "Search Console property",
  startedOn: "Work started",
  brandTerms: "Brand terms",
  serviceTerms: "Service terms",
  cities: "Cities",
  localPlaces: "Map grid places",
  competitorNames: "Competitor names",
  competitorDomains: "Competitor domains",
  rankSchedule: "SERP check schedule",
  aiTracking: "AI tracking",
  linkmapSync: "Send to LinkMap",
  mapGrid: "Map grid",
  gbpTracking: "Business Profile tracking",
  homePoint: "Home point",
  checkLocation: "Check location",
  onboarding: "Tracking setup",
  "onboarding.override": "Tracking-first override",
  volumes: "Keyword volumes",
  area: "Shops nearby",
  "business.legalName": "Legal name",
  "business.gmbName": "Name on Google",
  "business.alternateNames": "Other names",
  "business.gbpPrimaryCategory": "Primary category",
  "business.gbpAdditionalCategories": "Additional categories",
  "business.description": "Description",
  "business.website": "Website",
  "business.streetAddress": "Street address",
  "business.addressLine2": "Address line 2",
  "business.addressLocality": "City",
  "business.addressRegion": "State",
  "business.postalCode": "Postal code",
  "business.telephone": "Phone",
  "business.email": "Email",
  "business.priceRange": "Price range",
  "business.hours": "Hours",
  "business.serviceRadiusM": "Service radius",
  "business.foundingDate": "Founded",
  "business.hasMap": "Maps link",
  "business.latitude": "Latitude",
  "business.longitude": "Longitude",
  query: "Keyword",
  pageUrl: "Target page",
  tier: "Tier",
  status: "Status",
  location: "Place",
  device: "Device",
  depth: "Google results read",
  competitors: "Competitors",
};

/** "business.gbpPrimaryCategory" → "Primary category"; an unknown "some.fieldName" → "Field name". */
export function pathLabel(path: string): string {
  if (LABELS[path]) return LABELS[path];
  const last = path.split(".").pop() ?? path;
  if (LABELS[last] && !path.includes(".")) return LABELS[last];
  const words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const DAY_SHORT: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun", monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu", friday: "Fri", saturday: "Sat", sunday: "Sun" };
const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Opening hours as "Mon 09:00–17:00, Sat closed". */
function hoursText(v: unknown): string | null {
  if (!Array.isArray(v) || !v.every((d) => d && typeof d === "object" && "day" in d)) return null;
  if (!v.length) return "none";
  return clip(
    (v as Row[])
      .map((d) => {
        const day = DAY_SHORT[String(d.day).toLowerCase()] ?? String(d.day);
        return d.closed ? `${day} closed` : `${day} ${String(d.opens ?? "?")}–${String(d.closes ?? "?")}`;
      })
      .join(", "),
  );
}

/** The tracking-first setup in words: the override (who unlocked it and why), the phase, the gates decided. */
function onboardingText(v: Row): string {
  const ov = isPlain(v.override) ? v.override : null;
  const parts: string[] = [];
  if (ov) parts.push(`unlocked by ${String(ov.by ?? "Kalraj")}: ${clip(String(ov.reason ?? ""), 100)}${Array.isArray(ov.missingAtUnlock) && ov.missingAtUnlock.length ? ` (missing then: ${(ov.missingAtUnlock as unknown[]).map(String).join(", ")})` : ""}`);
  else if (Array.isArray(v.overrideLog) && v.overrideLog.length) parts.push("locked");
  if (typeof v.phase === "number") parts.push(`phase ${v.phase}`);
  const gates = isPlain(v.gates) ? Object.keys(v.gates).length : 0;
  if (gates) parts.push(`${gates} gate${gates === 1 ? "" : "s"} decided`);
  return parts.length ? parts.join("; ") : "—";
}

/** One value, readable: the activity log's own words, with hours and plain records spelled out. */
export function compactValue(path: string, v: unknown): string {
  if (v === undefined || v === null || v === "") return "—";
  if (/(^|\.)hours$/.test(path)) {
    const h = hoursText(v);
    if (h) return h;
  }
  if (path === "onboarding" && isPlain(v)) return onboardingText(v);
  if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
    // A list of records (places, prompts, steps): their names when they have them, else how many.
    const names = (v as Row[]).map((x) => x.name ?? x.title ?? x.label ?? x.text ?? x.query).filter((x): x is string => typeof x === "string" && !!x);
    if (names.length === v.length) return clip(names.join(", "));
    return `${v.length} item${v.length === 1 ? "" : "s"}`;
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const parts = Object.entries(v as Row)
      .filter(([, x]) => x !== undefined && x !== null && typeof x !== "object")
      .slice(0, 5)
      .map(([k, x]) => `${pathLabel(k).toLowerCase()} ${describeValue(k, x)}`);
    return parts.length ? clip(parts.join(", ")) : "(details)";
  }
  return describeValue(path.split(".").pop() ?? path, v);
}

const isPlain = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

/** A row with its plain nested records flattened one level, "business: {phone}" → "business.phone". Arrays and primitives stay whole. */
export function flatten(row: Row | null | undefined): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row ?? {})) {
    if (NOISE.has(k)) continue;
    if (isPlain(v) && Object.keys(v).length && !/^(rankSchedule|aiTracking|mapGrid|linkmapSync|homePoint|checkLocation|volumes|area|gbpTracking|onboarding)$/.test(k)) {
      for (const [k2, v2] of Object.entries(v)) out[`${k}.${k2}`] = v2;
    } else out[k] = v;
  }
  return out;
}

/** The fields that differ between two versions of a row, in words (empty for a create or a remove). */
export function diffRows(before: Row | null | undefined, after: Row | null | undefined): FieldDiff[] {
  if (!before || !after) return [];
  const a = flatten(before);
  const b = flatten(after);
  const out: FieldDiff[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    out.push({ field: k, label: pathLabel(k), from: compactValue(k, a[k]), to: compactValue(k, b[k]) });
  }
  return out;
}

/** The raw changed keys between two rows (for storing only what changed): dotted for nested records. */
export function changedPaths(before: Row | null | undefined, after: Row | null | undefined): string[] {
  const a = flatten(before);
  const b = flatten(after);
  const out: string[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(k);
  return out;
}
