// One poll of GET /api/activity/now for the whole app, shared by everything that shows it (the top bar's circle, Market's cards), so two
// of them on screen still make one request. Every 8 s while something runs or a reader asks for it fast (a panel open), else every 45 s,
// and not at all while the tab is hidden. A new client starts empty: one client's answer never shows under another.

import * as React from "react";
import { fetchActivity, isBusy, type ActivityNow } from "./now";

const FAST_MS = 8_000;
const SLOW_MS = 45_000;

interface Snap {
  projectId: string | null;
  data: ActivityNow | null;
  failed: boolean;
}

let snap: Snap = { projectId: null, data: null, failed: false };
let current: string | null = null;
let subscribers = 0;
let timer: number | undefined;
let ctl: AbortController | null = null;
const fastWanted = new Map<symbol, boolean>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const pace = () => ([...fastWanted.values()].some(Boolean) || isBusy(snap.data) ? FAST_MS : SLOW_MS);

async function tick() {
  window.clearTimeout(timer);
  if (!subscribers) return;
  if (document.visibilityState === "visible") {
    ctl?.abort();
    const mine = (ctl = new AbortController());
    const pid = current;
    try {
      const data = await fetchActivity(pid, mine.signal);
      if (pid === current) {
        snap = { projectId: pid, data, failed: false };
        emit();
      }
    } catch {
      if (!mine.signal.aborted && pid === current) {
        snap = { ...snap, failed: true };
        emit();
      }
    }
  }
  if (subscribers) timer = window.setTimeout(() => void tick(), pace());
}

function onVisible() {
  if (document.visibilityState === "visible") void tick();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** What is running now, for this client; `fast` asks for the 8-second pace (a panel showing it is open). */
export function useActivity(projectId: string | null, fast = false): { data: ActivityNow | null; failed: boolean } {
  const id = React.useRef(Symbol("activity")).current;
  React.useEffect(() => {
    subscribers++;
    if (subscribers === 1) document.addEventListener("visibilitychange", onVisible);
    let now = false;
    if (current !== projectId) {
      current = projectId;
      snap = { projectId, data: null, failed: false };
      emit();
      now = true;
    }
    const wasFast = fastWanted.get(id) ?? false;
    fastWanted.set(id, fast);
    if (subscribers === 1 || now || (fast && !wasFast)) void tick();
    return () => {
      fastWanted.delete(id);
      subscribers--;
      if (!subscribers) {
        window.clearTimeout(timer);
        ctl?.abort();
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [projectId, fast, id]);
  const s = React.useSyncExternalStore(subscribe, () => snap);
  return s.projectId === projectId ? { data: s.data, failed: s.failed } : { data: null, failed: false };
}
