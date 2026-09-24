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
// THE IMPORTER IS THE ONLY THING THAT CAN BREAK THAT INVARIANT, and the first
// version of it did, three ways. Two answers sharing a fieldId collapsed onto
// one primary key and the loser was destroyed while the report counted it as
// saved. An ambiguous client name attached a whole record to whichever project
// IndexedDB happened to return first. And attaching a second client to a
// project that already held answers replaced every one of them and carried the
// first client's notes and ticks forward onto the second client's testimony.
// None of the three showed as an error. Everything below that looks
// over-defensive is one of them.
//
// SYNCED AND EXPORTED, unlike rankFact. This is the most irreplaceable data in
// the app: Search Console will hand back a rank history, and nobody will hand
// back what a client said in September.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import {
  intakeAnswerId,
  type IntakeAnswer,
  type IntakeImportClient,
  type IntakeImportFile,
  type IntakeImportOutcome,
  matchProject,
  projectLabel,
  type MatchableProject,
} from "@/lib/client/intakeRules";

// The rules live next door so they can be tested without a database; every
// consumer still imports the whole feature from this one module.
export * from "@/lib/client/intakeRules";

// --- writing -----------------------------------------------------------------

export interface AttachOutcome {
  added: number;
  updated: number;
  unchanged: number;
  /** Set when the project already held a DIFFERENT client's answers. The write
   *  still happened; the operator needs to know whose record they replaced. */
  replacedClient?: string;
  /** How many of that other client's answers were removed to make room. */
  displaced?: number;
}

/**
 * Write one client's answers against one project.
 *
 * The only thing that ever writes an answer, used both by the name matcher and
 * by the operator attaching a client by hand. One code path because there is
 * one rule: the answer goes in untouched, and a second import of the same
 * answer is a no-op rather than a churn of identical writes.
 *
 * `fieldId` is a property of the FORM, not of the client — every client sent
 * the same form has the same field ids — and the primary key has no client
 * component. So attaching client B to a project already holding client A
 * collides on EVERY row, not a stray few. When that happens the notes and the
 * ticks are NOT carried across: they are A's judgements about A's answers, and
 * grafting them onto B's testimony is a lie with a tick beside it.
 */
export async function attachIntakeClient(
  projectId: string,
  c: IntakeImportClient,
): Promise<AttachOutcome> {
  const answers = c.answers ?? [];

  // If this project already holds a DIFFERENT client's answers, they go first.
  //
  // Field ids belong to the FORM, so two clients sent the same form overlap on
  // most of them but not all — and writing B over A left A's non-overlapping
  // answers behind. The project then held a blend of two businesses' testimony
  // under one client's slug, which is worse than either being wrong: nothing
  // on screen says which sentence belongs to whom, and no later import can
  // untangle it. Replacing means replacing.
  const held = await db.intakeAnswer.where("projectId").equals(projectId).toArray();
  const slugNow = (c.clientSlug ?? "").trim();
  const other = held.find((r) => (r.clientSlug ?? "").trim() !== slugNow || !slugNow);
  let displaced: number | undefined;
  let displacedClient: string | undefined;
  if (held.length > 0 && other) {
    displacedClient = other.clientSlug || "an unidentified client";
    displaced = held.length;
    await db.intakeAnswer.where("projectId").equals(projectId).delete();
  }
  const ids = answers.map((a) => intakeAnswerId(projectId, a.fieldId));
  const existing = await db.intakeAnswer.bulkGet(ids);
  const now = Date.now();
  const rows: IntakeAnswer[] = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let replacedClient: string | undefined;

  // An unidentified slug matches nothing, INCLUDING another unidentified one.
  // Comparing two blanks as equal is how one client's notes and ticks came to
  // be grafted onto another client's testimony, with the import reporting a
  // routine "0 new, 55 changed" and no warning at all.
  const slug = (c.clientSlug ?? "").trim();

  answers.forEach((a, i) => {
    const was = existing[i];
    // Same field id, different client: this row is somebody else's answer.
    const sameClient = !was || (!!slug && (was.clientSlug ?? "").trim() === slug);
    if (was && !sameClient) replacedClient = was.clientSlug || "an unidentified client";

    if (was && sameClient && was.answer === a.answer) {
      unchanged++;
      return;
    }
    if (was) updated++;
    else added++;
    // The tick and the "carried into business.foundingDate" stamp are about the
    // WORDS they were made against. When the client re-words an answer they
    // no longer describe it: the record still holds what the old wording said,
    // and a stamp beside the new one claims it came from there. So a changed
    // answer comes back unticked. Whitespace alone is not a re-wording — a
    // re-export that adds a trailing space has changed nothing anyone acted on.
    const reworded =
      !!was && was.answer.replace(/\s+/g, " ").trim() !== a.answer.replace(/\s+/g, " ").trim();
    const keepMarks = sameClient && !reworded;
    rows.push({
      id: ids[i],
      projectId,
      clientSlug: c.clientSlug,
      section: a.section,
      fieldId: a.fieldId,
      fieldLabel: a.fieldLabel,
      answer: a.answer, // verbatim, untouched
      // A later export that omits the timestamp must not erase the one already
      // held: WHEN the client said it is exactly the class of fact this table
      // exists for, and nothing else in the world still knows it.
      submittedAt: a.submittedAt ?? (sameClient ? was?.submittedAt : undefined),
      // The operator's own marks survive a re-import of the SAME client only —
      // the note always, since it is theirs; the tick only while the words it
      // was made against are still the words.
      notes: sameClient ? was?.notes : undefined,
      applied: keepMarks ? was?.applied : undefined,
      appliedTo: keepMarks ? was?.appliedTo : undefined,
      importedAt: now,
    });
  });

  if (rows.length > 0) await db.intakeAnswer.bulkPut(rows);
  return {
    added,
    updated,
    unchanged,
    replacedClient: displacedClient ?? replacedClient,
    displaced,
  };
}

