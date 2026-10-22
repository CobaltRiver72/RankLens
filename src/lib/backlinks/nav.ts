// Where you are on the Backlinks page: a group (Your links / Competitors / Work), a tab inside it, and the few choices that belong to
// the address (Links' Show switch, Competitors' picker). docs/BACKLINKS-PLAN.md §2.
//
// The app keeps ONE string per screen for "the tab" (appState.screenTab). For Backlinks that string is a place, written
// "<group>/<tab>" with an optional "?key=value&…" after it: "yours/links?show=sites", "competitors/links?competitor=acme.com".
// src/lib/navHistory.ts turns it into the real address ("&group=yours&tab=links&show=sites") and back, so a link can open in a new tab.
// Pure, no React, so the redirects can be tested.

export type BacklinkGroup = "yours" | "competitors" | "work";

export const BACKLINK_GROUPS: { id: BacklinkGroup; label: string }[] = [
  { id: "yours", label: "Your links" },
  { id: "competitors", label: "Competitors" },
  { id: "work", label: "Work" },
];

/** The tabs of the groups this page owns. The Competitors group's tabs are owned by src/views/backlinks/competitors/. */
export const YOUR_TABS = [
  { id: "overview", label: "Overview" },
  { id: "links", label: "Links" },
  { id: "anchors", label: "Anchors" },
  { id: "pages", label: "Pages" },
  { id: "fix", label: "Fix" },
  { id: "spam", label: "Spam" },
] as const;
export const WORK_TABS = [
  { id: "queue", label: "Action queue" },
  { id: "citations", label: "Citations" },
  { id: "imports", label: "Imports" },
] as const;

/** Links' Show switch. */
export type LinksShow = "sites" | "pages" | "links";
export const LINKS_SHOWS: readonly LinksShow[] = ["sites", "pages", "links"];

export interface BacklinkPlace {
  group: BacklinkGroup;
  tab: string;
  /** What else the address carries for this tab ("show", "competitor"). */
  params: Record<string, string>;
}

/** The address keys a place owns, besides `tab` itself (navHistory removes them before it writes new ones). */
export const PLACE_PARAM_KEYS = ["group", "show", "competitor"] as const;

const FIRST_TAB: Record<BacklinkGroup, string> = { yours: "overview", competitors: "overview", work: "queue" };
export const isBacklinkGroup = (g: unknown): g is BacklinkGroup => g === "yours" || g === "competitors" || g === "work";

/** The screen's tab string for a place. */
export function encodePlace(p: { group: BacklinkGroup; tab: string; params?: Record<string, string | undefined> }): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p.params ?? {})) if (v) q.set(k, v);
  const rest = q.toString();
  return `${p.group}/${p.tab}${rest ? `?${rest}` : ""}`;
}

/** A place from the screen's tab string; null when it is not one (nothing set yet, or a pre-regroup name: use placeOfOldTab). */
export function decodePlace(s: string | null | undefined): BacklinkPlace | null {
  if (!s) return null;
  const [path, query = ""] = s.split("?");
  const [group, tab] = path.split("/");
  if (!isBacklinkGroup(group) || !tab) return null;
  const params: Record<string, string> = {};
  new URLSearchParams(query).forEach((v, k) => {
    if (v) params[k] = v;
  });
  return { group, tab, params };
}

/**
 * Every tab the page had before the regroup (2026-10-22), and where it lives now. An old address, a saved step or another screen's
 * link naming one of these opens the new place.
 */
export const OLD_BACKLINK_TABS: Record<string, string> = {
  overview: "yours/overview",
  all: "yours/links?show=links",
  domains: "yours/links?show=sites",
  spam: "yours/spam",
  anchors: "yours/anchors",
  compare: "competitors/overview",
  page: "yours/pages",
  redirects: "yours/fix",
  broken: "yours/fix",
  sources: "work/citations",
  queue: "work/queue",
};

/** The place a pre-regroup tab name now has (null for a name that was never a tab). */
export function placeOfOldTab(tab: string | null | undefined): BacklinkPlace | null {
  const to = tab ? OLD_BACKLINK_TABS[tab] : undefined;
  return to ? decodePlace(to) : null;
}

/** Whatever was stored as "the tab": a place string, or an old tab name (a saved step from before the regroup). */
export function placeOfStored(s: string | null | undefined): BacklinkPlace | null {
  return decodePlace(s) ?? placeOfOldTab(s);
}

/** The address a place writes: `group`, `tab` and its params as real keys. */
export function placeToAddress(place: string | null | undefined): Record<string, string> | null {
  const p = decodePlace(place);
  if (!p) return null;
  return { group: p.group, tab: p.tab, ...p.params };
}

/**
 * The place an address names ("?screen=backlinks&group=yours&tab=links&show=sites"), as the screen's tab string. A pre-regroup address
 * ("&tab=domains") is redirected; a group with no tab opens the group's first tab. null when the address names neither.
 */
export function placeFromAddress(get: (key: string) => string | null): string | null {
  const group = get("group");
  const tab = get("tab");
  if (isBacklinkGroup(group)) {
    const params: Record<string, string> = {};
    for (const k of PLACE_PARAM_KEYS) {
      const v = k === "group" ? null : get(k);
      if (v) params[k] = v;
    }
    return encodePlace({ group, tab: tab || FIRST_TAB[group], params });
  }
  if (!tab) return null;
  // Already a place (history.state, or someone wrote it into tab=)?
  if (decodePlace(tab)) return tab;
  const old = OLD_BACKLINK_TABS[tab];
  return old ?? null;
}

/** How a place changes one param ("show", "competitor"): the new tab string; an empty value takes the param off. */
export function withParam(place: BacklinkPlace, key: string, value: string | undefined): string {
  const params = { ...place.params };
  if (value) params[key] = value;
  else delete params[key];
  return encodePlace({ group: place.group, tab: place.tab, params });
}

/** Links' Show switch from a place: what the address says, else the Sites list. */
export function showOf(place: BacklinkPlace): LinksShow {
  const s = place.params.show as LinksShow | undefined;
  return s && LINKS_SHOWS.includes(s) ? s : "sites";
}

/** The place to open for a tab of Your links or Work, the way other screens ask for it. */
export const placeFor = (group: BacklinkGroup, tab: string, params?: Record<string, string | undefined>) => encodePlace({ group, tab, params });

/** Which table Links draws for a Show choice: the Sites list, one row per linking page, or every link. */
export const linksTableFor = (show: LinksShow): "sites" | "page" | "none" => (show === "sites" ? "sites" : show === "pages" ? "page" : "none");
