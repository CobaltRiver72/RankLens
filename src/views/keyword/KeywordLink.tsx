// "Open the keyword page" as a real link: a plain click moves this tab, Cmd/Ctrl+click or "Open in new tab" opens the keyword in a new one
// (the address names the client and the keyword: src/lib/navHistory.ts). Every keyword on every screen opens through this or `openKeyword`.

import * as React from "react";
import { useAppState } from "@/store/appState";
import { plainClick, urlFor } from "@/lib/navHistory";

export function KeywordLink({ query, children, className, title, onOpen }: { query: string; children: React.ReactNode; className?: string; title?: string; onOpen?: () => void }) {
  const { projectId, openKeyword } = useAppState();
  return (
    <a
      href={urlFor({ projectId, view: "keyword", focusedKeyword: query })}
      title={title ?? "Open everything about this keyword on one page"}
      className={className ?? "text-primary hover:underline"}
      onClick={(e) => {
        e.stopPropagation();
        if (!plainClick(e)) return;
        e.preventDefault();
        onOpen?.();
        openKeyword(query);
      }}
    >
      {children}
    </a>
  );
}
