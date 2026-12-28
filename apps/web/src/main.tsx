import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DriveAuthProvider } from "./adapters/DriveAuthProvider";
import { useAppStore } from "./state/useAppStore";
// Self-hosted IBM Plex — bundled with the app so offline / network-restricted
// users still get the intended typography. Loading from Google Fonts blanks
// the page when fonts.googleapis.com isn't reachable (it stalls the page on
// the blocking CSS request).
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/700.css";
import "./index.css";

// A full-page Drive redirect loses File objects. Return to the originating
// workflow without opening the pooled NGS picker for round-specific inputs.
const pendingDrive = DriveAuthProvider.pendingAction();
if (pendingDrive === "return_nanopore" || pendingDrive === "return_per_round") {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (clientId) new DriveAuthProvider({ clientId }); // capture and clear the OAuth fragment
  if (pendingDrive === "return_nanopore") {
    DriveAuthProvider.consumePendingAction();
    useAppStore.getState().setActiveTool("nanopore-targeted");
  }
}

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("#root not found");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