/**
 * Load intake answers against existing projects.
 *
 * An answer already stored is REPLACED only when the incoming text differs,
 * which makes a re-import of the same export a no-op rather than a churn of
 * identical writes.
 *
 * A client with no project is reported, never guessed at — the report carries
 * the client itself so the operator can point it at a project by hand.
 * Creating a project is a decision with consequences elsewhere in the app, and
 * an importer is not the place to make it silently.
 *
 * Two clients in one file that resolve to the SAME project are not both
 * written. The second would replace the first on every shared field id, and
 * the report would read as two successful imports.
 */
export async function importIntake(file: IntakeImportFile): Promise<IntakeImportOutcome> {
  const projects = (await db.project.toArray()) as unknown as MatchableProject[];
  const outcome: IntakeImportOutcome = { matched: [], unmatched: [], totalAnswers: 0 };
  const claimed = new Set<string>();

  for (const c of file.clients ?? []) {
    outcome.totalAnswers += c.answers?.length ?? 0;
    const m = matchProject(c, projects);

    if ("reason" in m) {
      outcome.unmatched.push({
        slug: c.clientSlug,
        name: c.clientName,
        answers: c.answers?.length ?? 0,
        reason: m.reason,
        candidates: m.candidates.length ? m.candidates : undefined,
        client: c,
      });
      continue;
    }
    if (claimed.has(m.project.id)) {
      outcome.unmatched.push({
        slug: c.clientSlug,
        name: c.clientName,
        answers: c.answers?.length ?? 0,
        reason: "project-taken",
        client: c,
      });
      continue;
    }
    claimed.add(m.project.id);

    // A project already holding a DIFFERENT client's answers is not written on
    // a name match. attachIntakeClient would delete every one of them — notes
    // and ticks with them — and the only sign was a WARNING in the report
    // afterwards. The likeliest cause is harmless-looking: the form's slug for
    // the same client changed between two exports. The hand-attach path asks
    // twice and names whose answers go; this sends the client there instead.
    const held = await db.intakeAnswer.where("projectId").equals(m.project.id).toArray();
    const slugNow = (c.clientSlug ?? "").trim();
    const other = held.find((r) => (r.clientSlug ?? "").trim() !== slugNow || !slugNow);
    if (other) {
      outcome.unmatched.push({
        slug: c.clientSlug,
        name: c.clientName,
        answers: c.answers?.length ?? 0,
        reason: "project-held",
        candidates: [projectLabel(m.project)],
        projectId: m.project.id,
        heldBy: other.clientSlug || "an unidentified client",
        client: c,
      });
      continue;
    }

    const counts = await attachIntakeClient(m.project.id, c);
    outcome.matched.push({ slug: c.clientSlug, project: projectLabel(m.project), ...counts });
  }

  return outcome;
}

// --- the operator's own marks -------------------------------------------------

/** The operator's note against an answer. Never touches the answer itself. */
export async function annotateAnswer(id: string, notes: string): Promise<void> {
  await db.intakeAnswer.update(id, { notes: notes.trim() || undefined });
}

/** Their bookkeeping on whether they have acted on an answer. */
export async function markApplied(id: string, applied: boolean): Promise<void> {
  await db.intakeAnswer.update(id, { applied });
}

/**
 * Remove every intake answer held against one project.
 *
 * The undo for a misattachment. Without it, answers written onto the wrong
 * client could only be cleared by deleting the whole project — paying the rank
 * history, the crawl and the game plan to fix a filing mistake.
 */
export async function clearIntakeForProject(projectId: string): Promise<number> {
  return db.intakeAnswer.where("projectId").equals(projectId).delete();
}

/** Which client's answers a project currently holds, if any. */
export async function intakeClientOf(
  projectId: string,
): Promise<{ slug: string; answers: number } | undefined> {
  const rows = await db.intakeAnswer.where("projectId").equals(projectId).toArray();
  if (rows.length === 0) return undefined;
  return { slug: rows[0].clientSlug, answers: rows.length };
}
