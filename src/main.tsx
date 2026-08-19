import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppStateProvider } from "./store/appState";
import { DetailProvider } from "./store/detail";
import { initVault } from "./lib/vault";
import { setProviderCaps } from "./lib/backlinks/verifyConfig";
import "./index.css";

function mount(): void {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <AppStateProvider>
        <DetailProvider>
          <App />
        </DetailProvider>
      </AppStateProvider>
    </React.StrictMode>,
  );
}

// Mount immediately, then hydrate from the on-disk vault in the BACKGROUND.
// Blocking first render on the hydrate meant a blank screen while a large
// snapshot (MBs) downloaded + wrote into IndexedDB. Rendering first shows the
// app instantly; dexie-react-hooks re-render live when the vault data lands
// (a returning browser already has its local copy, so there's no flash).
mount();

// Ask the browser not to evict this origin's IndexedDB.
//
// Without it, storage is "best-effort": under disk pressure a browser may clear
// it without warning, and on the hosted app that is the working copy of every
// client's data. Granted silently when the site is installed/bookmarked or has
// engagement; a refusal is not an error, just the status quo.
if (navigator.storage?.persist) {
  void navigator.storage
    .persisted()
    .then((already) => (already ? true : navigator.storage.persist()))
    .then((granted) => {
      if (!granted) console.info("[ranklens] storage persistence not granted — IndexedDB remains evictable");
    })
    .catch(() => {});
}

// Ask the server which provider credentials IT holds, before anything reads the
// config. In production these come from hPanel env vars and the browser never
// sees a key; locally the call 404s and everything falls back to localStorage
// exactly as before.
void fetch("/api/providers", { cache: "no-store" })
  .then((r) => (r.ok ? r.json() : null))
  .then((caps) => caps && setProviderCaps(caps))
  .catch(() => {})
  .finally(() => void initVault());

// Dev-only operator handle for the marketplace's one-shot backfills. Behind
// import.meta.env.DEV so a production bundle has no path to them at all — and
// registering the handle is NOT running anything: both backfills rewrite up to
// 14k rows and must only ever fire when a human types the call.
if (import.meta.env.DEV) {
  void import("./lib/marketplace/devConsole").then((m) => m.registerMarketplaceDevConsole());
}
