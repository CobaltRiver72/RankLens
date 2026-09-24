// ---------------------------------------------------------------------------
// The Link Marketplace's row set, kept current by PATCHING what changed rather
// than re-reading the whole table.
//
// `useLiveQuery(() => db.linkVendor.toArray())` re-runs its querier on every
// committed write to the table. At 25,688 rows that is a ~14MB structured-clone
// read plus five O(n) passes and a re-render — for each star or reject click,
// while someone works down a list at two clicks a second, and it grows linearly
// with the directory. Dexie already says which primary keys a write touched
// (its storagemutated event), so a single-row write costs a single-row read.
// Anything that can't be narrowed to keys — a range delete, a clear, a bulk
// import touching hundreds of rows — still gets the full re-read, so the row
// set can only ever be as fresh as useLiveQuery's, never staler.
// ---------------------------------------------------------------------------

import * as React from "react";
import Dexie, { type IntervalTree, type ObservabilitySet } from "dexie";
import { db } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";

/** Past this many changed keys, one full read beats a keyed one. */
const MAX_PATCH_KEYS = 500;

function collectKeys(tree: IntervalTree, out: Set<string>): boolean {
  if (!("from" in tree)) return true; // an empty range
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop()!;
    // A range rather than a key (a deleteRange, a clear) can't be patched by key.
    if (typeof node.from !== "string" || node.from !== node.to) return false;
    out.add(node.from);
    if (node.l) stack.push(node.l);
    if (node.r) stack.push(node.r);
  }
  return true;
}

/**
 * The linkVendor primary keys one storagemutated event touched: null when it
 * didn't touch the table, "all" when it can't be narrowed to keys.
 *
 * Reads only the parts Dexie documents for exactly this (ObservabilitySet):
 * `idb://<db>/<table>/` for changed primary keys and `…/:dels` for deleted ones.
 * The index parts describe the same writes by index value and add nothing.
 */
export function mutatedVendorKeys(parts: ObservabilitySet, dbName: string = db.name): string[] | "all" | null {
  const prefix = `idb://${dbName}/linkVendor/`;
  const keys = new Set<string>();
  let touched = false;
  for (const [part, tree] of Object.entries(parts)) {
    if (!part.startsWith(prefix)) continue;
    const index = part.slice(prefix.length);
    if (index !== "" && index !== ":dels") continue;
    touched = true;
    if (!collectKeys(tree, keys) || keys.size > MAX_PATCH_KEYS) return "all";
  }
  return touched ? [...keys] : null;
}

/**
 * Every vendor row, live — or, while `frozen`, the rows as they were.
 *
 * Frozen is for a bulk run: it commits ~275 times while the table grows, and
 * the panel above the table is what's live then. Changes seen while frozen are
 * remembered, and unfreezing re-reads once. A mount always reads, frozen or
 * not, so a view that remounts mid-run still has rows to show.
 */
export function useVendorRows(frozen: boolean): LinkVendor[] | undefined {
  const [rows, setRows] = React.useState<LinkVendor[] | undefined>(undefined);
  const rowsRef = React.useRef<LinkVendor[] | undefined>(undefined);
  const frozenRef = React.useRef(frozen);
  frozenRef.current = frozen;
  const staleRef = React.useRef(false);
  // Every read is queued behind the last, so an older read can never land on
  // top of a newer one.
  const queue = React.useRef<Promise<void>>(Promise.resolve());
  const alive = React.useRef(true);

  const enqueue = React.useCallback((step: () => Promise<void>) => {
    queue.current = queue.current.then(step, step).catch((e) => console.warn("[useVendorRows]", e));
  }, []);

  const publish = React.useCallback((next: LinkVendor[]) => {
    if (!alive.current) return;
    rowsRef.current = next;
    setRows(next);
  }, []);

  const reload = React.useCallback(() => {
    enqueue(async () => publish(await db.linkVendor.toArray()));
  }, [enqueue, publish]);

  const patch = React.useCallback(
    (keys: string[]) => {
      enqueue(async () => {
        const cur = rowsRef.current;
        if (!cur) return; // the full read queued ahead of this covers it
        const fresh = await db.linkVendor.bulkGet(keys);
        const byId = new Map<string, LinkVendor | undefined>(keys.map((k, i) => [k, fresh[i]]));
        const next: LinkVendor[] = [];
        for (const v of cur) {
          if (!byId.has(v.id)) next.push(v);
          else {
            const f = byId.get(v.id);
            if (f) next.push(f); // updated in place, so a row keeps its position
            byId.delete(v.id); // deleted rows simply aren't pushed
          }
        }
        for (const f of byId.values()) if (f) next.push(f); // new rows
        publish(next);
      });
    },
    [enqueue, publish],
  );

  React.useEffect(() => {
    alive.current = true;
    reload();
    const onMutated = (parts: ObservabilitySet) => {
      const keys = mutatedVendorKeys(parts);
      if (keys === null) return;
      if (frozenRef.current) {
        staleRef.current = true;
        return;
      }
      if (keys === "all") reload();
      else if (keys.length) patch(keys);
    };
    Dexie.on("storagemutated", onMutated);
    return () => {
      alive.current = false;
      Dexie.on.storagemutated.unsubscribe(onMutated);
    };
  }, [reload, patch]);

  React.useEffect(() => {
    if (!frozen && staleRef.current) {
      staleRef.current = false;
      reload();
    }
  }, [frozen, reload]);

  return rows;
}
