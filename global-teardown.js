import fs from "fs";
import { chromium } from "@playwright/test";
import { archiveProjectsAsAdmin } from "./Pages/adminCleanup.js";

// Runs once, after every test of the run (never mid-run, unlike a describe-level afterAll, which Playwright
// also runs each time a failed test restarts the worker). Archives the projects the sanity suite created and
// did not already delete itself. Nothing to do when the run did not use the sanity state file.
const STATE_FILE = new URL("./.sanity-state.json", import.meta.url);

export default async function globalTeardown() {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
  } catch {
    return;
  }
  const leftovers = new Set(state.createdProjects || []);
  if (leftovers.size) {
    const browser = await chromium.launch();
    try {
      await archiveProjectsAsAdmin(browser, leftovers);
    } finally {
      await browser.close();
    }
  }
  fs.rmSync(STATE_FILE, { force: true });
}
