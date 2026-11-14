// Map grid → "New": a keyword's newest scan is NEW when it finished after the owner last opened that keyword on the Map grid screen
// (or he never has) and it finished within the last 7 days. One rule for the server's overview, the MCP's grid_results and the tests.
// "Opened" is written by the app only (POST /api/market/grid/seen); reading through the MCP never marks anything seen.

export const NEW_WINDOW_MS = 7 * 86_400_000;

/**
 * Is this scan new? `finishedAt`: when the keyword's newest finished scan ended (null when there is none, or it is an imported one: a scan
 * brought in from another tool is never "new"). `seenAt`: when the owner last opened the keyword (null: never). Older than 7 days is never new.
 */
export function isNewScan({ finishedAt, seenAt, now }: { finishedAt: number | null | undefined; seenAt: number | null | undefined; now: number }): boolean {
  if (finishedAt == null || !Number.isFinite(finishedAt)) return false;
  if (now - finishedAt > NEW_WINDOW_MS) return false;
  return seenAt == null || finishedAt > seenAt;
}
