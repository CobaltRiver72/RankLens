// A competitor-links list read from the server a page at a time (src/lib/market/backlinks.ts: competitorLinkPage / competitorSitePage).
// The server filters, sorts and pages (a cursor); this hook keeps the pages read so far, loads the next on request and, for a filter only the
// app can apply (so every row must be in hand), reads on until the list is whole. Never two answers mixed: a request that is no longer the
// latest is dropped.

import * as React from "react";
import { competitorLinkPage, competitorSitePage, type LinkPage, type LinkQuery, type LinkSite, type MergedCompetitorLink } from "@/lib/market/backlinks";

export type ListView = "links" | "sites";
export type ListItem<V extends ListView> = V extends "links" ? MergedCompetitorLink : LinkSite;

export interface ListState<T> {
  /** The query these rows answer: rows of another query (Sites ⇄ Links) are never handed out. */
  key: string;
  items: T[];
  /** After the server's filters (spam as asked), all pages. */
  total: number;
  hasMore: boolean;
  /** The spam in the filtered set, whether shown or not. */
  spamInList: number;
  /** True while the first page of this query is on its way. */
  loading: boolean;
  /** True while a following page is on its way. */
  loadingMore: boolean;
  error: string | null;
  warnings: string[];
}

const EMPTY: ListState<never> = { key: "", items: [], total: 0, hasMore: false, spamInList: 0, loading: true, loadingMore: false, error: null, warnings: [] };
/** The most rows a list reads on its own when it must hold them all (a filter the server cannot apply). */
const ALL_CAP = 20_000;

export function useLinkList<V extends ListView>(projectId: string, view: V, query: LinkQuery, o: { pageSize: number; all?: boolean; reload?: number }) {
  type T = ListItem<V>;
  const key = JSON.stringify([projectId, view, query, o.pageSize, !!o.all]);
  const [state, setState] = React.useState<ListState<T>>(EMPTY as ListState<T>);
  const cursor = React.useRef<string | null>(null);
  const seq = React.useRef(0);
  const keyRef = React.useRef(key);
  const queryRef = React.useRef(query);
  queryRef.current = query;
  const itemsRef = React.useRef<T[]>([]);
  itemsRef.current = state.items;

  const fetchPage = React.useCallback(
    (limit: number, at?: string | null) => {
      const q = { ...queryRef.current, limit, ...(at ? { cursor: at } : {}) };
      return (view === "links" ? competitorLinkPage(projectId, q) : competitorSitePage(projectId, q)) as Promise<LinkPage<T>>;
    },
    [projectId, view],
  );

  // A new query (or a refresh): the first page, replacing the list. A refresh keeps what is on screen until the answer is in.
  const reloadKey = o.reload ?? 0;
  const lastReload = React.useRef(reloadKey);
  React.useEffect(() => {
    const mine = ++seq.current;
    const refresh = keyRef.current === key && lastReload.current !== reloadKey;
    keyRef.current = key;
    lastReload.current = reloadKey;
    // After a refresh read as many rows as are on screen (one request, up to the server's 1,000), so the list does not jump back to its top.
    const limit = refresh ? Math.min(1000, Math.max(o.pageSize, itemsRef.current.length)) : o.pageSize;
    if (!refresh) setState({ ...(EMPTY as ListState<T>), key });
    fetchPage(limit).then(
      (p) => {
        if (seq.current !== mine) return;
        cursor.current = p.nextCursor;
        setState({ key, items: p.items, total: p.total, hasMore: !!p.nextCursor, spamInList: p.spamInList, loading: false, loadingMore: false, error: null, warnings: p.warnings ?? [] });
      },
      (e) => {
        if (seq.current !== mine) return;
        setState({ ...(EMPTY as ListState<T>), key, loading: false, error: e instanceof Error ? e.message : String(e) });
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reloadKey]);

  const loadMore = React.useCallback(() => {
    const at = cursor.current;
    if (!at) return;
    const mine = seq.current;
    cursor.current = null;
    setState((s) => ({ ...s, loadingMore: true }));
    fetchPage(o.all ? 1000 : o.pageSize, at).then(
      (p) => {
        if (seq.current !== mine) return;
        cursor.current = p.nextCursor;
        setState((s) => ({ ...s, items: [...s.items, ...p.items], total: p.total, hasMore: !!p.nextCursor, spamInList: p.spamInList, loadingMore: false }));
      },
      (e) => {
        if (seq.current !== mine) return;
        setState((s) => ({ ...s, loadingMore: false, hasMore: false, error: e instanceof Error ? e.message : String(e) }));
      },
    );
  }, [fetchPage, o.all, o.pageSize]);

  // A list that must be whole reads on by itself.
  React.useEffect(() => {
    if (o.all && state.hasMore && !state.loading && !state.loadingMore && state.items.length < ALL_CAP) loadMore();
  }, [o.all, state.hasMore, state.loading, state.loadingMore, state.items.length, loadMore]);

  // The render that changes the query still holds the old query's rows: they are not this query's, so they are not shown.
  const mine = state.key === key;
  const shown: ListState<T> = mine ? state : { ...(EMPTY as ListState<T>), key };
  return { ...shown, loadMore, capped: !!o.all && shown.hasMore && shown.items.length >= ALL_CAP };
}

/** Every row of a query, page after page (an export). Stops at `cap` rows. */
export async function readAll<V extends ListView>(projectId: string, view: V, query: LinkQuery, cap = 100_000): Promise<{ items: ListItem<V>[]; total: number }> {
  const items: ListItem<V>[] = [];
  let at: string | undefined;
  let total = 0;
  for (;;) {
    const q = { ...query, limit: 1000, ...(at ? { cursor: at } : {}) };
    const p = (view === "links" ? await competitorLinkPage(projectId, q) : await competitorSitePage(projectId, q)) as LinkPage<ListItem<V>>;
    items.push(...p.items);
    total = p.total;
    if (!p.nextCursor || items.length >= cap) break;
    at = p.nextCursor;
  }
  return { items, total };
}
