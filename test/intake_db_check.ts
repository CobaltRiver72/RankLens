// The intake writer against a real (in-memory) database.
//
// intake_check.ts covers the rules; this covers what actually lands in the
// table, because every bug this feature has had was invisible to the counters
// the importer reported. Answers were destroyed while the outcome said
// "saved", one client's notes were written onto another client's words, and a
// second client attached to an occupied project left a blend of two
// businesses' testimony under one slug.
//
// SAFETY: fake-indexeddb, gone when this process exits. Every client invented.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/intake_db_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { attachIntakeClient, importIntake, annotateAnswer, markApplied, clearIntakeForProject } from "@/lib/client/intake";
import type { IntakeImportClient } from "@/lib/client/intakeRules";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

const answer = (fieldId: string, text: string, submittedAt?: string) => ({
  section: "Company Information",
  fieldId,
  fieldLabel: `Question ${fieldId}`,
  answer: text,
  submittedAt,
});

const APEX: IntakeImportClient = {
  clientSlug: "apex-auto",
  clientName: "Apex Auto",
  answers: [answer("founded", "1996-03-01", "2026-01-01T00:00:00Z"), answer("employees", "2 to 5"), answer("ppfBrand", "Acme Film")],
};
const BOREAL: IntakeImportClient = {
  clientSlug: "boreal-tint",
  clientName: "Boreal Tint",
  // Shares two field ids with Apex and adds one of its own.
  answers: [answer("founded", "2011-06-01"), answer("employees", "12"), answer("tintBrand", "Other Film")],
};

async function reset(): Promise<void> {
  await db.delete();
  await db.open();
  await db.project.bulkPut([
    { id: "p1", name: "Apex Auto", client: "apexauto.example", createdAt: 0 },
    { id: "p2", name: "Boreal Tint", client: "borealtint.example", createdAt: 0 },
  ] as never);
}

const rows = (projectId: string) => db.intakeAnswer.where("projectId").equals(projectId).toArray();

async function main(): Promise<void> {
  console.log("a straight import stores every answer verbatim");
  await reset();
  {
    const out = await importIntake({ format: "ranklens-intake-v1", clients: [APEX] });
    assert(out.matched.length === 1 && out.matched[0].added === 3, "all three answers land");
    const got = await rows("p1");
    assert(got.length === 3, "three rows");
    for (const a of APEX.answers) {
      const r = got.find((x) => x.fieldId === a.fieldId)!;
      assert(r.answer === a.answer, `${a.fieldId} stored byte for byte`);
    }
  }

  console.log("\nthe operator's marks survive a re-import of the SAME client");
  {
    const id = "p1|founded";
    await annotateAnswer(id, "check this against the state register");
    await markApplied(id, true);
    await importIntake({ format: "ranklens-intake-v1", clients: [APEX] });
    const r = (await db.intakeAnswer.get(id))!;
    assert(r.notes === "check this against the state register", "the note is still there");
    assert(r.applied === true, "and the tick");
  }

  console.log("\na later file that omits the timestamp does not erase it");
  {
    const stripped: IntakeImportClient = { ...APEX, answers: APEX.answers.map((a) => ({ ...a, submittedAt: undefined, answer: a.answer + " " })) };
    await attachIntakeClient("p1", stripped);
    const r = (await db.intakeAnswer.get("p1|founded"))!;
    assert(r.submittedAt === "2026-01-01T00:00:00Z", "when the client said it is not lost to a re-export");
    assert(r.answer === "1996-03-01 ", "and the new text, trailing space and all, is what is stored");
  }

  console.log("\nattaching a different client REPLACES — it does not blend");
  await reset();
  {
    await attachIntakeClient("p1", APEX);
    await annotateAnswer("p1|founded", "Apex's note");
    const out = await attachIntakeClient("p1", BOREAL);
    assert(out.replacedClient === "apex-auto", "the outcome names whose record was replaced");
    assert(out.displaced === 3, "and how many answers were removed");
    const got = await rows("p1");
    assert(got.length === 3, `the project holds exactly Boreal's three answers (got ${got.length})`);
    assert(got.every((r) => r.clientSlug === "boreal-tint"), "all filed as Boreal");
    assert(!got.some((r) => r.fieldId === "ppfBrand"), "Apex's non-overlapping answer did NOT survive as a stray");
    assert(got.every((r) => r.notes === undefined), "and none of Apex's notes were grafted onto Boreal's words");
    assert((await db.intakeAnswer.get("p1|founded"))!.answer === "2011-06-01", "the shared field holds Boreal's answer");
  }

  console.log("\ntwo clients resolving to one project: the second is refused, not written");
  await reset();
  {
    const twin: IntakeImportClient = { ...BOREAL, clientName: "Apex Auto", clientSlug: "apex-auto-2" };
    const out = await importIntake({ format: "ranklens-intake-v1", clients: [APEX, twin] });
    assert(out.matched.length === 1, "only one client is written");
    assert(out.unmatched.length === 1 && out.unmatched[0].reason === "project-taken", "the second is reported as project-taken");
    const got = await rows("p1");
    assert(got.length === 3 && got.every((r) => r.clientSlug === "apex-auto"), "and the first client's record is intact");
  }

  console.log("\nan ambiguous name writes nothing at all");
  await reset();
  {
    await db.project.put({ id: "p3", name: "Apex-Auto", client: "apex-auto.example", createdAt: 0 } as never);
    const out = await importIntake({ format: "ranklens-intake-v1", clients: [APEX] });
    assert(out.matched.length === 0, "nothing is written");
    assert(out.unmatched[0]?.reason === "ambiguous", "and the operator is told it was ambiguous");
    assert((await db.intakeAnswer.count()) === 0, "no row landed on either candidate");
  }

  console.log("\nclearing is the undo for a misattribution");
  await reset();
  {
    await attachIntakeClient("p1", APEX);
    const n = await clearIntakeForProject("p1");
    assert(n === 3, "every answer for that project is removed");
    assert((await rows("p1")).length === 0, "and the tab is empty again");
  }

  await db.delete();
  console.log(failures === 0 ? "\nAll intake (db) checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
