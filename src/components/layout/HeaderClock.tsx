// ---------------------------------------------------------------------------
// The clock in the header: a small analogue dial with the date, the zone's name and its label beside it ("Thu, Oct 15 · Pacific time · PDT"),
// in the owner's time zone (Settings → Time zone; default Pacific). Neutral colours; the one accent is on the hands. It ticks each minute and
// its text hides on a phone (the dial stays). Nothing here is clickable: it only says what time the app is showing times in.
// ---------------------------------------------------------------------------

import * as React from "react";
import { fmtClockLine, zoneParts } from "@/lib/ui/format";
import { useOwnerZone } from "@/lib/ui/useOwnerZone";

const SIZE = 28;
const C = SIZE / 2;

/** One hand from the centre: `turns` of a full circle clockwise from 12 o'clock. */
function Hand({ turns, length, width, accent }: { turns: number; length: number; width: number; accent?: boolean }) {
  const a = turns * 2 * Math.PI;
  return <line x1={C} y1={C} x2={C + Math.sin(a) * length} y2={C - Math.cos(a) * length} strokeWidth={width} strokeLinecap="round" className={accent ? "stroke-primary" : "stroke-primary/70"} />;
}

export function HeaderClock() {
  const zone = useOwnerZone();
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    // On the minute, not every sixty seconds from when the page opened: the hands move when the clock on the wall does.
    let t: number;
    const tick = () => {
      setNow(Date.now());
      t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    const onVisible = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const p = zoneParts(now, zone);
  const line = fmtClockLine(now, zone);
  return (
    <div className="flex shrink-0 items-center gap-2" role="img" aria-label={line} title={line}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden className="shrink-0">
        <circle cx={C} cy={C} r={C - 1} className="fill-card stroke-border" strokeWidth={1.25} />
        {[0, 3, 6, 9].map((h) => {
          const a = (h / 12) * 2 * Math.PI;
          return <line key={h} x1={C + Math.sin(a) * (C - 4.5)} y1={C - Math.cos(a) * (C - 4.5)} x2={C + Math.sin(a) * (C - 2.5)} y2={C - Math.cos(a) * (C - 2.5)} strokeWidth={1} className="stroke-muted-foreground/60" />;
        })}
        <Hand turns={((p.hour % 12) + p.minute / 60) / 12} length={C - 8} width={1.75} accent />
        <Hand turns={p.minute / 60} length={C - 4.5} width={1.25} accent />
        <circle cx={C} cy={C} r={1.25} className="fill-primary" />
      </svg>
      <span className="hidden whitespace-nowrap text-xs text-muted-foreground md:inline">{line}</span>
    </div>
  );
}
