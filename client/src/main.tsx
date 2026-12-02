import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import {
  applyDocumentLocale,
  resolveInitialDocumentLocale,
} from "./lib/documentLocale";

// Sync <html lang/dir> before paint so first load matches preference.
applyDocumentLocale(resolveInitialDocumentLocale(), { persist: false });

createRoot(document.getElementById("root")!).render(<App />);
