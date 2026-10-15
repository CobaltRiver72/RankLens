// ---------------------------------------------------------------------------
// Six SERP checks removed once at Kalraj's request (2026-10-14): searches for a laser-cleaning
// business run while NVS Customs or Precision Tint GA was the open client, a search for "NC" alone, and one failed "Window Tinting" check. Not a feature: RankLens
// has no button, route or MCP tool that deletes checks, on purpose (anyone with access could delete history). These ids are
// the whole list; nothing else is ever removed by this.
//
// Pure: the app (oneTimeCleanup.ts) and the server (the market store at start-up, the vault mirror) load it.
// ---------------------------------------------------------------------------

export const STRAY_CHECKS: readonly { id: string; projectId: string; keyword: string }[] = [
  { id: "1e9bcc5f-36cd-410b-8d71-dad35867c725", projectId: "bd5eba18-db28-4f82-905c-c31f13a7d0e2", keyword: "Industrial laser cleaning" },
  { id: "a2440489-5de7-4dd5-bcef-7f3ff347ea79", projectId: "bd5eba18-db28-4f82-905c-c31f13a7d0e2", keyword: "industrial laser cleaning" },
  { id: "f4880d73-8481-42b1-97d7-05e0a0264592", projectId: "bd5eba18-db28-4f82-905c-c31f13a7d0e2", keyword: "industrial laser cleaning" },
  { id: "1063da0a-9381-4835-9f65-cfed2050dc0b|1", projectId: "bd5eba18-db28-4f82-905c-c31f13a7d0e2", keyword: "NC" },
  { id: "0a31e6fe-2d07-461b-a7a9-e6c5e545151c", projectId: "072ee9a4-9be0-43dd-9e5a-1a261facabc5", keyword: "mobile laser cleaning" },
  // A failed check (DataForSEO lost the task) that Kalraj asked to remove from NVS's list too.
  { id: "992fc59e-4e93-4d3d-8c2c-501d77f8cfae", projectId: "bd5eba18-db28-4f82-905c-c31f13a7d0e2", keyword: "Window Tinting" },
];

const BY_ID = new Map(STRAY_CHECKS.map((c) => [c.id, c]));

/** True only for one of the five, and only when the row still is that client's search for that keyword. */
export function isStrayCheck(row: { id?: unknown; projectId?: unknown; keyword?: unknown } | null | undefined): boolean {
  const s = row && typeof row.id === "string" ? BY_ID.get(row.id) : undefined;
  return !!s && row!.projectId === s.projectId && row!.keyword === s.keyword;
}
