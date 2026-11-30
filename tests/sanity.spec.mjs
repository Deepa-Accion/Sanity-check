import { test } from "./roles.fixture.mjs";
import { withErrorCapture } from "./test-utils.mjs";
import { saveState, loadState, resetState, markSetupFailed, setupFailure } from "./suite-state.mjs";
import { roleTitle as title } from "./role-permissions.mjs";
import { openApp, verifyDashboardLaunched } from "../Pages/dashboardPage.js";
import {  createAndVerifyProject,  searchAndSelectProject,  editProjectDescription,  selectFirstProject,  verifyProjectDashboardLoads,  generateCodeOntology,  verifyGraphVisualizer,  verifyAiChatNamesRealPersonas,  favouriteAndUnfavouriteProject,  archiveThenRestoreProject,  deleteCreatedProjects,  permanentlyDeleteArchivedProject,} from "../Pages/projectPage.js";
import {   uploadAndGenerateFunctional,  uploadArchitectureOntology,  generateDesignOntology,  reviewImproveAndReject,  reviewApprove,} from "../Pages/knowlegeBase.js";
import {  apiCreateProjectAuthorization,  apiImpactAnalysisAuthorization,  apiRegenerateEmbeddingsAuthorization,  apiReadPersonas,} from "../Pages/apiClient.js";
import { generateAndValidatePlainHtmlArtifact } from "../Pages/artifactsPage.js";
import { changeTheme, exportProject, importProjectAndRejectInvalidBundle } from "../Pages/settingsPage.js";

