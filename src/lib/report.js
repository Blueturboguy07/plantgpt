// "Report a Bug" (publik-report.js draws the button and the page; src-tauri/src/publik_report.rs sends it and adds
// the menu entries). Before the sign-in the same page is in a window of its own, with no app around it.
import "./publik-report.js";
import { store } from "./store.js";

const seen = [];
/** Fixed names of pages for the report, never chat titles or project names. */
export function visit(page) {
  if (seen[seen.length - 1] !== page) seen.push(page);
}

const COLORS = {
  bg: "var(--background)",
  surface: "var(--input-bg)",
  text: "var(--text-primary)",
  muted: "var(--text-secondary)",
  line: "var(--border)",
  font: "var(--font-body)",
};

/** True: this window holds only the report page, so the app must not start in it. */
export function startReport() {
  const R = globalThis.PublikReport;
  const desktop = !!window.__TAURI_INTERNALS__;
  const invoke = (command, args) => import("@tauri-apps/api/core").then((core) => core.invoke(command, args));
  R.mount({
    target: null,
    app: "PlantGPT",
    colors: COLORS,
    pages: () => seen,
    ...(desktop && { signedIn: true, send: (report) => invoke("publik_report", { report }) }),
  });
  if (!desktop) return false;
  const info = invoke("publik_report_info").then(({ version, os }) => {
    R.mount({ target: null, version, os: os ?? undefined });
  });
  if (window.__publikReportOnly) {
    const theme = store.loadSettings().theme;
    const light = theme === "system" ? matchMedia("(prefers-color-scheme: light)").matches : theme === "light";
    document.documentElement.dataset.theme = light ? "light" : "dark";
    visit("sign-in");
    info.finally(() => {
      R.openReport();
      new MutationObserver(() => {
        if (!document.querySelector("publik-report[page]")) invoke("publik_report_done");
      }).observe(document.body, { childList: true });
    });
    return true;
  }
  const openIfAsked = () => invoke("publik_report_asked").then((asked) => asked && R.openReport());
  import("@tauri-apps/api/event").then(({ listen }) => listen("publik-report-open", openIfAsked)).then(openIfAsked);
  return false;
}
