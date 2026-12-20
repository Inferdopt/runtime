import { createRoot } from "react-dom/client";
import "../../../index.css";
import { Bank } from "./Bank";

// The Grenzfall-Bank's own page (bank.html), without StrictMode so each case draws once, as an app draws it.
createRoot(document.getElementById("root") as HTMLElement).render(<Bank />);
