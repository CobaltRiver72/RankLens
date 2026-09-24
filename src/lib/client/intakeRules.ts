// ---------------------------------------------------------------------------
// The rules an intake file has to satisfy, and the rules for matching a client
// in one to a project in the record.
//
// Separated from the storage in intake.ts so both can be checked without a
// database, because these are where the damage happens. Every guard below is
// a bug that shipped: a duplicate field id collapsed two answers onto one
// primary key and reported both as saved; an ambiguous client name attached a
// whole record to whichever project IndexedDB returned first; and an empty
// normalised key matched the first project carrying a stray space in a field
// nobody had filled in.
// ---------------------------------------------------------------------------

export interface IntakeAnswer {
  /** `${projectId}|${fieldId}` — a re-import corrects a row, never stacks one. */
  id: string;
  projectId: string;
  /** The slug the intake form used, kept so a row can be traced to its source —
   *  and so an import can tell "this project already holds someone else's
   *  answers" from "this is the same client again". */
  clientSlug: string;
  /** "Personal Information", "Paint Protection Film", … — the form's grouping. */
  section: string;
  /** The form's stable key: "ppfTurnaround", "coatPricing". The mapping hinges
   *  on this rather than on the label, which is prose and changes. */
  fieldId: string;
  /** The question as it was asked. Some are several sentences long. */
  fieldLabel: string;
  /** THE ANSWER, EXACTLY AS SUBMITTED. Never modified by anything in this app. */
  answer: string;
  /** When the client submitted it, from the form. */
  submittedAt?: string;
  /** The operator's own note about this answer. Separate on purpose — a note
   *  belongs beside testimony, never over it. */
  notes?: string;
  /** Whether the operator has acted on it. Their bookkeeping, not a fact. */
  applied?: boolean;
  /** Where the content of this answer was carried to, when it was carried:
   *  "business.foundingDate", "owner.gender". Provenance in the one direction
   *  that survives — the business record holds a value and no history, and
   *  without this nothing records that the value came from the client's own
   *  mouth rather than from somebody's guess. */
  appliedTo?: string;
  importedAt: number;
}

export function intakeAnswerId(projectId: string, fieldId: string): string {
  return `${projectId}|${fieldId}`;
}

/** Answers for one client, grouped the way the form asked them. */
export function bySection(rows: readonly IntakeAnswer[]): Map<string, IntakeAnswer[]> {
  const out = new Map<string, IntakeAnswer[]>();
  for (const r of rows) {
    if (!out.has(r.section)) out.set(r.section, []);
    out.get(r.section)!.push(r);
  }
  for (const list of out.values()) list.sort((a, b) => a.fieldLabel.localeCompare(b.fieldLabel));
  return out;
}

/**
 * Answers that say nothing.
 *
 * A client typing "n/a" has answered the question — the record keeps it, word
 * for word, because they did type it. But it should not be counted as content
 * or copied into a business record, so it is recognised rather than removed.
 * This is the predicate the CARRY step uses: carrying "No" into a published
 * field would publish the word "No" as a fact about the business.
 */
const EMPTYISH = new Set(["", "n/a", "na", "none", "no", "-", "—", "nothing", "not applicable"]);

export function saysNothing(answer: string): boolean {
  return EMPTYISH.has(String(answer ?? "").trim().toLowerCase());
}

/**
 * Answers with nothing to READ, which is a narrower thing.
 *
 * "No" to "any press coverage?" is not a fact to copy anywhere, so saysNothing
 * covers it — but it is a real reply the client gave, and the record view
 * greying it out like a blank would misrepresent the one thing this table
 * exists to preserve. Four of the first fifty-five answers are exactly that.
 */
const PLACEHOLDER = new Set(["", "n/a", "na", "-", "—", "nothing", "not applicable"]);

export function isPlaceholder(answer: string): boolean {
  return PLACEHOLDER.has(String(answer ?? "").trim().toLowerCase());
}

/** One client's answers as the import file carries them. */
export interface IntakeImportClient {
  /** Matched against the project — slug first, then name, then GMB/legal name. */
  clientSlug: string;
  clientName: string;
  answers: {
    section: string;
    fieldId: string;
    fieldLabel: string;
    /** Verbatim. The importer does not touch this. */
    answer: string;
    submittedAt?: string;
  }[];
}

export interface IntakeImportFile {
  format: "ranklens-intake-v1";
  exportedAt?: string;
  clients: IntakeImportClient[];
}

export type UnmatchedReason =
  /** No project's name, client, GMB name or legal name matches. */
  | "no-project"
  /** More than one project matches, so choosing would be a coin toss. */
  | "ambiguous"
  /** An earlier client in the same file already claimed this project. */
  | "project-taken"
  /**
   * The project matched, but it already holds answers filed under a DIFFERENT
   * slug. Writing would delete them, so it is not done on a name match: the
   * operator attaches by hand, which asks twice and says whose answers go.
   */
  | "project-held";

export interface IntakeImportOutcome {
  matched: {
    slug: string;
    project: string;
    added: number;
    updated: number;
    unchanged: number;
    /** Another client's answers were removed to make room for these. */
    replacedClient?: string;
    displaced?: number;
  }[];
  /** Carries the client itself, not just a count, so the operator can point it
   *  at a project by hand without re-loading the file. */
  unmatched: {
    slug: string;
    name: string;
    answers: number;
    reason: UnmatchedReason;
    /** For "ambiguous": the projects that matched, so the operator can see why. */
    candidates?: string[];
    /** For "project-held": the project it matched, so the attach card can
     *  start on it, and the slug whose answers are filed there now. */
    projectId?: string;
    heldBy?: string;
    client: IntakeImportClient;
  }[];
  totalAnswers: number;
}

