// The owner's star on a monthly report ("good to send"): what the Reports sidebar shows and counts. A star is not an approval and sends nothing.

export interface StarRow {
  name: string;
  id: string;
  starred?: boolean;
}

/** Whether a client row is listed, given the search words and the "Starred" filter. */
export function listedRow(r: StarRow, { needle = "", onlyStarred = false }: { needle?: string; onlyStarred?: boolean }): boolean {
  const n = needle.trim().toLowerCase();
  return (!n || r.name.toLowerCase().includes(n)) && (!onlyStarred || r.starred === true);
}

/** "5 starred": the count in the header line, for the clients listed that month. */
export const starredCountText = (rows: readonly { starred?: boolean }[]): string => `${rows.filter((r) => r.starred === true).length} starred`;
