import * as React from "react";
import { useAppState } from "@/store/appState";

/** Where Backlinks → Links to a page keeps its page, view and spam switch. */
export const LINKS_TO_PAGE_FILTER = "backlinksPage";

/**
 * Open Backlinks → Links to a page for `page`, from any screen. Kept apart
 * from the tab itself so a screen offering the button does not load the whole
 * Backlinks module to show it.
 */
export function useOpenLinksToPage() {
  const { filters, setFilter, setView } = useAppState();
  return React.useCallback(
    (page: string) => {
      setFilter(LINKS_TO_PAGE_FILTER, { ...((filters[LINKS_TO_PAGE_FILTER] as object | undefined) ?? {}), page });
      setFilter("backlinks", { ...((filters.backlinks as object | undefined) ?? {}), tab: "page" });
      setView("backlinks");
    },
    [filters, setFilter, setView],
  );
}
