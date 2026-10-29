// ---------------------------------------------------------------------------
// A three-way merge of one row: what this browser had BEFORE its unsaved edit (base), its row now (local), and the
// server's row (remote). Each field the browser changed keeps the browser's value; every other field takes the
// server's. A list of plain values both sides changed is merged as a set: what either side added is kept, what
// either side removed goes.
//
// Why (2026-10-29): Claude added specialistscartint.com to Car Kulture's competitor list; the open RankLens tab had an
// unsaved edit to the same client record, and its next save put its whole copy back, so the competitor vanished from
// the list (it stayed on 4 keywords). A pull used to skip any row with an unsaved edit, whole.
//
// Pure: src/lib/vault.ts uses it, and the tests load it.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const plain = (v: unknown): v is (string | number | boolean)[] => Array.isArray(v) && v.every((x) => ["string", "number", "boolean"].includes(typeof x));

/** Both sides changed one list: a set merge, in the server's order with the browser's additions after. */
function mergeList(base: (string | number | boolean)[], local: (string | number | boolean)[], remote: (string | number | boolean)[]): (string | number | boolean)[] {
  const b = new Set(base);
  const l = new Set(local);
  const r = new Set(remote);
  const removed = new Set([...b].filter((x) => !l.has(x) || !r.has(x)));
  const out: (string | number | boolean)[] = [];
  for (const x of [...remote, ...local]) if (!removed.has(x) && !out.includes(x)) out.push(x);
  return out;
}

/**
 * The row to keep: the server's, with the fields this browser changed since `base` laid over it. `base` null: the row was new in this
 * browser, so every field it has is its own (the server's other fields are kept). Bookkeeping fields (updatedAt) take the newer.
 */
export function mergeRow(base: Row | null, local: Row, remote: Row): Row {
  const out: Row = { ...remote };
  const fields = new Set([...Object.keys(local), ...Object.keys(base ?? {})]);
  for (const f of fields) {
    const changedHere = base === null ? f in local : !same(local[f], base[f]);
    if (!changedHere) continue;
    const changedThere = base !== null && !same(remote[f], base[f]);
    if (changedThere && plain(base?.[f] ?? []) && plain(local[f] ?? []) && plain(remote[f] ?? [])) {
      out[f] = mergeList((base?.[f] as never) ?? [], (local[f] as never) ?? [], (remote[f] as never) ?? []);
    } else if (f in local) out[f] = local[f];
    else delete out[f];
  }
  const lu = Number(local.updatedAt);
  const ru = Number(remote.updatedAt);
  if (Number.isFinite(lu) && Number.isFinite(ru)) out.updatedAt = Math.max(lu, ru);
  return out;
}
