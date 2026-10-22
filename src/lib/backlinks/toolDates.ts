// The day each tool's data is as of, for the hover on a G·A·S·M·D chip ("Found by Ahrefs on 3 Oct 2026").
// A link's tool presence is the CURRENT set (the newest import of each tool), so the date that says when a tool read it is that
// tool's newest import day.

import type { BacklinkImport, BacklinkTool } from "./types";

export type ToolDays = Partial<Record<BacklinkTool, string>>;

/** The newest `asOf` day (yyyy-mm-dd) of each tool's imports. A tool with no import is left out. */
export function latestToolDays(imports: Pick<BacklinkImport, "tool" | "asOf">[]): ToolDays {
  const out: ToolDays = {};
  for (const i of imports) {
    if (!i.asOf) continue;
    const have = out[i.tool];
    if (!have || i.asOf > have) out[i.tool] = i.asOf;
  }
  return out;
}
