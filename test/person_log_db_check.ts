// The person activity log in the browser's database: a local write the owner just made to a table they decide in is noted in the local `activityOutbox`
// in the SAME transaction (who, when, the client, only what changed before → after); a write with no input before it (a timer) is not; a remove is
// noted with what was there; the outbox is posted to POST /__vault/activity and cleared only when the server took it.
//
// SAFETY: fake-indexeddb, in this process only; fetch is a stub.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/person_log_db_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import "@/lib/vault";
import { OUTBOX, flushPersonLog, notePersonInput, resetPersonLogBackoff, type OutboxRow } from "@/lib/personLog";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
const outbox = () => db.table<OutboxRow, string>(OUTBOX);

async function main() {
  await db.open();
  const now = Date.now();
  const project = { id: "p1", name: "Acme", createdAt: now, updatedAt: now, business: { telephone: "+1303", hours: [{ day: "mon", opens: "09:00", closes: "17:00" }] } };

  // No input yet: a background write is not the owner's.
  await db.project.put(project as never);
  assert((await outbox().count()) === 0, "a write with no click or key before it is not logged as the owner's");

  // The owner uses the page, then edits.
  notePersonInput();
  await db.project.put({ ...project, updatedAt: now + 1, business: { ...project.business, hours: [{ day: "mon", opens: "08:00", closes: "17:00" }] } } as never);
  let rows = await outbox().orderBy("at").toArray();
  assert(rows.length === 1, "an edit just after input is logged");
  assert(rows[0].edit.status === "updated" && rows[0].edit.table === "project" && rows[0].edit.projectId === "p1", "who: a person's edit of the client, with the client");
  assert(Object.keys(rows[0].edit.after ?? {}).join() === "business.hours", "only the changed field, by its path");
  assert(JSON.stringify(rows[0].edit.before) === JSON.stringify({ "business.hours": [{ day: "mon", opens: "09:00", closes: "17:00" }] }), "before is what it was");
  assert(rows[0].at >= now, "with the moment it was made");

  // An add and a remove.
  await db.trackedKeyword.put({ id: "k1", projectId: "p1", query: "ppf naples", addedAt: now, status: "active" } as never);
  await db.trackedKeyword.delete("k1");
  rows = await outbox().orderBy("at").toArray();
  const kinds = rows.map((r) => `${r.edit.table}:${r.edit.status}`);
  assert(kinds.join() === "project:updated,trackedKeyword:inserted,trackedKeyword:removed", "an add and a remove are logged in order");
  const removed = rows[2].edit;
  assert((removed.before as { query?: string } | null)?.query === "ppf naples" && removed.after === null, "a remove keeps what was removed in the log");

  // A table that is not the owner's decision, and a write that changes nothing.
  await db.rankFact.put({ id: "r1", projectId: "p1" } as never);
  await db.project.put({ ...project, updatedAt: now + 99, business: { ...project.business, hours: [{ day: "mon", opens: "08:00", closes: "17:00" }] } } as never);
  assert((await outbox().count()) === 3, "a bulk table and a bookkeeping-only write add nothing");
  assert((await db.project.get("p1"))?.updatedAt === now + 99, "and the write itself still happened");

  // Sending: the body is the outbox in time order; a refusal keeps it, an OK clears exactly what was sent.
  const sent: { entries: { table: string }[] }[] = [];
  let status = 503;
  (globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return { ok: status === 200, status, json: async () => ({ ok: status === 200 }) };
  };
  await flushPersonLog();
  assert(sent.length === 1 && sent[0].entries.length === 3 && (await outbox().count()) === 3, "a server that is down: nothing is lost, it stays in the outbox");
  status = 200;
  resetPersonLogBackoff(); // the pause after a failure is over
  await flushPersonLog();
  assert(sent.length === 2 && sent[1].entries.map((e) => e.table).join() === "project,trackedKeyword,trackedKeyword", "sent in order");
  assert((await outbox().count()) === 0, "and cleared once the server took it");

  if (failures) {
    console.error(`${failures} failed`);
    process.exit(1);
  }
  console.log("person_log_db_check: all passed");
  process.exit(0);
}
void main();
