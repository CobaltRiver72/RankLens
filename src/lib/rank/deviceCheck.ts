// ---------------------------------------------------------------------------
// Which stored check answers for a tracked keyword, on which device. One copy for the app (lib/market/client.ts re-exports it) and the
// MCP (mcp/tools/rankTable.mjs), so SERP Tracker and list_tracked_keywords always pick the same check.
//
// A keyword on a computer, a phone or both (lib/rank/schedule.ts, DeviceChoice): `checkFor` is the one check a single column shows (its
// own device, the first of "both", i.e. the computer); `checkOnDevice` is one device's check and nothing else, so a computer column never
// shows a phone result.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { rosterKey } from "./types.ts";
import { toSerpLocation } from "../serp/location.ts";
import { devicesOf, type CheckDevice } from "./schedule.ts";

export interface CheckLike {
  keyword: string;
  location: string;
  device: string;
  checkedAt: number;
}

interface KeywordLike {
  query: string;
  location?: string;
  device?: string;
}

/** The check that answers for a tracked keyword: at its own location and device when there is one, else the newest. "both" reads the computer's. */
export function checkFor<C extends CheckLike>(checks: readonly C[], k: KeywordLike, defaultDevice: string = "desktop"): C | null {
  const mine = checks.filter((c) => c.keyword === rosterKey(k.query));
  if (!mine.length) return null;
  const loc = toSerpLocation(k.location)?.locationName.toLowerCase();
  const dev = devicesOf(k.device ?? defaultDevice)[0];
  return mine.find((c) => c.location.toLowerCase() === loc && c.device === dev) ?? mine.find((c) => c.location.toLowerCase() === loc) ?? [...mine].sort((a, b) => b.checkedAt - a.checkedAt)[0];
}

/**
 * One device's check of a tracked keyword: at its own location (any location when it has none that reads), on exactly that device, the
 * newest. Null when that device has none: never the other device's check.
 */
export function checkOnDevice<C extends CheckLike>(checks: readonly C[], k: KeywordLike, device: CheckDevice): C | null {
  const loc = toSerpLocation(k.location)?.locationName.toLowerCase();
  const mine = checks.filter((c) => c.keyword === rosterKey(k.query) && c.device === device);
  return mine.find((c) => c.location.toLowerCase() === loc) ?? (loc ? null : [...mine].sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null);
}
