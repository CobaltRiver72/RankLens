// Free recovery of lost Google (organic) checks.
//
// On 2026-10-28..31 some scheduled checks were bought (the task was posted, which is paid) and their answers thrown away: the poll gave up after 120 s of
// "Task Not Found" and the check was stored as an ERRORED row, with the task id kept on it. DataForSEO keeps a posted task's answer for 30 days and reading
// it again by id (task_get) is FREE. This reads those answers and stores each as a good check, stamped with the time of the errored attempt.
//
// Nothing here posts a task: the only provider call is `serp.poll` (the free read). Nothing is deleted or changed: the errored row stays as it is, and a
// recovered check is a NEW row, `<errored id>|recovered`, so a second run stores nothing twice. Only the market store gets the rows; the vault (the latest
// check per keyword) is not touched. A keyword stops counting as failing by itself: failedChecks counts only errors NEWER than the last good check, and a
// recovered check carries the errored attempt's own time.
//
//   recoverLostChecks({ store, serp: { poll }, now, dryRun }) → { candidates, recovered, stillNotFound, alreadyRecovered, errors, byClient }
import { organicCoordinate } from "../src/lib/serp/point.ts";

const DAY_MS = 86_400_000;
/** DataForSEO keeps a posted task's answer 30 days; a day's margin so a read never races the expiry. */
export const RECOVER_WINDOW_MS = 29 * DAY_MS;
/** The errors that mean "the answer was there to read, we stopped asking": a task not found after the grace window, or one that timed out. */
export const LOST_ERROR = /Task Not Found|Timed out waiting for DataForSEO/i;
/** Tasks read in one call to the provider. */
const CHUNK = 100;

/** The point an errored row was checked from, when it was a point (a coordinate was sent); null when the city's own code or name was sent. */
function pointOf(row) {
  let asked = null;
  try {
    asked = row.asked_location ? JSON.parse(row.asked_location) : null;
  } catch {
    /* an unreadable note: asked by the place */
  }
  const from = asked?.from && typeof asked.from === "object" ? asked.from : null;
  const point = from && from.kind !== "city-center" && from.kind !== "city-name" && from.kind !== "zip" && Number.isFinite(Number(from.lat)) && Number.isFinite(Number(from.lng)) ? { lat: Number(from.lat), lng: Number(from.lng) } : null;
  // A ZIP check (2026-11-03): what it really sent was the ZIP's location; `asked` holds it as it was sent (code, name and the ZIP).
  const zip = from?.kind === "zip" && asked?.zip ? { zip: String(asked.zip), ...(asked.locationCode != null ? { locationCode: asked.locationCode } : {}), ...(asked.locationName ? { locationName: asked.locationName } : {}) } : null;
  return { from, point, zip };
}

/**
 * The request a lost task was posted with, as far as the free read needs it (the answer is built from it: the keyword, and what was asked, for the proof).
 * Rebuilt the way rankScheduler.requestItems builds it: a point asks by coordinate, otherwise by the place's code (or name). It is never sent anywhere.
 */
export function itemOf(row) {
  const { point, zip } = pointOf(row);
  const where = point ? { locationCoordinate: organicCoordinate(point) } : zip ? { ...(zip.locationCode != null ? { locationCode: zip.locationCode } : { locationName: zip.locationName ?? row.location }), zip: zip.zip } : row.location_code != null ? { locationCode: row.location_code } : { locationName: row.location };
  return { id: String(row.task_id), keyword: row.keyword, ...where, device: row.device, depth: row.depth };
}

/**
 * @param {{ store: any, serp?: { poll?: Function, available?: () => boolean }, now?: () => number, dryRun?: boolean }} o
 * dryRun counts the candidates and reads nothing. Otherwise every candidate is read once (free) and each answer found is stored.
 */
