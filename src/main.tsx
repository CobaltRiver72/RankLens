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

// Hydrate from the on-disk vault (if the dev server exposes it) BEFORE the first
// render so live queries read the shared data immediately. initVault never
// throws and is internally time-bounded, so this can't hang startup.
void initVault().finally(mount);
