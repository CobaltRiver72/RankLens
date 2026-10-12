// A prompt whose wording is edited becomes a new question with its own id, so a cycle's "lost / gained" never compares answers
// to two different questions (#56). Run: node test/ai_prompt_ids_check.mjs
import assert from "node:assert/strict";
import { promptId, withPromptIds } from "../src/lib/ai/prompts.ts";

const p = (text, extra = {}) => ({ id: promptId(text), text, kind: "commercial", starred: false, active: true, createdAt: 1, ...extra });
const saved = [p("best ceramic coating in naples fl"), p("who does ppf in naples")];

const same = withPromptIds(saved, saved);
assert.deepEqual(same.map((x) => x.id), saved.map((x) => x.id), "nothing reworded: the ids stay");

const edited = withPromptIds([{ ...saved[0], text: "best ceramic coating in bonita springs fl" }, saved[1]], saved);
assert.equal(edited[0].id, promptId("best ceramic coating in bonita springs fl"), "a reworded prompt takes its new wording's id");
assert.equal(edited[1].id, saved[1].id, "the other prompt is untouched");

const spacing = withPromptIds([{ ...saved[0], text: "Best  ceramic coating in Naples FL" }], saved);
assert.equal(spacing[0].id, saved[0].id, "case and spacing are not a new question");

const added = withPromptIds([...saved, { ...p("x"), id: promptId("new 123"), text: "top tint shop near me" }], saved);
assert.equal(added[2].id, promptId("top tint shop near me"), "a new prompt is saved under its wording's id");

const legacy = { ...saved[0], id: "ai|legacy" };
assert.equal(withPromptIds([legacy], [legacy])[0].id, "ai|legacy", "an old id that was never reworded here is kept, history and all");
console.log("  ✓ reworded AI prompts get a new id; unchanged ones keep theirs");
