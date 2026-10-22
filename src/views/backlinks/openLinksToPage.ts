import * as React from "react";
import { useAppState } from "@/store/appState";
import { placeFor } from "@/lib/backlinks/nav";

/** Where Backlinks → Your links → Pages keeps its page, view and spam switch. */
export const LINKS_TO_PAGE_FILTER = "backlinksPage";

/**
 * Open Backlinks → Your links → Pages for `page`, from any screen. Kept apart
 * from the tab itself so a screen offering the button does not load the whole
 * Backlinks module to show it.
 */
export function useOpenLinksToPage() {
  const { filters, setFilter, setView, setScreenTab } = useAppState();
  return React.useCallback(
    (page: string) => {
      setFilter(LINKS_TO_PAGE_FILTER, { ...((filters[LINKS_TO_PAGE_FILTER] as object | undefined) ?? {}), page });
      // setView clears the screen's tab, so the place is set after it (and only if a form did not veto the move).
      if (setView("backlinks")) setScreenTab(placeFor("yours", "pages"));
    },
    [filters, setFilter, setView, setScreenTab],
  );
}
