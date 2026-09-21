// Standalone check of the intake file rules and the client matcher (no Dexie).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/intake_check.ts
//
// Every case here is a bug that shipped once. This table holds the only data
// in the app nobody can re-fetch — what a client typed into a form — and all
// three of the first version's failures destroyed answers while reporting
// success.
import { validateIntakeFile, matchProject, intakeAnswerId, saysNothing, isPlaceholder } from "@/lib/client/intakeRules";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

const answer = (fieldId: string, text = "yes") => ({
  section: "Company Information",
  fieldId,
  fieldLabel: "A question",
  answer: text,
});
const file = (answers: unknown[], slug = "acme-auto", name = "Acme Auto") => ({
  format: "ranklens-intake-v1",
  clients: [{ clientSlug: slug, clientName: name, answers }],
});

console.log("a well-formed file passes");
{
  const r = validateIntakeFile(file([answer("founded"), answer("employees")]));
  assert("file" in r, "two distinct field ids are accepted");
}

console.log("duplicate and missing field ids are refused, not silently collapsed");
{
  const r = validateIntakeFile(file([answer("founded", "1996"), answer("founded", "1997")]));
  assert("errors" in r, "a repeated field id refuses the whole file");
  assert(
    "errors" in r && r.errors.some((e) => e.includes("already used")),
    "and the error says which answer it collides with",
  );
}
{
  const r = validateIntakeFile(file([{ section: "s", fieldLabel: "l", answer: "a" }]));
  assert("errors" in r, "a missing fieldId refuses the file");
}
{
  const r = validateIntakeFile(file([answer("  ")]));
  assert("errors" in r, "a blank fieldId refuses the file");
}
assert(intakeAnswerId("p", "undefined") === "p|undefined", "the id is the pair, so a missing id would collide");

console.log("a non-string answer is refused rather than coerced");
for (const bad of [2022, null, true, { a: 1 }, ["x"]]) {
  const r = validateIntakeFile(file([{ section: "s", fieldId: "f", fieldLabel: "l", answer: bad }]));
  assert("errors" in r, `answer of type ${Array.isArray(bad) ? "array" : typeof bad} is refused`);
}
{
  const r = validateIntakeFile(file([{ section: "s", fieldId: "f", fieldLabel: 7, answer: "a" }]));
  assert("errors" in r, "a non-string fieldLabel is refused");
}

console.log("the wrapper itself is checked");
assert("errors" in validateIntakeFile(null), "null is refused");
assert("errors" in validateIntakeFile({ format: "something-else", clients: [] }), "a foreign format is refused");
assert("errors" in validateIntakeFile({ format: "ranklens-intake-v1" }), "a missing clients array is refused");
assert("errors" in validateIntakeFile({ format: "ranklens-intake-v1", clients: [] }), "an empty file is refused");

console.log("the matcher takes exactly one hit or nothing");
const PROJECTS = [
  { id: "p1", name: "Acme Tint GA", client: "acmetint.com", business: { gmbName: "Acme Auto" } },
  { id: "p2", name: "Other Shop", client: "other.com" },
];
{
  const m = matchProject({ clientSlug: "acme-auto", clientName: "Acme Auto" }, PROJECTS);
  assert("project" in m && m.project.id === "p1", "matches on gmbName when the project name differs");
}
{
  const m = matchProject({ clientSlug: "nobody", clientName: "Nobody Ltd" }, PROJECTS);
  assert("reason" in m && m.reason === "no-project", "no match reports no-project");
}
{
  const dupes = [
    { id: "a", name: "Smith Auto" },
    { id: "b", name: "Smith-Auto" },
  ];
  const m = matchProject({ clientSlug: "smith-auto", clientName: "Smith Auto" }, dupes);
  assert("reason" in m && m.reason === "ambiguous", "two projects with the same normalised name refuse to match");
  assert("reason" in m && (m.candidates ?? []).length === 2, "and both candidates are named so the operator can see why");
}

console.log("an empty normalised key never matches anything");
{
  const junk = [{ id: "j", name: " ", client: "-", business: { gmbName: "—" } }];
  const m = matchProject({ clientSlug: "", clientName: "" }, junk);
  assert("reason" in m && m.reason === "no-project", "an unnamed client matches no project");
  const m2 = matchProject({ clientSlug: "?", clientName: "???" }, junk);
  assert("reason" in m2 && m2.reason === "no-project", "a punctuation-only name matches no punctuation-only project");
  const m3 = matchProject({ clientSlug: "东京", clientName: "东京" }, junk);
  assert("reason" in m3 && m3.reason === "no-project", "a non-Latin name does not collapse onto a blank project");
}

console.log("the two emptiness predicates stay different on purpose");
assert(saysNothing("No") && !isPlaceholder("No"), "'No' is not a fact to carry, but it IS an answer to show");
assert(saysNothing("n/a") && isPlaceholder("n/a"), "'n/a' is both");
assert(!saysNothing("Marisol ") && !isPlaceholder("Marisol "), "a real answer with a trailing space is neither");

console.log(failures === 0 ? "\nAll intake checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
