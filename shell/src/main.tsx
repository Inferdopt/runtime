import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import "./index.css";
import { ToastProvider } from "./ui/Toast";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
const root = document.documentElement;
// Keyboard actions never animate (index.css): keys lead until the pointer is back.
addEventListener("keydown", (event) => !MODIFIER_KEYS.has(event.key) && root.setAttribute("data-keys", ""), true);
addEventListener("pointerdown", () => root.removeAttribute("data-keys"), true);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
