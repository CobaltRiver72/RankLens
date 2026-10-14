// Back and forward inside the app (2026-10-09). Every move to another screen or client is one step in the browser's history, so a
// trackpad swipe, the mouse's back button, Cmd+[ or the browser's arrows go to the previous screen instead of leaving RankLens.
// The address stays as it is (nothing reads it, and a sign-in callback must keep its own); the step lives in history.state.rl.
// The browser keeps history.state across a reload, so a reload comes back to the step it was on: its client, screen and tab (2026-10-14).
// src/store/appState.tsx does the pushing and the restoring; this file is the rule, kept pure so it can be tested.

import type { NavPayload, ViewKey } from "@/store/appState";

/** One step: the client, the screen, the tab inside it, the page (on the page's keywords screen) and how the screen was opened (its preset, search, month). */
export interface NavEntry {
  projectId: string | null;
  view: ViewKey;
  /** The tab inside the screen (AI Visibility's Prompts, Backlinks' Domains …); null on screens without tabs. */
  tab: string | null;
  focusedPage: string | null;
  payload: NavPayload | null;
}

export const entryKey = (e: NavEntry) => `${e.projectId ?? ""}|${e.view}|${e.tab ?? ""}|${e.view === "pagekeywords" ? (e.focusedPage ?? "") : ""}`;

/** What history.state.rl holds, if it is one of ours. */
export function entryOf(state: unknown): NavEntry | null {
  const rl = (state as { rl?: unknown } | null)?.rl as Partial<NavEntry> | undefined;
  if (!rl || typeof rl !== "object" || typeof rl.view !== "string") return null;
  return { projectId: typeof rl.projectId === "string" ? rl.projectId : null, view: rl.view as ViewKey, tab: typeof rl.tab === "string" ? rl.tab : null, focusedPage: typeof rl.focusedPage === "string" ? rl.focusedPage : null, payload: rl.payload && typeof rl.payload === "object" ? (rl.payload as NavPayload) : null };
}

/**
 * On load (a reload, Back into RankLens from another site, a reopened tab): the step the browser is on, if it is ours, so the client,
 * the screen and its tab come back as they were. The client only if it is still here and not in the trash (`usable`); otherwise none,
 * and the app picks one as it does on a fresh open. The tab is checked by the screen itself (useScreenTab knows its tabs).
 */
export function stepOnLoad(state: unknown, usable: (projectId: string) => boolean): NavEntry | null {
  const e = entryOf(state);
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
