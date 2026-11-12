// Back and forward inside the app (2026-10-09). Every move to another screen or client is one step in the browser's history, so a
// trackpad swipe, the mouse's back button, Cmd+[ or the browser's arrows go to the previous screen instead of leaving RankLens.
// The step lives in history.state.rl, and since 2026-10-16 in the address too ("?client=…&screen=…&tab=…"): the sidebar's screens are
// real links, so Cmd/Ctrl+click, a middle click or right-click → "Open in new tab" opens that screen in a new tab and leaves this one
// as it is ("Why I can't just cmd + Click … open new page in new tab??"). Other things in the address (a sign-in callback's) are kept.
// The browser keeps history.state across a reload, so a reload comes back to the step it was on: its client, screen and tab (2026-10-14).
// src/store/appState.tsx does the pushing and the restoring; this file is the rule, kept pure so it can be tested.

import type { NavPayload, ViewKey } from "@/store/appState";
import { OLD_BACKLINK_TABS, PLACE_PARAM_KEYS, decodePlace, placeFromAddress, placeToAddress } from "@/lib/backlinks/nav";

/** One step: the client, the screen, the tab inside it, the page (on the page's keywords screen) and how the screen was opened (its preset, search, month). */
export interface NavEntry {
  projectId: string | null;
  view: ViewKey;
  /** The tab inside the screen (AI Visibility's Prompts, Backlinks' Domains …); null on screens without tabs. */
  tab: string | null;
  focusedPage: string | null;
  /** The keyword the Keyword page shows (the address's `kw`); only on that screen, absent everywhere else. */
  focusedKeyword?: string | null;
  payload: NavPayload | null;
}

export const entryKey = (e: NavEntry) => `${e.projectId ?? ""}|${e.view}|${e.tab ?? ""}|${e.view === "pagekeywords" ? (e.focusedPage ?? "") : ""}|${e.view === "keyword" ? (e.focusedKeyword ?? "") : ""}`;

// Every screen, so an address can't open one that doesn't exist (the Record makes the compiler list a screen added to ViewKey).
const VIEWS: Record<ViewKey, true> = {
  today: true, client: true, schema: true, keywords: true, pages: true, cannibal: true, local: true, gameplan: true, imports: true,
  pagekeywords: true, backlinks: true, market: true, serp: true, ranktracker: true, competitors: true, ai: true, workplan: true,
  campaigns: true, workacross: true, marketplace: true, issues: true, fleetissues: true, linkplan: true, pr: true, activity: true,
  fleetactivity: true, portfolio: true, linkspend: true, costs: true, settings: true, requests: true, timeline: true, whatworked: true, reports: true, keyword: true,
};
export const isView = (v: unknown): v is ViewKey => typeof v === "string" && Object.prototype.hasOwnProperty.call(VIEWS, v);

/**
 * Screens whose tab moved to another screen: an old address, a saved step or a link still naming the old place opens the new one.
 * 2026-10-21: Local's Demand tab became Search Console keywords → By city.
 */
const MOVED_TABS: Record<string, { view: ViewKey; tab: string }> = { "local|demand": { view: "keywords", tab: "bycity" } };

/** Where a screen and tab really are now (the same pair when nothing moved). */
export function movedTab(view: ViewKey, tab: string | null | undefined): { view: ViewKey; tab: string | null } {
  // Backlinks' eleven flat tabs became three groups (2026-10-22): an old name lands on its new place (src/lib/backlinks/nav.ts).
  if (view === "backlinks" && tab && !decodePlace(tab) && OLD_BACKLINK_TABS[tab]) return { view, tab: OLD_BACKLINK_TABS[tab] };
  const to = tab ? MOVED_TABS[`${view}|${tab}`] : undefined;
  return to ? { view: to.view, tab: to.tab } : { view, tab: tab ?? null };
}

/** The address's own keys; anything else in the address is someone else's and is kept. */
const KEYS = { projectId: "client", view: "screen", tab: "tab", focusedPage: "page", focusedKeyword: "kw" } as const;

/** The step an address names ("?client=…&screen=…"), or null: a new tab opened from a link starts here. */
export function entryFromUrl(search: string): NavEntry | null {
  const q = new URLSearchParams(search);
  const named = q.get(KEYS.view);
  if (!isView(named)) return null;
  // Backlinks keeps its group and the choices of the tab (Show, competitor) in the address too: "&group=yours&tab=links&show=sites".
  const { view, tab } = named === "backlinks" ? { view: named, tab: placeFromAddress((k) => q.get(k) || null) } : movedTab(named, q.get(KEYS.tab) || null);
  return { projectId: q.get(KEYS.projectId) || null, view, tab, focusedPage: view === "pagekeywords" ? q.get(KEYS.focusedPage) || null : null, ...(view === "keyword" ? { focusedKeyword: q.get(KEYS.focusedKeyword) || null } : {}), payload: null };
}

