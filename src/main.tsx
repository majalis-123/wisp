import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initTheme } from "@/lib/theme";
import { registerServiceWorker } from "@/features/push/pushClient";
import "./styles/global.css";

initTheme();

if ("serviceWorker" in navigator) {
  void registerServiceWorker();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
