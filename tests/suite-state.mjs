import fs from "fs";
import { projectState } from "../Pages/projectPage.js";
import { getApiTemplates, restoreApiTemplates } from "../Pages/apiClient.js";

// Playwright starts a fresh worker after every failed test, which wipes in-memory state (the sanity
// project, the list of projects to clean up). So the sanity suite keeps that state in a small file:
//   - each test saves it after it finishes,
//   - each test in the independent group loads it before it starts,
//   - global-teardown.js archives the projects listed in it once the whole run is over.
export const STATE_FILE = new URL("../.sanity-state.json", import.meta.url);

const read = () => {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
  } catch {
    return {};
  }
};

export function saveState(extra = {}) {
  const { projectName, projectId, exportedBundlePath } = projectState;
  const previous = read();
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify({ ...previous, projectName, projectId, exportedBundlePath, createdProjects: [...projectState.createdProjects], apiTemplates: { ...(previous.apiTemplates || {}), ...getApiTemplates() }, ...extra }, null, 2),
    "utf-8"
  );
}

export function loadState() {
  const saved = read();
  projectState.projectName = saved.projectName || projectState.projectName;
  projectState.projectId = saved.projectId || projectState.projectId;
  projectState.exportedBundlePath = saved.exportedBundlePath || projectState.exportedBundlePath;
  for (const name of saved.createdProjects || []) projectState.createdProjects.add(name);
  restoreApiTemplates(saved.apiTemplates);
}

/** Start of a run: forget whatever a previous run left behind (global-teardown has already cleaned up). */
export function resetState() {
  try {
    fs.rmSync(STATE_FILE, { force: true });
  } catch { /* nothing to reset */ }
}

/** The dependent tests (project setup) are marked failed so the independent group does not start. */
export const markSetupFailed = (title) => saveState({ setupFailed: title });
export const setupFailure = () => read().setupFailed || "";
