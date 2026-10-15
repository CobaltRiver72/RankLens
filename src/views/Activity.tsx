// ---------------------------------------------------------------------------
// The old Claude-only activity screen, folded into the Timeline's Log (src/views/timeline/ChangeLog.tsx): the Log lists everything done on the
// client (Claude's changes with before → after, the owner's own edits, checks, spend, imports …), so keeping a second list of the same records
// would be two copies of one thing. The routes stay: "activity" and "fleetactivity" open the Log of the current client.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useAppState } from "@/store/appState";

function ToLog() {
  const { setView, setScreenTab } = useAppState();
  React.useEffect(() => {
    // setView returns false when an unsaved-form guard keeps the screen.
    if (setView("timeline")) setScreenTab("log", { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Opening the Log…</div>;
}

export const Activity = ToLog;
/** The all-clients list no longer exists: the Log is one client's. It opens the current client's Log. */
export const FleetActivity = ToLog;
