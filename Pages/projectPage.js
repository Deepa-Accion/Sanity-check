import { test, expect } from "@playwright/test";
import { fileURLToPath } from "url";
import { checkAndRecoverFromAppError } from "../tests/test-utils.mjs";
import {
  DEFAULT_BASE_URL,
  DashboardPage,
  createProject,
  projectCard,
  searchProject,
  selectProject,
  selectFirstListedProject,
  deleteProject,
} from "./dashboardPage.js";
import { SettingsPage } from "./settingsPage.js";
import { apiGet } from "./apiClient.js";
import { archiveProjectsAsAdmin } from "./adminCleanup.js";
import { settle, stateOf, observeMenu } from "./permissionProbe.js";
import { prepareSharedProjectForViewer } from "./knowlegeBase.js";
import { ACTING_ROLE, ROLE_LABEL, can } from "../tests/role-permissions.mjs";

const TARGET_URL = process.env.TARGET_URL || "https://ai.accionbreeze.com/";

export class ProjectPage {
  constructor(page) {
    this.page = page;
  }

  projectCard(projectName) {
    return this.page
      .locator("article, [data-testid*='project-card' i], div.bg-surface-card")
      .filter({ hasText: projectName })
      .first();
  }

  async openProjectOptionsMenu(projectName) {
    const card = this.projectCard(projectName);
    await expect(card).toBeVisible({ timeout: 20000 });

    const optionsButton = card.getByRole("button", { name: /project options/i }).first();
    await expect(optionsButton).toBeVisible({ timeout: 15000 });
    await optionsButton.click();

    const menu = this.page.getByRole("menu", { name: /project options/i }).first();
    await expect(menu).toBeVisible({ timeout: 15000 });
    return menu;
  }

  async deleteOrArchiveProject(projectName, { confirm = true } = {}) {
    const dialog = this.page.getByRole('alertdialog').filter({ hasText: /delete|archive/i }).first();
    let dialogVisible = false;
    let lastError;

    for (let attempt = 0; attempt < 3 && !dialogVisible; attempt += 1) {
      try {
        const menu = await this.openProjectOptionsMenu(projectName);
        const action = menu.getByRole("menuitem", { name: /^(delete|archive)$/i }).first();

        await expect(action).toBeVisible({ timeout: 10000 });
        // Normal click (waits for the menu item to stop animating); a forced click can land too early
        // and be swallowed. The confirm dialog can be slow on a loaded Dev server, so wait longer
        // before deciding the click was lost and retrying.
        await action.click();
        await expect(dialog).toBeVisible({ timeout: 20000 });
        dialogVisible = true;
      } catch (error) {
        lastError = error;
        if (attempt < 2) {
          await this.page.keyboard.press('Escape').catch(() => {});
          await this.page.waitForTimeout(1000);
        }
      }
    }

    if (!dialogVisible && lastError) {
      throw lastError;
    }
    await expect(dialog).toBeVisible({ timeout: 15000 });

    const confirmButton = dialog
      .getByRole('button', { name: /^(archive|delete|confirm)$/i })
      .last();

    if (confirm) {
      await expect(confirmButton).toBeVisible({ timeout: 15000 });
      await confirmButton.click();
      await expect(this.projectCard(projectName)).not.toBeVisible({ timeout: 20000 });
      return true;
    }

    const cancelButton = dialog.getByRole('button', { name: /cancel/i }).first();
    await expect(cancelButton).toBeVisible({ timeout: 15000 });
    await cancelButton.click();
    await expect(dialog).not.toBeVisible({ timeout: 15000 });
    return false;
  }
}


