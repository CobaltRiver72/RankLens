// Standalone check of how an intake answer is read before it is written.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/carry_check.ts
//
// Only the readers are exercised here — the writers need a database. The
// readers are the part worth testing: they decide what a client's sentence
// "means", and getting that confidently wrong is how a warranty term became a
// three-dollar price elsewhere in this codebase. Every string below is
// invented; no client's real answer is committed.
import { targetFor } from "@/lib/client/carry";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
const plan = (fieldId: string, answer: string) => targetFor(fieldId)?.plan(answer);
const shown = (fieldId: string, answer: string) => {
  const p = plan(fieldId, answer);
  return p && p.ok ? p.shown : undefined;
};

console.log("founding date");
assert(shown("founded", "1996-03-01") === "1996-03-01", "a full ISO date carries");
assert(shown("founded", "2022") === "2022", "a bare year carries");
assert(plan("founded", "March 1996")?.ok === false, "prose is refused rather than guessed at");
assert(plan("founded", "we opened in the nineties")?.ok === false, "so is a sentence");

console.log("employee count");
assert(shown("employees", "2 to 5") === "2 to 5", "a range stays a range");
assert(shown("employees", "2-5") === "2 to 5", "a dash is the same range");
assert(shown("employees", "12") === "12", "an exact count is exact");
assert(shown("employees", "12+") === "12 or more", "a floor keeps its open end");
assert(plan("employees", "a handful")?.ok === false, "prose is refused");
assert(plan("employees", "2 to 5 in summer, 2 in winter")?.ok === false, "a sentence with numbers is still refused");

console.log("owner name");
assert(shown("fullName", "Marisol Vega") === "Marisol / Vega", "two words split into given and family");
assert((shown("fullName", "Marisol ") ?? "").startsWith("Marisol"), "a trailing space does not make a surname");
assert((shown("fullName", "Marisol ") ?? "").includes("display name"), "and one word is recorded as what they go by");
assert(shown("fullName", "Ana Maria de Souza") === "Ana / Maria de Souza", "everything after the first word is the surname");

console.log("things that say nothing are never carried");
for (const [f, a] of [["gender", "n/a"], ["gender", "none"], ["ppfTurnaround", "No"], ["ppfTurnaround", "-"]]) {
  assert(plan(f, a)?.ok === false, `'${a}' is not written into ${f}`);
}

console.log("per-service answers know they need a service");
for (const f of ["ppfTurnaround", "coatTurnaround", "tintTurnaround"]) {
  assert(targetFor(f)?.needsService === true, `${f} asks which service it belongs to`);
  assert(shown(f, "1 to 2 days") === "1 to 2 days", `${f} keeps the answer verbatim`);
}
assert(shown("ppfTurnaround", "3 to 6 Days ") === "3 to 6 Days", "reading trims, and the stored answer is untouched");

console.log("most field ids map to nothing, on purpose");
for (const f of ["coatTiers", "ppfPackages", "tintWarranty", "coatPricing", "chameleonColors", "aboutNotes", "dob", "photo", "education", "pressCompany"]) {
  assert(targetFor(f) === undefined, `${f} has no automatic target`);
}

console.log(failures === 0 ? "\nAll carry checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
