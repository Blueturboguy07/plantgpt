// "Report a Bug": the button, the page, the send and the icon entries are wired. Run: node --test tests/report.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

test("the report has the slug of this app and the address of publik", () => {
  assert.ok(read("src/lib/publik-report.js").includes('const APP_SLUG = "plantgpt"'));
  assert.ok(read("src/lib/publik-report.js").includes("'https://publikhq.com/api/report'"));
  assert.ok(read("src-tauri/src/publik_report.rs").includes('format!("{}/api/report", publik::origin())'));
  assert.ok(read("src-tauri/src/publik.rs").includes('APP_SLUG: &str = "plantgpt"'));
});

test("the button, the sign-in dialog, the Help menu and the Dock menu have Report a Bug", () => {
  assert.ok(read("src/App.jsx").includes("PublikReport.mount({ before: treeButton.current })"));
  assert.ok(read("src-tauri/src/publik_gate.rs").includes("publik_report::open_and_wait"));
  assert.ok(read("src-tauri/src/main.rs").includes("publik_report::setup(app.handle())?"));
  assert.ok(read("src-tauri/src/publik_report.rs").includes('BUTTON: &str = "Report a Bug"'));
  assert.ok(read("src-tauri/src/publik_dock.rs").includes('c"Report a Bug"'));
});

test("the one-time step about the button is called, and the module has it", () => {
  assert.ok(read("src/App.jsx").includes("PublikReport.step("));
  assert.ok(read("src/lib/publik-report.js").includes("'publik-feedback-step'"));
});
