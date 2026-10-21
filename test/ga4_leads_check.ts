// What counts as a lead (src/lib/ga4/leads.ts) and the shared numbers (numbers.ts).
import assert from "node:assert/strict";
import { leadEventsOf, isLeadCandidate, leadsFrom } from "../src/lib/ga4/leads.ts";
import { stayedRate, leadRate, avgSeconds, changeRatio, ratio, withRates } from "../src/lib/ga4/numbers.ts";

// null / missing = the property's key events; a list is the owner's choice; an empty list is "nothing counts".
assert.deepEqual(leadEventsOf({ ga4: { leadEvents: null } }, ["click_call", "generate_lead"]), ["click_call", "generate_lead"]);
assert.deepEqual(leadEventsOf({}, ["a"]), ["a"]);
assert.deepEqual(leadEventsOf(null, []), []);
assert.deepEqual(leadEventsOf({ ga4: { leadEvents: ["form_submit"] } }, ["click_call"]), ["form_submit"]);
assert.deepEqual(leadEventsOf({ ga4: { leadEvents: [] } }, ["click_call"]), []);
// the answer is a copy: changing it never changes the project
const mine = ["x"];
leadEventsOf({ ga4: { leadEvents: mine } }).push("y");
assert.deepEqual(mine, ["x"]);

for (const n of ["click_call", "phone_click", "tel_click", "form_submit", "generate_lead", "request_quote", "book_now", "appointment_booked", "contact_us", "whatsapp_click", "sms_click", "get_directions", "Quote_Request", "schedule_service"]) assert.equal(isLeadCandidate(n), true, n);
for (const n of ["page_view", "scroll", "click", "session_start", "first_visit", "user_engagement", "form_start", "file_download", "video_start", "", null, undefined, "purchase_gift_cards_scroll_depth_x".slice(0, 3)]) assert.equal(isLeadCandidate(n as string), false, String(n));

const rows = [
  { event: "click_call", count: 4 },
  { event: "form_submit", count: 3 },
  { event: "page_view", count: 900 },
  { event: "click_call", count: 2 },
];
assert.equal(leadsFrom(rows, ["click_call"]), 6);
assert.equal(leadsFrom(rows, ["click_call", "form_submit"]), 9);
assert.equal(leadsFrom(rows, []), 0);
assert.equal(leadsFrom([], ["click_call"]), 0);
// changing the chosen events changes the same rows the same way, past and present
assert.equal(leadsFrom(rows, ["form_submit"]), 3);

// numbers: safe at zero, one formula
assert.equal(stayedRate(30, 60), 0.5);
assert.equal(stayedRate(0, 0), 0);
assert.equal(stayedRate(70, 60), 1);
assert.equal(leadRate(6, 120), 0.05);
assert.equal(leadRate(5, 0), 0);
assert.equal(avgSeconds(600, 20), 30);
assert.equal(avgSeconds(5, 0), 0);
assert.equal(ratio(Number.NaN, 5), 0);
assert.equal(changeRatio(0, 5), null);
assert.equal(changeRatio(100, 125), 0.25);
assert.deepEqual(withRates({ sessions: 100, engaged: 60, engSeconds: 3000, keyEvents: 9, leads: 8 }), { sessions: 100, engaged: 60, engSeconds: 3000, keyEvents: 9, leads: 8, stayed: 0.6, leadRate: 0.08, avgSeconds: 30 });

console.log("ga4_leads_check: ok");
