// ---------------------------------------------------------------------------
// What the client actually said.
//
// These are answers a business owner typed into an intake form about their own
// business — turnaround times, warranty terms, which film lines they really
// install, what each package covers. Nothing else in RankLens holds facts of
// that kind, and nothing else can: a crawler cannot know them and neither can
// this app. They exist because somebody asked and somebody answered.
//
// STORED VERBATIM, AND NEVER EDITED HERE. The answer is kept byte for byte as
// it was submitted — not trimmed, not title-cased, not normalised, not parsed
// into something tidier. An intake answer is testimony about a business, and
// the operator's explicit requirement is that it survive word for word so it
// is still there in a year when somebody asks what the client originally said.
//
// So this table is a RECORD, not a working field. Anything derived from an
// answer — a price, a warranty, a brand list — is written into the business,
// owner or service record as a SEPARATE act, leaving this untouched. If a
// derivation is wrong it gets corrected there; the answer it came from does
// not move. The operator's own annotations go in `notes`, beside the answer
// rather than over it.
//
// SYNCED AND EXPORTED, unlike rankFact. This is the most irreplaceable data in
// the app: Search Console will hand back a rank history, and nobody will hand
// back what a client said in September.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

export interface IntakeAnswer {
  /** `${projectId}|${fieldId}` — a re-import corrects a row, never stacks one. */
  id: string;
  projectId: string;
  /** The slug the intake form used, kept so a row can be traced to its source. */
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
 * greying it out like a blank would misrepresent the only thing this table
 * exists to preserve. Four of the first fifty-five answers are exactly that.
 */
const PLACEHOLDER = new Set(["", "n/a", "na", "-", "—", "nothing", "not applicable"]);

export function isPlaceholder(answer: string): boolean {
  return PLACEHOLDER.has(String(answer ?? "").trim().toLowerCase());
}

/** One client's answers as the import file carries them. */
export interface IntakeImportClient {
  /** Matched against the project — slug first, then name, then domain. */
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

export interface IntakeImportOutcome {
  matched: { slug: string; project: string; added: number; updated: number; unchanged: number }[];
  /** Carries the client itself, not just a count, so the operator can point it
   *  at a project by hand without re-loading the file. */
  unmatched: { slug: string; name: string; answers: number; client: IntakeImportClient }[];
  totalAnswers: number;
}

/**
 * Write one client's answers against one project.
 *
 * The only thing that ever writes this table, used both by the name matcher
 * and by the operator attaching a client by hand. There is one code path
 * because there is one rule: the answer goes in untouched, and a second import
 * of the same answer is a no-op rather than a churn of identical writes.
 */
export async function attachIntakeClient(
  projectId: string,
  c: IntakeImportClient,
): Promise<{ added: number; updated: number; unchanged: number }> {
  const answers = c.answers ?? [];
  const ids = answers.map((a) => intakeAnswerId(projectId, a.fieldId));
  const existing = await db.intakeAnswer.bulkGet(ids);
  const now = Date.now();
  const rows: IntakeAnswer[] = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  answers.forEach((a, i) => {
    const was = existing[i];
    if (was && was.answer === a.answer) { unchanged++; return; }
    if (was) updated++;
    else added++;
    rows.push({
      id: ids[i],
      projectId,
      clientSlug: c.clientSlug,
      section: a.section,
      fieldId: a.fieldId,
      fieldLabel: a.fieldLabel,
      answer: a.answer, // verbatim, untouched
      submittedAt: a.submittedAt,
      // The operator's own marks survive a re-import.
      notes: was?.notes,
      applied: was?.applied,
      importedAt: now,
    });
  });

  if (rows.length > 0) await db.intakeAnswer.bulkPut(rows);
  return { added, updated, unchanged };
}

/**
 * Load intake answers against existing projects.
 *
 * An answer already stored is REPLACED only when the incoming text differs,
 * which makes a re-import of the same export a no-op rather than a churn of
 * identical writes. `notes` and `applied` are the operator's and are carried
 * across untouched — re-importing must never cost them their annotations.
 *
 * A client with no project is reported, never guessed at — the report carries
 * the client itself so the operator can point it at a project by hand. Creating
 * a project is a decision with consequences elsewhere in the app, and an
 * importer is not the place to make it silently.
 */
export async function importIntake(file: IntakeImportFile): Promise<IntakeImportOutcome> {
  const projects = await db.project.toArray();
  const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

  const findProject = (c: IntakeImportClient) => {
    const wantSlug = norm(c.clientSlug);
    const wantName = norm(c.clientName);
    return projects.find((p) => {
      const candidates = [p.name, p.client, p.business?.gmbName, p.business?.legalName]
        .filter(Boolean)
        .map((x) => norm(String(x)));
      return candidates.some((x) => x === wantSlug || x === wantName);
    });
  };

  const outcome: IntakeImportOutcome = { matched: [], unmatched: [], totalAnswers: 0 };

  for (const c of file.clients ?? []) {
    outcome.totalAnswers += c.answers?.length ?? 0;
    const project = findProject(c);
    if (!project) {
      outcome.unmatched.push({
        slug: c.clientSlug,
        name: c.clientName,
        answers: c.answers?.length ?? 0,
        client: c,
      });
      continue;
    }

    const counts = await attachIntakeClient(project.id, c);
    outcome.matched.push({
      slug: c.clientSlug,
      project: project.client ?? project.name ?? project.id,
      ...counts,
    });
  }

  return outcome;
}

/** The operator's note against an answer. Never touches the answer itself. */
export async function annotateAnswer(id: string, notes: string): Promise<void> {
  await db.intakeAnswer.update(id, { notes: notes.trim() || undefined });
}

/** Their bookkeeping on whether they have acted on an answer. */
export async function markApplied(id: string, applied: boolean): Promise<void> {
  await db.intakeAnswer.update(id, { applied });
}