export async function recoverLostChecks({ store, serp = null, now = Date.now, dryRun = false } = {}) {
  const db = store?.db;
  if (!db) throw new Error("The market store isn't available.");
  const from = now() - RECOVER_WINDOW_MS;
  const rows = db
    .prepare("SELECT * FROM serp_check WHERE kind = 'organic' AND error IS NOT NULL AND task_id IS NOT NULL AND task_id != '' AND checked_at >= ? ORDER BY checked_at")
    .all(from)
    .filter((r) => LOST_ERROR.test(String(r.error)));
  const done = db.prepare("SELECT 1 FROM serp_check WHERE id = ?");
  // A good check that already holds this task's answer (an earlier run of this, or the scheduler's own later read of the task).
  const answered = db.prepare("SELECT 1 FROM serp_check WHERE task_id = ? AND error IS NULL LIMIT 1");

  const out = { candidates: 0, recovered: 0, stillNotFound: 0, stillInQueue: 0, alreadyRecovered: 0, errors: 0, byStatus: {}, byClient: {}, ...(dryRun ? { dryRun: true } : {}) };
  const client = (id) => (out.byClient[id] ||= { candidates: 0, recovered: 0, stillNotFound: 0 });
  const todo = new Map();
  for (const r of rows) {
    if (done.get(`${r.id}|recovered`) || answered.get(r.task_id)) {
      out.alreadyRecovered++;
      continue;
    }
    if (todo.has(r.task_id)) continue; // two errored rows of one task: it is read, and stored, once
    todo.set(r.task_id, r);
    out.candidates++;
    client(r.project).candidates++;
  }
  if (dryRun || !todo.size) return out;

  if (typeof (serp?.getOnce ?? serp?.poll) !== "function" || serp.available?.() === false) {
    out.errors = todo.size;
    out.error = "no DataForSEO key on this server: nothing was read";
    return out;
  }
  const tasks = [...todo.values()];
  const seen = new Set();
  for (let i = 0; i < tasks.length; i += CHUNK) {
    const chunk = tasks.slice(i, i + CHUNK);
    try {
      // deadline 0 and no first wait: each task is asked once. One still not found / not ready comes back as an error and is left for a later run.
      // Each task is read once and DataForSEO's own status is kept (serp.getOnce), so a failure says WHY (Task Not Found, still in its queue, a refusal, a read
      // that failed). serp.poll (a provider without getOnce) turns every one of those into "timed out".
      const read = serp.getOnce ?? serp.poll;
      await read.call(serp, chunk.map((r) => ({ id: String(r.task_id), taskId: String(r.task_id), item: itemOf(r) })), { deadline: 0, initialDelayMs: 0 }, (res) => {
        const row = todo.get(String(res?.taskId));
        if (!row || seen.has(row.task_id)) return;
        seen.add(row.task_id);
        const c = client(row.project);
        if (res.error) {
          const why = res.statusCode != null ? `${res.statusCode} ${res.statusMessage ?? ""}`.trim() : res.readError ? "the read itself failed" : /not found/i.test(String(res.error)) ? "Task Not Found" : /timed out/i.test(String(res.error)) ? "timed out" : "other";
          const b = (out.byStatus[why] ||= { n: 0, sampleTaskIds: [] });
          b.n++;
          if (b.sampleTaskIds.length < 3) b.sampleTaskIds.push(row.task_id);
          if (res.pending) out.stillInQueue++;
          if (/not found|timed out/i.test(String(res.error)) || res.pending || res.statusCode != null) (out.stillNotFound++, c.stillNotFound++);
          else out.errors++;
          return;
        }
        const added = store.addCheck(
          {
            id: `${row.id}|recovered`,
            projectId: row.project,
            keyword: row.keyword,
            locationScope: row.scope ?? undefined,
            ...(row.location_code != null ? { locationCode: row.location_code } : {}),
            locationName: row.location,
            device: row.device,
            // The time of the attempt that was bought, not of this read.
            checkedAt: row.checked_at,
            items: res.items ?? [],
            itemTypes: res.itemTypes ?? [],
            depth: row.depth,
            ...(res.proof ? { proof: res.proof } : {}),
            taskId: row.task_id,
            ...(pointOf(row).from ? { checkedFrom: pointOf(row).from } : {}),
          },
          "schedule",
        );
        if (added) (out.recovered++, c.recovered++);
        else out.alreadyRecovered++;
      });
    } catch (e) {
      // The provider failed for the whole chunk (no key, DataForSEO down): those tasks are not lost, a later run asks again.
      out.errors += chunk.filter((r) => !seen.has(r.task_id)).length;
      out.error = String(e?.message || e);
    }
  }
  // Nothing came back: say where the tasks are. A free, read-only probe of up to 3 of the tasks that were not found, at every place DataForSEO could hold them.
  if (out.recovered === 0 && out.stillNotFound > 0 && typeof serp.probe === "function") {
    const sample = Object.values(out.byStatus).flatMap((b) => b.sampleTaskIds).slice(0, 3);
    out.probe = [];
    for (const id of sample) out.probe.push(await serp.probe(id).catch((e) => ({ taskId: id, error: String(e?.message || e).slice(0, 200) })));
  }
  return out;
}