// --- validation --------------------------------------------------------------

/**
 * Check a parsed file before a single row is written.
 *
 * REFUSES rather than coerces, everywhere. A numeric or missing answer is not
 * an answer this table can promise to preserve byte for byte, and quietly
 * turning 2022 into "2022" is the first step of exactly the tidying the table
 * exists to prevent. A duplicate fieldId is worse: two answers share one
 * primary key, bulkPut keeps the last, and the count still says both landed.
 */
export function validateIntakeFile(parsed: unknown): { file: IntakeImportFile } | { errors: string[] } {
  const errors: string[] = [];
  const p = parsed as Partial<IntakeImportFile> | null;

  if (!p || typeof p !== "object") return { errors: ["That file is not a JSON object."] };
  if (p.format !== "ranklens-intake-v1")
    return { errors: [`Not an intake file — format is ${JSON.stringify(p.format)}.`] };
  if (!Array.isArray(p.clients)) return { errors: ["The file has no `clients` array."] };
  if (p.clients.length === 0) return { errors: ["The file lists no clients."] };

  p.clients.forEach((c, ci) => {
    const who = c && typeof c.clientName === "string" && c.clientName ? ` (${c.clientName})` : "";
    const where = `client ${ci + 1}${who}`;
    if (!c || typeof c !== "object") {
      errors.push(`${where}: not an object.`);
      return;
    }
    // The slug is REQUIRED, not merely useful. It is stored on every row as the
    // answer's provenance, and it is what tells a later import "this is the
    // same client again" from "somebody else's answers are already here". Two
    // clients that both arrive without one compare as the same client, and the
    // first one's notes and ticks get written onto the second one's words.
    if (typeof c.clientSlug !== "string" || !c.clientSlug.trim())
      errors.push(`${where}: needs a clientSlug — it is what says whose answers these are.`);
    if (typeof c.clientName !== "string" || !c.clientName.trim())
      errors.push(`${where}: needs a clientName to match a project by.`);
    if (!Array.isArray(c.answers)) {
      errors.push(`${where}: has no answers array.`);
      return;
    }
    const seen = new Map<string, number>();
    c.answers.forEach((a, ai) => {
      const at = `${where}, answer ${ai + 1}`;
      if (!a || typeof a !== "object") {
        errors.push(`${at}: not an object.`);
        return;
      }
      for (const k of ["fieldId", "fieldLabel", "section", "answer"] as const) {
        if (typeof a[k] !== "string")
          errors.push(`${at}: ${k} is ${a[k] === undefined ? "missing" : typeof a[k]}, and must be a string.`);
      }
      if (a.submittedAt !== undefined && typeof a.submittedAt !== "string")
        errors.push(`${at}: submittedAt must be a string when present.`);
      if (typeof a.fieldId === "string") {
        if (!a.fieldId.trim()) errors.push(`${at}: fieldId is blank.`);
        const prev = seen.get(a.fieldId);
        if (prev !== undefined)
          errors.push(
            `${at}: fieldId "${a.fieldId}" is already used by answer ${prev + 1}. Two answers cannot share one field id — the second would silently replace the first.`,
          );
        else seen.set(a.fieldId, ai);
      }
    });
  });

  // Capped: a malformed file produces one error per row, and a wall of four
  // hundred identical lines tells the operator less than the first ten do.
  if (errors.length)
    return {
      errors: errors.slice(0, 10).concat(errors.length > 10 ? [`…and ${errors.length - 10} more.`] : []),
    };
  return { file: p as IntakeImportFile };
}

// --- matching ----------------------------------------------------------------

/** Strip to letters and digits. "Smith-Auto" and "Smith Auto" are one name. */
function norm(s: unknown): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Just the shape matchProject needs, so it can be tested without a database. */
export interface MatchableProject {
  id: string;
  name?: string;
  client?: string;
  business?: { gmbName?: string; legalName?: string };
}

/**
 * The project a client's answers belong to, or why there isn't one.
 *
 * EXACTLY ONE MATCH OR NOTHING. The sibling importer next door already refuses
 * an ambiguous name, on the grounds that "an ambiguous name is worse than no
 * match, because it writes a client's address onto the wrong client" — and
 * this writes something far less recoverable than an address.
 *
 * Empty keys are guarded on BOTH sides. norm() maps "", " ", "-" and any
 * non-Latin string to the same empty string, so without the guard a client
 * with no name matches the first project carrying a stray space in a field
 * nobody filled in.
 */
export function matchProject(
  c: Pick<IntakeImportClient, "clientSlug" | "clientName">,
  projects: readonly MatchableProject[],
): { project: MatchableProject } | { reason: "no-project" | "ambiguous"; candidates: string[] } {
  const wanted = [norm(c.clientSlug), norm(c.clientName)].filter(Boolean);
  if (wanted.length === 0) return { reason: "no-project", candidates: [] };

  const hits = projects.filter((p) =>
    [p.name, p.client, p.business?.gmbName, p.business?.legalName]
      .map(norm)
      .filter(Boolean)
      .some((k) => wanted.includes(k)),
  );
  if (hits.length === 1) return { project: hits[0] };
  if (hits.length === 0) return { reason: "no-project", candidates: [] };
  return { reason: "ambiguous", candidates: hits.map(projectLabel) };
}

/** A project's display name. `||` not `??`: an empty string is not a name, and
 *  a report line reading " : 25 new" names nobody. */
export function projectLabel(p: MatchableProject): string {
  return p.client || p.name || p.id;
}
