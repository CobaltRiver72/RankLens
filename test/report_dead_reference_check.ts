// FIX 17: "Your October baseline near the top…" stays only when a baseline section heading is really above it (Eclipse Auto Pros, 2026-11-13).
import fs from "node:fs"; import assert from "node:assert/strict";
import { dropDeadReferences } from "../src/lib/report/layoutV2.ts";
const s = "These are your Google results from late October. Your October baseline near the top shows the newest check, so a few searches differ.";
const below = `<nav>Your October baseline</nav><section><p>${s}</p></section><section><h2>Your October baseline on the Google map</h2></section>`;
assert.equal(dropDeadReferences(below, new Set()).includes("baseline near the top"), false, "baseline only below: the pointer goes");
const above = `<section><h2>Your October baseline</h2></section><section><p>${s}</p></section>`;
assert.equal(dropDeadReferences(above, new Set()).includes("baseline near the top"), true, "baseline heading above: it stays");
// The AI guard can remove the only baseline heading above (an AI-off client): checked on the page as it ends up.
const afterAi = `<section><p>${s}</p></section><section><h2>Your October baseline on the Google map</h2></section>`;
assert.equal(dropDeadReferences(afterAi, new Set()).includes("baseline near the top"), false);
console.log("ok");