// Sanity suite: this file only declares the tests. Every step lives in the page objects under /Pages:
//   projectPage.js   project create / open / edit / archive / restore / delete, code ontology, graph, AI chat
//   knowlegeBase.js  documents and functional / architecture / design ontologies, review
//   artifactsPage.js artifacts
//   settingsPage.js  theme, export, import
//   apiClient.js     API checks (authorization per role, persona read)
//
// Switched-off cases (import them to enable):
//   projectPage.js   verifyMcpAdvertised(page)
//
// NOTE: withErrorCapture only forwards `{ page }`, so tests that need other fixtures
// (request, ownerPage, adminPage) are written without it; Playwright still reports their failures.
//
// Two groups:
//   1. Setup (dashboard, create/select/open project)  - SERIAL: each step needs the one before it, so the
//      first failure skips the rest of the group AND the whole second group.
//   2. Everything from "Upload document and Generate Functional Metrics" on - INDEPENDENT: a failure is
//      reported and the next test still runs. They share the project made in group 1 through the state
//      file (tests/suite-state.mjs), because Playwright restarts the worker after a failed test.
// No automatic retry: a retry would rerun the group from the start (doubling the run and the report).
// Projects left behind are archived once, after the whole run, by global-teardown.js.
test.describe("Sanity Suite", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "This sanity flow is maintained for Chromium only.");

  // ── 1. Setup: serial ────────────────────────────────────────────────────────
  test.describe("Setup", () => {
    test.describe.configure({ mode: "serial", retries: 0 });

    test.beforeAll(() => resetState());
    test.beforeEach("Url Calling", async ({ page }) => openApp(page));
    test.afterEach(async ({}, testInfo) => {
      saveState();
      if (testInfo.status !== "passed" && testInfo.status !== "skipped") markSetupFailed(testInfo.title);
    });

    // ── Login / dashboard ──────────────────────────────────────────────────────
    test(title("@sanity BreezeAI dashboard Launched"), withErrorCapture(async ({ page }) => verifyDashboardLaunched(page)));

    // ── Project lifecycle ──────────────────────────────────────────────────────
    test(title("@sanity BreezeAI create project"), async ({ page, ownerPage }) => createAndVerifyProject(page, ownerPage));

    test(title("@sanity ProjectSearch and Select project"), withErrorCapture(async ({ page }) => searchAndSelectProject(page)));

    test(title("@sanity Edit project description persists"), withErrorCapture(async ({ page }) => editProjectDescription(page)));

    test(title("@sanity Select first project displayed"), withErrorCapture(async ({ page }) => selectFirstProject(page)));

    test(title("@sanity Project dashboard loads (open project)"), withErrorCapture(async ({ page }) => verifyProjectDashboardLoads(page)));
  });

  // ── 2. Checks that do not depend on each other ──────────────────────────────
  test.describe("Checks", () => {
    test.describe.configure({ retries: 0 });

    test.beforeEach("Url Calling", async ({ page }) => {
      const failedSetup = setupFailure();
      test.skip(!!failedSetup, `Skipped: setup test failed ("${failedSetup}"), so there is no project to work on.`);
      loadState();
      await openApp(page);
    });
    test.afterEach(() => saveState());

    // ── Documents and ontologies ───────────────────────────────────────────────
    test(title("@sanity Upload document and Generate Functional Metrics"), withErrorCapture(async ({ page }) => uploadAndGenerateFunctional(page)));

    test(title("@sanity Upload document with Architecture Ontology"), withErrorCapture(async ({ page }) => uploadArchitectureOntology(page)));

    test(title("@sanity Generate Design ontology"), withErrorCapture(async ({ page }) => generateDesignOntology(page)));

    test(title("@sanity Document validation and Review (Improve / Reject)"), withErrorCapture(async ({ page }) => reviewImproveAndReject(page)));

    test(title("@sanity Review (Approve) merges the draft into the graph"), withErrorCapture(async ({ page }) => reviewApprove(page)));

    test(title("@sanity Generate Code Ontology"), async ({ page, adminPage }) => generateCodeOntology(page, adminPage));

    // ── Artifacts / graph ──────────────────────────────────────────────────────
    test(title("@sanity Generate artifact (Functional Documentation, Plain HTML)"), withErrorCapture(async ({ page }) => generateAndValidatePlainHtmlArtifact(page)));

    test(title("@sanity Graph visualizer opens and connects"), withErrorCapture(async ({ page }) => verifyGraphVisualizer(page)));

    // ── AI chat agent ──────────────────────────────────────────────────────────
    test(title("@sanity AIChat Basic agent test"), async ({ page, request }) => verifyAiChatNamesRealPersonas(page, request));

    // ── Backend API (calls recorded from the UI flows above; see Pages/apiClient.js) ──
    test(title("@sanity API - POST /projects authorization"), async ({ request }) => apiCreateProjectAuthorization(request));

    //Need to add upload document api
  
    test(title("@sanity API - POST impact-analysis-runs authorization"), async ({ request }) => apiImpactAnalysisAuthorization(request));

    test(title("@sanity API - POST regenerate-embeddings authorization"), async ({ request }) => apiRegenerateEmbeddingsAuthorization(request));

    test(title("@sanity API - GET functional-graph Persona"), async ({ request }) => apiReadPersonas(request));

    // ── Theme ──────────────────────────────────────────────────────────────────
    test(title("@sanity Theme Change"), withErrorCapture(async ({ page }) => changeTheme(page)));

    // ── Export / Import ────────────────────────────────────────────────────────
    test(title("@sanity Export project (Functional scope)"), async ({ page }) => exportProject(page));

    test(title("@sanity Import project bundle and reject an invalid bundle"), async ({ page, adminPage }) => importProjectAndRejectInvalidBundle(page, adminPage));

    // ── Restore, delete and permanent delete ───────────────────────────────────
    test(title("@sanity Archive then Restore a project"), async ({ page }) => archiveThenRestoreProject(page));

    test(title("@sanity Delete (archive) created projects"), async ({ adminPage }) => deleteCreatedProjects(adminPage));

    test(title("@sanity Permanently delete an archived project"), async ({ page, adminPage }) => permanentlyDeleteArchivedProject(page, adminPage));
  });
});
