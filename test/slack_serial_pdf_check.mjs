// Two PDFs asked in one message ("share approved PDFs of these clients") used to clash: the second hit "PDF maker busy" and failed.
// serialPdf makes them one at a time and waits when the maker is busy. Run: node test/slack_serial_pdf_check.mjs
import assert from "node:assert/strict";
import { serialPdf } from "../server/slackTools.mjs";
let busy = false, maxAtOnce = 0, atOnce = 0, outsideBusy = 2;
const make = async (c) => {
  if (outsideBusy-- > 0) throw Object.assign(new Error("busy"), { status: 429 }); // another job (the monthly pass) holds the maker
  assert.equal(busy, false, "never two at once");
  busy = true; atOnce++; maxAtOnce = Math.max(maxAtOnce, atOnce);
  await new Promise((r) => setTimeout(r, 5));
  busy = false; atOnce--;
  return { bytes: Buffer.from(c), stored: { status: "approved" } };
};
const one = serialPdf(make, { waitMs: 1 });
const [a, b] = await Promise.all([one("deco"), one("soflo")]);
assert.equal(String(a.bytes), "deco");
assert.equal(String(b.bytes), "soflo");
assert.equal(maxAtOnce, 1);
const failing = serialPdf(async () => { throw Object.assign(new Error("busy"), { status: 429 }); }, { tries: 3, waitMs: 1 });
await assert.rejects(failing("x"), /busy/, "still busy after the tries: the polite busy reply");
const other = serialPdf(async () => { throw Object.assign(new Error("chrome"), { status: 424 }); }, { waitMs: 1 });
await assert.rejects(other("x"), /chrome/, "a real failure is not retried");
console.log("  ✓ PDFs are made one at a time; a busy maker is waited for; a real failure is not retried");
console.log("slack_serial_pdf_check: all passed");
