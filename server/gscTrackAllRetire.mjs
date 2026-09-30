// ---------------------------------------------------------------------------
// One-time: undo what "Track all" (removed 2026-09-29) switched on.
//
// Syncing is the user's own step on Imports; "Track all" tracked 19 clients at
// once without that. The user chose to stop them and keep their data. They
// are exactly the properties tracked within a minute of the switch's `since`
// (one request added them all, within milliseconds): anything the user synced
// before or since is outside that window and left alone. Nothing is deleted.
//
// Runs at boot while gsc/track-all.json exists, then renames it so it never
// runs again.
// ---------------------------------------------------------------------------

import fs from "node:fs";

export function retireTrackAll(file, store, log = console) {
  let st;
  try {
    st = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null; // never used, or already retired
  }
  const since = Date.parse(st?.since ?? "");
  const untracked = [];
  if (Number.isFinite(since)) {
    for (const r of store.trackedRows()) {
      if (r.since >= since - 5_000 && r.since <= since + 60_000) {
        store.setTracked(r.url, false);
        untracked.push(r.url);
      }
    }
  }
  fs.renameSync(file, `${file}.retired`);
  log.log(`[gsc] "track all" retired: stopped syncing ${untracked.length} propert${untracked.length === 1 ? "y" : "ies"} it had added (stored data kept)`);
  return untracked;
}
