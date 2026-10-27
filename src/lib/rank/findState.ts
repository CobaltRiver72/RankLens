// ---------------------------------------------------------------------------
// Where a tracked keyword is NOT found, so the owner sees it at a glance and re-checks only what can still change (2026-10-16):
//   Google, read N deep (N < 100) and not found   → "Not in Google's top N": re-check Google deeper (Maps is left alone if it shows there)
//   Google, read 100 deep and not found           → "Not in Google's top 100": nothing deeper to read
//   Google Maps, not found                         → "Not in Maps' top 100": a Maps check always reads 100 (it costs the same as 20)
//   Not in Google's top 100 AND not in Maps' top 100 → "Not ranking": not ranking for this keyword anywhere RankLens looks
// A place not checked yet says nothing.
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

export interface FindInput {
  /** The latest Google check: the client's position (null = not found), and how many results it read. Undefined: no check yet. */
  google?: { position: number | null; depth: number } | null;
  /** The latest Google Maps check: the client's position (null = not found). Undefined: no Maps check. */
  maps?: { position: number | null; depth: number } | null;
  /**
   * The keyword was read to the top 100 and not found, then its depth went back to the client's (adaptive depth, kind "gone"): the checks now
   * read less, but it is known not to be in the top 100, so a missing Google place says so instead of offering a deeper re-check.
   */
  notIn100?: boolean;
}

export interface FindState {
  /** Google read less than 100 and did not find it: a deeper Google check can still find it. */
  googleDeeper: boolean;
  /** Not in Google's results at all (whatever the depth read). */
  googleMissing: boolean;
  /** Not in Google Maps' businesses (read 100 deep). */
  mapsMissing: boolean;
  /** Not in Google's top 100 and not in Maps' top 100: not ranking for it. */
  notRanking: boolean;
  /** One short label for the row, or null when nothing is missing. */
  label: string | null;
}

export const FULL_DEPTH = 100;

export function findState({ google: read, maps, notIn100 }: FindInput): FindState {
  const google = read && notIn100 && read.position == null ? { ...read, depth: FULL_DEPTH } : read;
  const googleMissing = !!google && google.position == null;
  const googleDeeper = googleMissing && google!.depth < FULL_DEPTH;
  const mapsMissing = !!maps && maps.position == null;
  const notRanking = googleMissing && !googleDeeper && mapsMissing;
  const label = notRanking
    ? "Not ranking (Google and Maps top 100)"
    : googleDeeper && mapsMissing
      ? `Not in Google's top ${google!.depth} or Maps' top ${maps!.depth}`
      : googleDeeper
        ? `Not in Google's top ${google!.depth}`
        : googleMissing
          ? `Not in Google's top ${google!.depth}`
          : mapsMissing
            ? `Not in Maps' top ${maps!.depth}`
            : null;
  return { googleDeeper, googleMissing, mapsMissing, notRanking, label };
}

/** The depth a deeper Google re-check should read: the next useful step above what was read. */
export const deeperDepth = (read: number) => (read < 50 ? 50 : FULL_DEPTH);