/** The address for a step: `search` is the current one (its other keys are kept), "" for a clean link. Starts with "?". */
export function urlFor(e: Pick<NavEntry, "projectId" | "view"> & Partial<Pick<NavEntry, "tab" | "focusedPage" | "focusedKeyword">>, search = ""): string {
  const q = new URLSearchParams(search);
  for (const k of Object.values(KEYS)) q.delete(k);
  for (const k of PLACE_PARAM_KEYS) q.delete(k);
  if (e.projectId) q.set(KEYS.projectId, e.projectId);
  q.set(KEYS.view, e.view);
  const place = e.view === "backlinks" ? placeToAddress(e.tab) : null;
  if (place) for (const [k, v] of Object.entries(place)) q.set(k, v);
  else if (e.tab) q.set(KEYS.tab, e.tab);
  if (e.view === "pagekeywords" && e.focusedPage) q.set(KEYS.focusedPage, e.focusedPage);
  if (e.view === "keyword" && e.focusedKeyword) q.set(KEYS.focusedKeyword, e.focusedKeyword);
  return `?${q.toString()}`;
}

/** A plain left click (the app moves itself); with Cmd, Ctrl, Shift or Alt, or another button, the browser opens the link its way. */
export const plainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** What history.state.rl holds, if it is one of ours. */
export function entryOf(state: unknown): NavEntry | null {
  const rl = (state as { rl?: unknown } | null)?.rl as Partial<NavEntry> | undefined;
  if (!rl || typeof rl !== "object" || !isView(rl.view)) return null;
  const at = movedTab(rl.view as ViewKey, typeof rl.tab === "string" ? rl.tab : null);
  return { projectId: typeof rl.projectId === "string" ? rl.projectId : null, view: at.view, tab: at.tab, focusedPage: typeof rl.focusedPage === "string" ? rl.focusedPage : null, ...(at.view === "keyword" ? { focusedKeyword: typeof rl.focusedKeyword === "string" ? rl.focusedKeyword : null } : {}), payload: rl.payload && typeof rl.payload === "object" ? (rl.payload as NavPayload) : null };
}

/**
 * On load (a reload, Back into RankLens from another site, a reopened tab, a link opened in a new tab): the step the browser is on,
 * if it is ours, or the one the address names, so the client,
 * the screen and its tab come back as they were. The client only if it is still here and not in the trash (`usable`); otherwise none,
 * and the app picks one as it does on a fresh open. The tab is checked by the screen itself (useScreenTab knows its tabs).
 */
export function stepOnLoad(state: unknown, usable: (projectId: string) => boolean, search = ""): NavEntry | null {
  // The browser's own step (a reload) first; else the address (a new tab opened from a link).
  const e = entryOf(state) ?? entryFromUrl(search);
  if (!e) return null;
  return e.projectId && !usable(e.projectId) ? { ...e, projectId: null } : e;
}

/** A payload worth replaying when the user comes back: never "open this row's drawer" (coming back should not pop a drawer open). */
export function replayable(p: NavPayload | null | undefined): NavPayload | null {
  if (!p) return null;
  const { focusValue: _drop, ...rest } = p;
  return Object.keys(rest).length ? rest : null;
}

/**
 * After the screen changed: "replace" the current step (the app has just opened, or the step isn't ours), "push" a new step (the user
 * moved), or "none" (the screen already is the step the browser is on: we got here by going back or forward, or nothing changed).
 */
export function afterChange(now: NavEntry, onHistory: NavEntry | null, quietTab: string | null = null, opening = false): "replace" | "push" | "none" {
  if (!onHistory) return "replace";
  if (entryKey(onHistory) === entryKey(now)) return "none";
  // The app's first screen after a reload that could not go back to its step (its client is gone): it takes the step over, adds none.
  if (opening) return "replace";
  // A screen saying which tab it opened on (or a tab the app picked, not the user) fills in the step it is on: no extra step.
  if (quietTab != null && now.tab === quietTab && now.view === onHistory.view && now.projectId === onHistory.projectId) return "replace";
  return "push";
}