export async function openAllCards(page, projectId = null) {
  await expect(await knowlegeGraphGeneration(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await knowledgeGraphVisualization(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await architectureModeling(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await exploreSemanticModel(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await codeOntology(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await userStory(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await aiChatAssistant(page)).toBeTruthy();
  await projectHome(page, projectId);
  await expect(await designGeneration(page)).toBeTruthy();
}

async function openCard(page, patterns, label) {
  await page.waitForLoadState("domcontentloaded");
  await page.keyboard.press("Escape").catch(() => {});

  const locators = [];
  for (const pattern of patterns) {
    locators.push(page.getByRole("button", { name: pattern }).first());
    locators.push(page.getByRole("heading", { name: pattern }).first());
    locators.push(page.locator("button, [role='button'], h2, h3, h4, div").filter({ hasText: pattern }).first());
  }

  let target = null;
  for (const locator of locators) {
    const visible = await locator.isVisible({ timeout: 3000 }).catch(() => false);
    if (visible) {
      target = locator;
      break;
    }
  }

  if (!target) {
    throw new Error(`[projectPage] ${label} card not found`);
  }

  await expect(target).toBeVisible({ timeout: 10000 });
  await target.click();
  return true;
}

export async function projectHome(page, projectId = null) {
  await page.goto(`${TARGET_URL}dashboard/${projectId}`, { waitUntil: "domcontentloaded" });
  await checkAndRecoverFromAppError(page);
}

export async function knowlegeGraphGeneration(page) {
  await openCard(
    page,
    [/Generate\s+Functional\s+Model/i, /Functional\s+Personas/i, /Functional\s+Ontology/i],
    "Functional generation"
  );
}

export async function knowledgeGraphVisualization(page) {
  await openCard(
    page,
    [/Knowledge\s+Graph/i, /Interactive\s+Neo4j\s+visualization/i],
    "Knowledge graph visualization"
  );
}

export async function aiChatAssistant(page) {
  await openCard(page, [/AI\s+Chat\s+Assistant/i], "AI chat assistant");
}

export async function designGeneration(page) {
  await openCard(
    page,
    [/Mockups/i, /Design\s+UX\/UI\s+patterns/i, /Design\s+Generation/i],
    "Design generation"
  );
}

export async function architectureModeling(page) {
  await openCard(
    page,
    [/Architecture\s+Modeler/i, /Architecture\s+Services/i, /Architecture\s+Modeling/i],
    "Architecture modeling"
  );
}

export async function exploreSemanticModel(page) {
  await openCard(
    page,
    [/Semantic\s+Model/i, /Explore\s+Semantic\s+Model/i, /Explore\s+Analyze/i],
    "Semantic model"
  );
}

export async function codeOntology(page) {
  await openCard(
    page,
    [/Code\s+Insights/i, /Codebase\s+analysis/i, /Code\s+Ontology/i],
    "Code ontology"
  );
}

export async function userStory(page) {
  await openCard(
    page,
    [/Tickets/i, /Gherkin/i, /Functional\s+Documentation/i, /User\s+Story/i],
    "User story"
  );
}

// ---------------------------------------------------------------------------
// AI Chat Assistant interaction helpers (AG-7)
//
// The existing `aiChatAssistant` above only OPENS the chat panel. These helpers
// extend that to actually send a query and read back the assistant's response
// so regression tests can assert on the content. Selectors use the same
// multi-fallback style as the rest of this repo — adjust the concrete
// selectors if the live chat DOM differs.
// ---------------------------------------------------------------------------

// Broad selector for the assistant's rendered reply bubbles. Kept permissive
// because the chat DOM is not statically known; the last match is treated as
// the most recent assistant response.
const ASSISTANT_MESSAGE_SELECTOR =
  '[data-role="assistant"], [data-message-role="assistant"], [class*="assistant" i], ' +
  '[class*="bot" i], [class*="response" i], [class*="message" i]';

function chatInputLocator(page) {
  return page
    .locator(
      'textarea[placeholder*="ask" i], textarea[placeholder*="message" i], textarea[placeholder*="type" i], ' +
        'input[placeholder*="ask" i], input[placeholder*="message" i], input[placeholder*="type" i], ' +
        'textarea, [contenteditable="true"]'
    )
    .first();
}

/**
 * Type a query into the AI Chat Assistant input and submit it. Assumes the chat
 * panel is already open (call {@link aiChatAssistant} first).
 * @param {import('@playwright/test').Page} page
 * @param {string} query
 */
export async function sendChatQuery(page, query) {
  await page.waitForLoadState("domcontentloaded");

  const input = chatInputLocator(page);
  await expect(input).toBeVisible({ timeout: 15000 });
  await input.click();
  await input.fill(query);

  // Prefer an explicit Send/Submit control; fall back to pressing Enter.
  const sendBtn = page.getByRole("button", { name: /send|submit|ask/i }).first();
  const sendVisible = await sendBtn.isVisible({ timeout: 3000 }).catch(() => false);
  if (sendVisible) {
    await sendBtn.click();
  } else {
    await input.press("Enter");
  }

  console.log(`[projectPage] Sent chat query: ${query}`);
}

/**
 * Wait for the AI Chat Assistant to finish responding and return the text of
 * the latest assistant reply. Handles AI latency and token streaming by polling
 * until the last response's text stops changing (stable for two polls).
 * @param {import('@playwright/test').Page} page
 * @param {{ timeout?: number, minResponses?: number }} [opts]
 * @returns {Promise<string>} the final assistant response text
 */
export async function waitForChatResponse(page, { timeout = 120000, minResponses = 1 } = {}) {
  const responses = page.locator(ASSISTANT_MESSAGE_SELECTOR);

  // 1. Wait until at least one assistant reply is rendered.
  await expect
    .poll(async () => await responses.count().catch(() => 0), {
      timeout,
      intervals: [1000, 2000, 3000],
    })
    .toBeGreaterThanOrEqual(minResponses);

  // 2. Wait for streaming to settle: the last reply's text must be non-empty
  //    and unchanged across two consecutive polls.
  const last = responses.last();
  let prev = "";
  let stable = 0;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && stable < 2) {
    await page.waitForTimeout(2000);
    const text = (await last.innerText().catch(() => "")).trim();
    if (text && text === prev) {
      stable += 1;
    } else {
      stable = 0;
    }
    prev = text;
  }

  console.log(`[projectPage] Chat response (${prev.length} chars): ${prev.slice(0, 200)}`);
  return prev;
}

/**
 * Open the New Ontology dialog and connect a GitLab repository by URL.
 * Handles public repos (no PAT) and private repos (PAT required).
 *
 * BREEZEAI-866 — GitLab repository support
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} projectId
 * @param {{ repoUrl: string, name: string, isPrivate?: boolean, pat?: string }} opts
 * @returns {Promise<{ success: boolean, name: string }>}
 */
export async function connectGitLabRepo(page, projectId, { repoUrl, name, isPrivate = false, pat = "" }) {
  const baseUrl = process.env.TARGET_URL || "https://ai.accionbreeze.com/";

  console.log(`[connectGitLabRepo] Navigating to /code-ontology/${projectId}`);
  await page.goto(`${baseUrl}code-ontology/${projectId}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);

  const newBtn = page.locator("button").filter({ hasText: /New\s+Ontology/i }).first();
  await expect(newBtn).toBeVisible({ timeout: 15000 });
  await newBtn.click();
  await page.waitForTimeout(2000);

  // Switch to the GitLab / URL tab if one exists
  const gitlabTab = page.locator("button, [role='tab'], label").filter({ hasText: /^GitLab$/i }).first();
  const urlTab = page.locator("button, [role='tab']").filter({ hasText: /Repository\s*URL|Git\s*URL/i }).first();

  const gitlabVisible = await gitlabTab.isVisible({ timeout: 3000 }).catch(() => false);
  const urlTabVisible = await urlTab.isVisible({ timeout: 3000 }).catch(() => false);

  if (gitlabVisible) {
    await gitlabTab.click();
    await page.waitForTimeout(1000);
  } else if (urlTabVisible) {
    await urlTab.click();
    await page.waitForTimeout(1000);
  }

  // Fill in the ontology / repo name
  const nameInput = page
    .locator('input[placeholder*="Backend API" i], input[placeholder*="ontology name" i], input[placeholder*="name" i]')
    .first();
  const nameVisible = await nameInput.isVisible({ timeout: 5000 }).catch(() => false);
  if (nameVisible) {
    await nameInput.fill(name);
    console.log(`[connectGitLabRepo] Set name: "${name}"`);
  }

  // Fill in the repo URL
  const urlInput = page
    .locator(
      'input[placeholder*="gitlab" i], input[placeholder*="repo url" i], ' +
      'input[placeholder*="repository url" i], input[placeholder*="clone url" i], ' +
      'input[placeholder*="git url" i], input[placeholder*="url" i]'
    )
    .first();
  await expect(urlInput).toBeVisible({ timeout: 8000 });
  await urlInput.fill(repoUrl);
  console.log(`[connectGitLabRepo] Entered repo URL: ${repoUrl}`);

  // Fill in PAT for private repos
  if (isPrivate && pat) {
    const patInput = page
      .locator('input[placeholder*="token" i], input[placeholder*="PAT" i], input[placeholder*="access token" i], input[type="password"]')
      .first();
    const patVisible = await patInput.isVisible({ timeout: 3000 }).catch(() => false);
    if (patVisible) {
      await patInput.fill(pat);
      console.log("[connectGitLabRepo] PAT entered for private repo");
    } else {
      console.warn("[connectGitLabRepo] PAT input not found — UI may not require it yet");
    }
  }

  // Submit the dialog
  const saveBtn = page
    .locator("button")
    .filter({ hasText: /^Save$|^Connect$|^Submit$|^Add Repository$/i })
    .first();
  await expect(saveBtn).toBeVisible({ timeout: 5000 });
  await saveBtn.click();
  console.log("[connectGitLabRepo] Submitted — waiting for repo entry...");
  await page.waitForTimeout(5000);

  // Confirm the entry appeared in the list
  const entry = page.locator("div, li, tr").filter({ hasText: name }).first();
  const success = await entry.isVisible({ timeout: 20000 }).catch(() => false);

  console.log(`[connectGitLabRepo] Entry "${name}" visible: ${success}`);
  return { success, name };
}

/**
 * Poll the code ontology list until the named entry's row text contains
 * one of the accepted status strings, then return the matched status.
 * Reloads the page between polls to get fresh state from the backend.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} entryName
 * @param {{ acceptedStatuses?: string[], timeout?: number }} opts
 * @returns {Promise<string|null>} matched status, or null on timeout
 */
export async function waitForOntologyStatus(page, entryName, { acceptedStatuses = [], timeout = 60000 } = {}) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const row = page.locator("div, li, tr").filter({ hasText: entryName }).first();
    const rowVisible = await row.isVisible({ timeout: 2000 }).catch(() => false);

    if (rowVisible) {
      const rowText = await row.innerText().catch(() => "");
      for (const status of acceptedStatuses) {
        if (rowText.toLowerCase().includes(status.toLowerCase())) {
          console.log(`[waitForOntologyStatus] "${entryName}" → status: ${status}`);
          return status;
        }
      }
      console.log(`[waitForOntologyStatus] Current row text: ${rowText.slice(0, 120)} — polling...`);
    }

    await page.waitForTimeout(4000);
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
    await page.waitForTimeout(2000);
  }

  console.warn(`[waitForOntologyStatus] Timed out after ${timeout}ms for "${entryName}"`);
  return null;
}

/**
 * Navigate to the Code Ontology page for a project, create a new ontology entry
 * by uploading a pre-generated ndjson.gz dependency-tree file, then trigger
 * generation and wait for the entry to appear in the list.
 *
 * Prerequisites: generate the ndjson.gz once with:
 *   uvx --from git+https://github.com/accionlabs/breezeai-cog breezeai-cog \
 *     repo-to-json-tree --capture-statements --repo <repo-path> --out test-data/repos/
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} projectId
 * @param {string} ontologyName  Display name for the new ontology
 * @param {string} [fileName]    Filename inside the test-data/repos/ folder (default: sanity-check-repo.ndjson.gz)
 */
export async function uploadAndGenerateCodeOntology(page, projectId, ontologyName, fileName = 'sanity-check-repo.ndjson.gz') {
  const baseUrl = process.env.TARGET_URL || 'https://ai.accionbreeze.com/';
  const filePath = fileURLToPath(new URL(`../test-data/documents/${fileName}`, import.meta.url));

  console.log(`[codeOntology] Navigating to /code-ontology/${projectId}`);
  await page.goto(`${baseUrl}code-ontology/${projectId}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);

  // Open the create dialog
  const newBtn = page.locator('button').filter({ hasText: /New\s+Ontology/i }).first();
  await expect(newBtn).toBeVisible({ timeout: 15000 });
  await newBtn.click();
  await page.waitForTimeout(2000);
  console.log('[codeOntology] Opened New Ontology dialog');

  // Fill in the ontology name
  const nameInput = page.locator('input[placeholder*="Backend API" i]').first();
  await expect(nameInput).toBeVisible({ timeout: 8000 });
  await nameInput.fill(ontologyName);
  console.log(`[codeOntology] Set name: "${ontologyName}"`);

  // Upload the ndjson.gz — the file input accepts .json and .gz
  const fileInput = page.locator('#json-upload, input[accept*=".gz"]').first();
  console.log(`[codeOntology] Uploading: ${filePath}`);
  await fileInput.setInputFiles(filePath);
  await page.waitForTimeout(2000);

  // Click Save to submit
  const saveBtn = page.locator('button').filter({ hasText: /^Save$/i }).first();
  await expect(saveBtn).toBeVisible({ timeout: 5000 });
  await saveBtn.click();
  console.log('[codeOntology] Clicked Save — waiting for entry to appear...');
  await page.waitForTimeout(5000);

  // Confirm the ontology entry appeared in the list
  const ontologyEntry = page.locator('div, li, tr').filter({ hasText: ontologyName }).first();
  const appeared = await ontologyEntry.isVisible({ timeout: 30000 }).catch(() => false);
  if (appeared) {
    console.log(`[codeOntology] Ontology "${ontologyName}" created successfully`);
  } else {
    console.log('[codeOntology] Ontology entry not visible yet — may still be processing');
  }

  // Click Generate if a Generate button is present next to the entry
  const generateBtn = page.locator('button').filter({ hasText: /^Generate$/i }).first();
  const genVisible = await generateBtn.isVisible({ timeout: 5000 }).catch(() => false);
  if (genVisible) {
    console.log('[codeOntology] Clicking Generate...');
    await generateBtn.click();
    await page.waitForTimeout(10000);
    console.log('[codeOntology] Generation triggered — processing in background');
  } else {
    console.log('[codeOntology] No Generate button found — upload may be sufficient');
  }
}

// ---------------------------------------------------------------------------
// Current project dashboard (verified against Dev): header, "Ask Breeze" box,
// "Connect AI tools" dialog and the Explore section. The legacy card helpers above
// (openAllCards, aiChatAssistant, ...) target an older layout.
// ---------------------------------------------------------------------------

/** Assert the project dashboard has rendered its main sections. */
export async function expectProjectDashboardLoaded(page, projectName, { projectSettings = true } = {}) {
  await expect(page.getByRole("heading", { level: 1, name: projectName }), "Project title").toBeVisible({ timeout: 30000 });
  for (const name of ["Graph visualizer", "Connect AI tools", "Ask Breeze"]) {
    await expect(page.getByRole("button", { name }).first(), `"${name}" button`).toBeVisible();
  }
  // "Project settings" is only offered to roles that may edit the project (a Viewer does not get it).
  const settingsButton = page.getByRole("button", { name: "Project settings", exact: true });
  if (projectSettings) await expect(settingsButton, '"Project settings" button').toBeVisible();
  else await expect(settingsButton, 'A read-only role must not get "Project settings"').toBeHidden();
  await expect(page.getByPlaceholder(/Ask about this project/i)).toBeVisible();
  await expect(page.getByRole("region", { name: "Explore" }), "Explore section").toBeVisible();
  await expect(page.getByRole("tab", { name: /^Ontologies/ })).toBeVisible();
}

/**
 * Open "Connect AI tools" > "MCP only" and return the MCP server URL the app advertises.
 * Closes the dialog afterwards.
 */
export async function getAdvertisedMcpUrl(page) {
  await page.getByRole("button", { name: "Connect AI tools" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /Connect your AI coding tool/i })).toBeVisible();
  await dialog.getByRole("tab", { name: "MCP only" }).click();
  const command = dialog.getByText(/claude mcp add --transport http breeze-mcp https?:\/\/\S+/).first();
  await expect(command, "MCP setup command should be shown").toBeVisible();
  const url = (await command.innerText()).match(/https?:\/\/\S+/)?.[0];
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  return url;
}

/**
 * Ask the project's "Ask Breeze" agent a question and wait until it finishes answering.
 * @returns {Promise<string>} the visible page text after the answer completed
 */
export async function askBreeze(page, question, { timeout = 180000 } = {}) {
  await page.getByPlaceholder(/Ask about this project/i).fill(question);
  await page.getByRole("button", { name: "Ask Breeze" }).click();
  await expect(page, "Asking should open a chat thread").toHaveURL(/\/chat\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}/i, { timeout: 30000 });
  await expect(page.getByText(question).first()).toBeVisible();
  await expect(page.getByText("Breeze.AI processing"), "Agent should finish processing").toBeHidden({ timeout });
  await expect(page.getByRole("button", { name: /Stop generating/i })).toBeHidden({ timeout });
  return page.locator("main").innerText().catch(() => page.locator("body").innerText());
}

// ---------------------------------------------------------------------------
// Code Ontology cards (verified on Dev): each ontology is a card with an <h3> name,
// a "Status: <state>" line and Files / Functions / Classes / Lines of Code counts.
// (waitForOntologyStatus above matches the outermost page <div>, so it is unreliable.)
// ---------------------------------------------------------------------------

export function codeOntologyCard(page, ontologyName) {
  return page
    .locator("div")
    .filter({ has: page.getByRole("heading", { level: 3, name: ontologyName, exact: true }) })
    .filter({ hasText: /Status:/ })
    .last();
}

/** Read a numeric stat ("Files", "Functions", "Classes", "Lines of Code") from an ontology card. */
export async function getCodeOntologyStat(page, ontologyName, label) {
  const text = (await codeOntologyCard(page, ontologyName).innerText()).replace(/\s+/g, " ");
  const match = text.match(new RegExp(`${label}\\s+([\\d,]+)`));
  return match ? Number(match[1].replace(/,/g, "")) : null;
}

/**
 * Wait until the ontology's status is "Active" (embeddings finished). Fails fast on a
 * failed state. Reloads periodically because the list does not always live-update.
 */
export async function waitForCodeOntologyActive(page, ontologyName, { timeout = 240000 } = {}) {
  const card = codeOntologyCard(page, ontologyName);
  await expect(card, `Ontology "${ontologyName}" card should be listed`).toBeVisible({ timeout: 30000 });
  let polls = 0;
  await expect
    .poll(
      async () => {
        // The card is briefly absent while the page reloads, so a missing card means "not known yet", not an error.
        const text = await card.innerText({ timeout: 5000 }).catch(() => "");
        const status = text.replace(/\s+/g, " ").match(/Status:\s*(.*?)\s*(?:Time in the current status|Retry|Files|\d+s|$)/)?.[1] ?? "";
        if (/fail|error/i.test(status)) throw new Error(`Ontology "${ontologyName}" ended in status "${status}"`);
        if (!/active/i.test(status) && ++polls % 6 === 0) {
          await page.reload({ waitUntil: "domcontentloaded" });
        }
        return status;
      },
      { timeout, intervals: [5000], message: `Ontology "${ontologyName}" never became Active` }
    )
    .toMatch(/active/i);
}


/** Open the Graph visualizer from the project dashboard (enabled once an ontology exists). */
export async function openGraphVisualizer(page) {
  const button = page.getByRole("button", { name: "Graph visualizer", exact: true });
  await expect(button, "Graph visualizer is only enabled once an ontology exists").toBeEnabled({ timeout: 30000 });
  await button.click();
  await expect(page, "Should navigate away from the project dashboard").not.toHaveURL(/\/dashboard\//, { timeout: 30000 });
  await expect(page.getByText(/connected/i).first(), "Graph visualizer should report a connection").toBeVisible({ timeout: 60000 });
}

/** Code Ontology card menu -> Re-generate Embeddings (confirm) -> back to Active. */
export async function regenerateCodeOntologyEmbeddings(page, ontologyName) {
  const card = codeOntologyCard(page, ontologyName);
  await card.getByRole("button", { name: "More options" }).click();
  await page.getByText("Re-generate Embeddings", { exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(/Re-generate Embeddings\?/);
  const accepted = page.waitForResponse(
    (r) => r.request().method() === "POST" && /regenerate-embeddings/.test(r.url()),
    { timeout: 30000 }
  );
  await confirm.getByRole("button", { name: "Re-generate" }).click();
  expect((await accepted).status(), "Re-generate embeddings should be accepted (202)").toBe(202);
  await waitForCodeOntologyActive(page, ontologyName);
}

/**
 * New Ontology -> Git Integration: with an empty form, or an invalid repository URL,
 * "Test Connection" and "Save" must stay disabled. Closes the form afterwards.
 */
export async function expectGitFormBlocksInvalidInput(page) {
  await page.getByRole("button", { name: /New Ontology/ }).click();
  await page.getByRole("tab", { name: "Git Integration" }).click();
  const testConnection = page.getByRole("button", { name: "Test Connection" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(testConnection, "Test Connection with empty form").toBeDisabled();
  await expect(save, "Save with empty form").toBeDisabled();

  await page.getByPlaceholder("e.g. Backend API, Frontend App").fill("Invalid Git Form Check");
  await page.getByPlaceholder("https://github.com/org/repo").fill("not-a-url");
  // The token field's placeholder/visibility has varied between releases, so look it up loosely and
  // treat it as optional - the rule under test is that an invalid repository URL blocks Save/Test.
  const tokenInput = page
    .getByPlaceholder(/ghp_|token/i)
    .or(page.locator('input[type="password"]'))
    .first();
  if (await tokenInput.isVisible({ timeout: 3000 }).catch(() => false)) {
    await tokenInput.fill("x");
  } else {
    console.log("[codeOntology] Git token field not found - continuing without it");
  }
  await expect(testConnection, "Test Connection with an invalid URL").toBeDisabled();
  await expect(save, "Save with an invalid URL").toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
}


// ── Project lifecycle: create, open, edit, favourite, archive, restore, delete ──
// Shared by the sanity and regression suites. A suite that needs a project calls ensureProjectCreated()
// (optionally with its own state object) instead of creating one itself.

const R = ACTING_ROLE;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

// Shared state for a serial run. Every project created here is tracked so the delete scenario
// (and the afterAll safety net) only ever touches projects this run created.
export const projectState = {
  projectName: "",
  projectId: "",
  exportedBundlePath: "",
  createdProjects: new Set(),
};

/** afterAll safety net: a failed serial test skips the later ones (incl. delete), so archive anything left. */
export async function cleanupCreatedProjects(browser) {
  await archiveProjectsAsAdmin(browser, projectState.createdProjects);
}

export async function createTrackedProject(page, name) {
  let id = await createProject(page, name);
  // createProject falls back to the project name when the API gave no id, so read it from the URL instead.
  if (!UUID_RE.test(id)) id = new URL(page.url()).pathname.match(/\/dashboard\/([^/?#]+)/i)?.[1] || id;
  expect(id, `Project creation did not return an ID for ${name}`).toMatch(UUID_RE);
  projectState.createdProjects.add(name);
  console.log(`Project created: ${name} (${id})`);
  return id;
}

export async function ensureProjectCreated(page, state = projectState) {
  if (state.projectName && state.projectId) return state;
  if (!can(1)) {
    throw new Error(`${ROLE_LABEL[R]} cannot create projects; the "create project" test prepares a shared project and must run first.`);
  }
  state.projectName = `SanityCheck-${stamp()}-Automation`;
  state.projectId = await createTrackedProject(page, state.projectName);
  console.log('Project ID:', state.projectId);
  console.log('Project Name:', state.projectName);
  return state;
}

export async function ensureProjectOpen(page, state = projectState) {
  await ensureProjectCreated(page, state);
  if (!page.url().includes(`/dashboard/${state.projectId}`)) {
    await page.goto(`${DEFAULT_BASE_URL}dashboard/${state.projectId}`, { waitUntil: 'domcontentloaded' });
    await checkAndRecoverFromAppError(page);
  }
  await expect(page, `Project ${state.projectName} should be open`).toHaveURL(new RegExp(`/dashboard/${state.projectId}`));
}

// Role-dependent controls appear in stages, so read them until they stop changing.
export async function expectCreateProjectOffered(page, shouldBeOffered) {
  await expect(page.getByRole('tab', { name: 'My projects' })).toBeVisible({ timeout: 30000 });
  const state = await settle(page, () => stateOf(page.getByRole('button', { name: /create project/i })));
  expect(state === 'enabled', `"Create project" for ${ROLE_LABEL[R]}: matrix says ${shouldBeOffered ? 'allowed' : 'blocked'}`).toBe(shouldBeOffered);
}

// Archive (the app's "Delete") every project this run created, as Admin.
export async function archiveCreatedProjects(adminPage) {
  await adminPage.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  const dashboard = new DashboardPage(adminPage);
  for (const name of [...projectState.createdProjects]) {
    await dashboard.openProjectTab('All');
    await searchProject(adminPage, name);
    await deleteProject(adminPage, name);
    projectState.createdProjects.delete(name);
  }
}

// Archive a single project this run created. `allTab`: Admin finds other users' projects under "All".
export async function archiveOne(actor, name, { allTab = true } = {}) {
  await actor.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  if (allTab) await new DashboardPage(actor).openProjectTab('All');
  await searchProject(actor, name);
  await deleteProject(actor, name);
  projectState.createdProjects.delete(name);
}

export async function createAndVerifyProject(page, ownerPage) {
  if (can(1)) {
    await ensureProjectCreated(page);
  } else {
    // Matrix row 1: a Viewer cannot create projects. Then the End User prepares the shared project.
    await expectCreateProjectOffered(page, false);
    await prepareSharedProjectForViewer(ownerPage);
  }
  await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await searchProject(page, projectState.projectName);
  await expect(
    projectCard(page, projectState.projectName),
    can(1) ? 'Newly created project should be listed' : 'The project shared with the Viewer should be listed'
  ).toBeVisible();
}

export async function searchAndSelectProject(page) {
  await ensureProjectCreated(page);

  // A search with no match must not list the project
  await page.getByPlaceholder(/search projects/i).first().fill(`no-such-project-${Date.now()}`);
  await expect(projectCard(page, projectState.projectName)).toBeHidden();

  // A matching search lists it, and selecting it opens its dashboard
  await searchProject(page, projectState.projectName);
  await expect(projectCard(page, projectState.projectName)).toBeVisible();
  const openedId = await selectProject(page, projectState.projectName);
  expect(openedId).toBe(projectState.projectId);
}

export async function editProjectDescription(page) {
  await ensureProjectCreated(page);
  const settings = new SettingsPage(page);
  await settings.openProjectSettings(projectState.projectName);
  if (!can(3)) {
    // Matrix row 3: a Viewer cannot edit - the form has no Save button.
    expect(await settle(page, () => stateOf(page.getByRole('button', { name: 'Save', exact: true }))), `Save must not be offered to ${ROLE_LABEL[R]}`).toBe('absent');
    return;
  }
  const description = `Edited by sanity ${Date.now()}`;
  await settings.updateProjectDescription(description);
  // "Edit Project" opens Project Settings, so return to the project list to check the card.
  await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await searchProject(page, projectState.projectName);
  await expect(projectCard(page, projectState.projectName), 'Edited description should persist').toContainText(description);
}

export async function favouriteAndUnfavouriteProject(page) {
  await ensureProjectCreated(page); // only ever favourites the project this run created
  const dashboard = new DashboardPage(page);

  // searchProject() reloads (which resets to "My projects"), so re-open the Favourites tab on every attempt.
  const listedUnderFavourites = async () => {
    await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
    await dashboard.openProjectTab('Favourites');
    await page.getByPlaceholder(/search projects/i).first().fill(projectState.projectName);
    // isVisible() does not wait, so use waitFor to give the filtered list time to render.
    return projectCard(page, projectState.projectName).waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
  };

  // Wait for the save to complete before navigating, otherwise the in-flight request is aborted.
  const toggleFavourite = async (expectPressed) => {
    const saved = page.waitForResponse(
      (r) => ['POST', 'PUT', 'DELETE'].includes(r.request().method()) && /\/projects\/[^/]+\/favourite$/.test(new URL(r.url()).pathname),
      { timeout: 30000 }
    );
    await dashboard.clickProjectFavourite(projectState.projectName);
    expect((await saved).status(), 'Favourite toggle should be saved (200)').toBe(200);
    await expect(
      projectCard(page, projectState.projectName).getByRole('button', { name: 'Favourite project' })
    ).toHaveAttribute('aria-pressed', String(expectPressed));
  };

  await searchProject(page, projectState.projectName);
  await toggleFavourite(true);
  await expect
    .poll(listedUnderFavourites, { message: 'Favourited project should be listed under Favourites', timeout: 60000, intervals: [2000] })
    .toBe(true);

  // Toggle off from the same place it was set (the project list), not from inside the Favourites tab.
  await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await searchProject(page, projectState.projectName);
  await toggleFavourite(false);
  await expect
    .poll(async () => !(await listedUnderFavourites()), { message: 'Unfavourited project should leave Favourites', timeout: 60000, intervals: [2000] })
    .toBe(true);
}

export async function selectFirstProject(page) {
  const openedId = await selectFirstListedProject(page);
  expect(openedId, 'First listed project should open a project dashboard').toMatch(UUID_RE);
}

export async function verifyProjectDashboardLoads(page) {
  await ensureProjectOpen(page);
  await expectProjectDashboardLoaded(page, projectState.projectName, { projectSettings: can(3) });
}

export async function archiveThenRestoreProject(page) {
  if (!can(4)) {
    // Matrix row 4: a Viewer cannot delete - the project card menu has no Delete.
    await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
    await searchProject(page, projectState.projectName);
    const card = projectCard(page, projectState.projectName);
    const items = await observeMenu(page, () => card.getByRole('button', { name: /project options/i }).click());
    expect(Object.keys(items), `Delete must not be offered to ${ROLE_LABEL[R]}`).not.toContain('Delete');
    return;
  }
  const name = `SanityRestore-${stamp()}-Automation`;
  await createTrackedProject(page, name);
  await archiveOne(page, name, { allTab: R === 'admin' });
  projectState.createdProjects.add(name); // restored below, so keep tracking it for final cleanup

  const dashboard = new DashboardPage(page);
  await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await dashboard.openProjectTab('Archived');
  await searchProject(page, name);
  await expect(dashboard.projectCard(name)).toContainText(/days until permanent deletion/);
  await dashboard.restoreProject(name);

  await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  if (R === 'admin') await dashboard.openProjectTab('All');
  await searchProject(page, name);
  await expect(dashboard.projectCard(name), 'Restored project should be active again').toBeVisible();
}

export async function deleteCreatedProjects(adminPage) {
  expect(projectState.createdProjects.size, 'Nothing to delete - no project was created by this run').toBeGreaterThan(0);
  const names = [...projectState.createdProjects];
  await archiveCreatedProjects(adminPage);

  // Archived projects move to the Archived tab (restorable for 30 days)
  await adminPage.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await new DashboardPage(adminPage).openProjectTab('Archived');
  for (const name of names) {
    await searchProject(adminPage, name);
    await expect(projectCard(adminPage, name), `"${name}" should be listed under Archived`).toBeVisible();
  }
}

export async function permanentlyDeleteArchivedProject(page, adminPage) {
  test.skip(!can(4), `${ROLE_LABEL[R]} cannot delete projects (Delete is checked as blocked above).`);
  const name = `SanityPurge-${stamp()}-Automation`;
  await createTrackedProject(page, name);
  await archiveOne(page, name, { allTab: R === 'admin' });

  // Permanent delete is not a row in the matrix. Observed: only the System Admin is offered it; the
  // End User owner's archived card has just "Restore". Record that, then check the feature as Admin.
  let purger = page;
  if (R === 'default') {
    const ownerCard = new DashboardPage(page).projectCard(name);
    await page.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
    await new DashboardPage(page).openProjectTab('Archived');
    await page.getByPlaceholder(/search projects/i).first().fill(name);
    await expect(ownerCard).toBeVisible({ timeout: 30000 });
    const offered = await settle(page, () => ownerCard.getByRole('button').count());
    if (offered < 2) {
      test.info().annotations.push({
        type: 'not-in-matrix',
        description: 'The End User owner is not offered Permanently delete (only Restore); it is checked as Admin below.',
      });
    }
    purger = adminPage;
  }

  const dashboard = new DashboardPage(purger);
  await purger.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  await dashboard.openProjectTab('Archived');
  await searchProject(purger, name);
  await dashboard.permanentlyDeleteProject(name);
  // The purge continues in the background (about 3 minutes); nothing further to clean up.
}

export async function generateCodeOntology(page, adminPage) {
  if (!can(9)) {
    // Matrix row 9: a Viewer cannot add a code ontology. The app hides "New Ontology" for this role (it is
    // absent, not disabled), so accept hidden or disabled and fail only if a usable button is offered.
    await ensureProjectCreated(page);
    await page.goto(`${DEFAULT_BASE_URL}code-ontology/${projectState.projectId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByPlaceholder('Search ontologies...')).toBeVisible({ timeout: 30000 });
    const createButtons = page.getByRole('button', { name: /(New|Create|Add)\s+(Code\s+)?Ontology/i });
    const usable = async () => {
      let count = 0;
      for (const b of await createButtons.all()) {
        if ((await b.isVisible()) && (await b.isEnabled())) count++;
      }
      return count;
    };
    expect(await settle(page, usable), `"New Ontology" must be hidden or disabled for ${ROLE_LABEL[R]}`).toBe(0);
    return;
  }
  // Dedicated project - code ontology is independent of the functional project
  const codeProjectId = await createTrackedProject(page, `CodeOntology-${stamp()}-Automation`);
  const ontologyName = 'Sanity-check Automation Repo';
  await uploadAndGenerateCodeOntology(page, codeProjectId, ontologyName);
  await expect(codeOntologyCard(page, ontologyName), `Ontology "${ontologyName}" should be listed`).toBeVisible({ timeout: 60000 });
  await waitForCodeOntologyActive(page, ontologyName);

  // Counts are filled in while the ontology is processed, so assert them once it is Active.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(codeOntologyCard(page, ontologyName)).toBeVisible({ timeout: 30000 });
  for (const stat of ['Files', 'Functions', 'Lines of Code']) {
    // The list does not always live-update, so reload every few polls while the count is still empty.
    let polls = 0;
    await expect
      .poll(async () => {
        const value = await getCodeOntologyStat(page, ontologyName, stat).catch(() => null);
        if (!(value > 0) && ++polls % 4 === 0) {
          await page.reload({ waitUntil: 'domcontentloaded' });
        }
        return value;
      }, { message: `${stat} count of the parsed repo`, timeout: 180000, intervals: [2000, 5000, 5000] })
      .toBeGreaterThan(0);
  }

  // Matrix row 15: "Re-generate Embeddings" is for the System Admin only.
  if (can(15)) {
    await regenerateCodeOntologyEmbeddings(page, ontologyName);
  } else {
    const card = codeOntologyCard(page, ontologyName);
    const items = await observeMenu(page, () => card.getByRole('button', { name: 'More options' }).click());
    expect(Object.keys(items), `Re-generate Embeddings must not be offered to ${ROLE_LABEL[R]}`).not.toContain('Re-generate Embeddings');
    // The feature itself must still work, so run it as Admin.
    await adminPage.goto(`${DEFAULT_BASE_URL}code-ontology/${codeProjectId}`, { waitUntil: 'domcontentloaded' });
    await regenerateCodeOntologyEmbeddings(adminPage, ontologyName);
  }

  // Git Integration form validation
  await expectGitFormBlocksInvalidInput(page);
}

export async function verifyGraphVisualizer(page) {
  await ensureProjectOpen(page);
  await openGraphVisualizer(page);
}

export async function verifyAiChatNamesRealPersonas(page, request) {
  await ensureProjectOpen(page);
  // Ground truth: persona names stored in the functional graph
  const personas = await (await apiGet(request, `/functional-graph/${projectState.projectId}/Persona`)).json();
  // Persona nodes carry their display name in the `persona` field (e.g. { persona: "Admin", nameKey: "admin" }).
  const names = [...new Set(personas.data.map((node) => node.persona).filter(Boolean))];
  expect(names.length, 'Project must have personas to ask about').toBeGreaterThan(0);

  const after = await askBreeze(page, 'List the personas in this project.');
  expect(
    names.some((name) => after.toLowerCase().includes(name.toLowerCase())),
    `Answer should mention at least one real persona (${names.join(', ')})`
  ).toBe(true);
}

export async function verifyMcpAdvertised(page) {
  await ensureProjectOpen(page);
  const mcpUrl = await getAdvertisedMcpUrl(page);
  expect(mcpUrl, "MCP URL shown by 'Connect AI tools'").toMatch(/^https?:\/\/.+\/mcp$/);
}
