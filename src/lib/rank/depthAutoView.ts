// The note an automatic depth change shows on the Keyword page and the SERP Tracker row: "Depth 100 · auto, found at #67 on 27 Oct"
// (the year only when it is not this one). The words are lib/rank/adaptiveDepth.ts' depthAutoNote.
import { depthAutoNote, type DepthAuto } from "./adaptiveDepth.ts";
import { fmtDate } from "../ui/format.ts";

export function depthNoteOf(a: DepthAuto | null | undefined, now: number = Date.now()): string | null {
  if (!a) return null;
  const day = fmtDate(a.at);
  const year = String(new Date(now).getUTCFullYear());
  return depthAutoNote(a, day.endsWith(` ${year}`) ? day.slice(0, -5) : day);
}
