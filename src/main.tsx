import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppStateProvider } from "./store/appState";
import { DetailProvider } from "./store/detail";
import { initVault } from "./lib/vault";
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
void initVault();

// Dev-only operator handle for the marketplace's one-shot backfills. Behind
// import.meta.env.DEV so a production bundle has no path to them at all — and
// registering the handle is NOT running anything: both backfills rewrite up to
// 14k rows and must only ever fire when a human types the call.
if (import.meta.env.DEV) {
  void import("./lib/marketplace/devConsole").then((m) => m.registerMarketplaceDevConsole());
}
