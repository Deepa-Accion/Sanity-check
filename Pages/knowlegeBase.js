import { test, expect } from "@playwright/test";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { checkAndRecoverFromAppError } from "../tests/test-utils.mjs";
import { DEFAULT_BASE_URL } from "./dashboardPage.js";
import { settle, stateOf } from "./permissionProbe.js";
import { shareProject } from "./projectSharing.js";
import { projectState, createTrackedProject, ensureProjectOpen, stamp } from "./projectPage.js";
import { ACTING_ROLE, ROLE_LABEL, can } from "../tests/role-permissions.mjs";

// Get __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Page Object for BreezeAI Dashboard
// Encapsulates actions like creating a project

/**
 * Create a new project from the BreezeAI dashboard.
 * Adjust selectors as needed to match the real UI.
 * @param {import('@playwright/test').Page} page
 * @param {string} projectName
 */


export async function uploadDocumentInKnowledgeBase(page, fileType = 'pdf') {
  // Click Knowledge Base tab
  let kbBtn = page.locator("li.relative > button[aria-label='Knowledge Base']");
  let found = await kbBtn.isVisible().catch(() => false);
  if (!found) {
    kbBtn = page.locator('button').filter({ hasText: /Knowledge\s+Base/i });
  }
  await kbBtn.click();
  await page.waitForTimeout(2000);
  
  // Click Initialize Knowledge button
  let initBtn = page.getByRole('button', { name: /initialize\s+knowledge/i }).first();
  found = await initBtn.isVisible().catch(() => false);
  if (!found) {
    initBtn = page.locator('button').filter({ hasText: /Initialize\s+Knowledge/i }).first();
  }
  await initBtn.click();
  await page.waitForTimeout(1000);
  
  // Click image for upload
  const imgBtn = page.getByRole('img').nth(1);
  found = await imgBtn.isVisible().catch(() => false);
  if (found) {
    await imgBtn.click();
  }
  
  // Set file input
  const fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.count().catch(() => 0)) {
    const filePath = join(__dirname, '..', 'test-data', 'documents', `fileName.${fileType}`);
    await fileInput.setInputFiles(filePath);
  }
  
  await page.waitForTimeout(2000);
  
  // Select Functional Ontology
  let ontologyDiv = page.locator('div').filter({ hasText: /^Functional\s+Ontology$/i }).nth(1);
  found = await ontologyDiv.isVisible().catch(() => false);
  if (found) {
    await ontologyDiv.click();
  }
  
  // Click Start Analysis
  let analysisBtn = page.getByRole('button', { name: /Start\s+Analysis/i });
  found = await analysisBtn.isVisible().catch(() => false);
  if (found) {
    await analysisBtn.click();
  }
}

export async function uploadFirstpdfDocument(page) {
  console.log('[uploadFirstDocumentInKnowledgeBase] Navigating to functional ontology page');
  await _navigateToOntologyPage(page, 'functional');
  const filePath = `${__dirname}/../test-data/documents/ice_cream_ecommerce.pdf`;
  await _uploadFileOnOntologyPage(page, filePath);
  console.log('[uploadFirstDocumentInKnowledgeBase] Upload complete');
}

export async function netButtonClickOnObardingPage(page) {
  const nextBtn = page.getByRole('button', { name: /Next/i }).first();
}

export async function uploadFirstDocumentInKnowledgeBase(page, fileType = 'pdf') {
  console.log('[uploadFirstDocumentInKnowledgeBase] Navigating to functional ontology page');
  await _navigateToOntologyPage(page, 'functional');
  const filePath = `${__dirname}/../test-data/documents/fileName.${fileType}`;
  console.log('[uploadFirstDocumentInKnowledgeBase] Uploading:', filePath);
  await _uploadFileOnOntologyPage(page, filePath);
  console.log('[uploadFirstDocumentInKnowledgeBase] Upload complete');
}

export async function uploadFirstDocumentForProject(page, fileType = 'pdf') {
  // Delegates to the proven file-chooser approach on the functional ontology page
  await uploadFirstDocumentInKnowledgeBase(page, fileType);
}

export async function ensureOnboardingPage(page, projectId) {
  const base = (process.env.TARGET_URL || 'https://ai.accionbreeze.com/').replace(/\/$/, '');
  if (!page.url().includes('onboarding')) {
    await page.goto(`${base}/onboarding/${projectId}`);
    await expect(page).toHaveURL(/onboarding/);
  }
  await page.waitForLoadState('networkidle');
}

export async function generateFunctionalOntology(page, fileName = 'fileName.txt') {
  console.log('[generateFunctionalOntology] Navigating to functional ontology page');
  await _navigateToOntologyPage(page, 'functional');

  // Uploading no longer generates anything: the document row has its own Generate button,
  // and the functional graph only exists once that row reaches "Merged".
  await generateOntologiesForDocument(page, fileName, ['Functional']);

  // The panel can lag behind a merge, so refresh until personas appear.
  await expect.poll(async () => {
    await page.getByRole('button', { name: 'Refresh All Data' }).click();
    return getGraphColumnCount(page, 'PERSONA');
  }, { message: 'Functional ontology should contain personas after generation', timeout: 60000, intervals: [3000] }).toBeGreaterThan(0);
  console.log('[generateFunctionalOntology] Functional ontology generated');
}

export async function uploadFirstDocumentInKnowledgeBasewithartictecturemodelingOntology(page, fileType = 'txt') {
  console.log('[uploadArchitecture] Navigating to architecture ontology page');
  await _navigateToOntologyPage(page, 'architecture');
  const filePath = `${__dirname}/../test-data/documents/architecture.txt`;
  console.log('[uploadArchitecture] Uploading:', filePath);
  await _uploadFileOnOntologyPage(page, filePath);
  console.log('[uploadArchitecture] Upload complete');
}

export async function uploadDocumentwithDesignOntology(page, fileType = 'pdf') {
  console.log('[uploadDesign] Navigating to design ontology page');
  await _navigateToOntologyPage(page, 'design');
  const filePath = `${__dirname}/../test-data/documents/fileName.${fileType}`;
  console.log('[uploadDesign] Uploading:', filePath);
  await _uploadFileOnOntologyPage(page, filePath);
  console.log('[uploadDesign] Upload complete');
}


// ─── Internal helpers ────────────────────────────────────────────────────────

function _extractProjectUuid(page) {
  const m = page.url().match(/(?:dashboard|ontology)\/([0-9a-f-]{30,})/i);
  return m?.[1] || null;
}

async function _navigateToOntologyPage(page, type) {
  await checkAndRecoverFromAppError(page);
  const uuid = _extractProjectUuid(page);
  if (!uuid) throw new Error(`[navigateToOntologyPage] Cannot find project UUID in URL: ${page.url()}`);
  const base = (process.env.TARGET_URL || 'https://ai.accionbreeze.com/').replace(/\/$/, '');
  const target = `${base}/ontology/${uuid}/${type}`;
  if (!page.url().includes(`/ontology/${uuid}/${type}`)) {
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
  }
}

async function _uploadFileOnOntologyPage(page, filePath) {
  const uploadBtn = page.getByRole('button', { name: /Upload Documents/i }).first();
  await uploadBtn.waitFor({ state: 'visible', timeout: 15000 });
  await uploadBtn.click();

  // The modal is a div[role="dialog"], not a <dialog> tag — must use getByRole
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 20000 });

  // Use file-chooser event — direct setInputFiles on the hidden input won't
  // trigger the React state update so "Upload All" never appears
  const chooserPromise = page.waitForEvent('filechooser', { timeout: 15000 });
  const dragZone = dialog.getByText(/Drag.*drop files here/i).first();
  if (await dragZone.isVisible().catch(() => false)) {
    await dragZone.click();
  } else {
    await dialog.click();
  }
  const chooser = await chooserPromise;
  await chooser.setFiles(filePath);

  // After file is selected the "Upload All" button appears — click it
  const uploadAllBtn = page.getByRole('button', { name: /Upload All/i }).first();
  await uploadAllBtn.waitFor({ state: 'visible', timeout: 15000 });
  await uploadAllBtn.click();
  await page.waitForTimeout(3000);
}

// ─── Exported tab helper ──────────────────────────────────────────────────────

export async function selectKnowleedgeBaseTab(page, type = 'functional') {
  await _navigateToOntologyPage(page, type);
}
export async function generateFunctionalMetric(page) {
  console.log('[generateFunctionalMetric] Navigating to functional ontology page');
  await _navigateToOntologyPage(page, 'functional');
  await page.waitForTimeout(2000);

  // Wait for at least one document to show "Generated" status (up to 3 min)
  console.log('[generateFunctionalMetric] Waiting for document to reach Generated status...');
  await expect.poll(async () => {
    const generated = await page.locator('p:has-text("Generated")').first().isVisible().catch(() => false);
    if (!generated) {
      // Click Refresh if available to check latest status
      const refreshBtn = page.locator('button[aria-label*="refresh" i], button:has-text("Refresh")').first();
      await refreshBtn.click().catch(() => {});
      await page.waitForTimeout(2000);
    }
    return generated;
  }, { timeout: 180000, intervals: [5000, 10000, 15000] }).toBe(true);
  console.log('[generateFunctionalMetric] Functional metrics confirmed as Generated');
}

export async function generateArchitectureOntology(page) {
  console.log('[generateArchitectureOntology] Navigating to architecture ontology page');
  await _navigateToOntologyPage(page, 'architecture');
  await page.waitForTimeout(2000);

  // Click any "Generate" buttons for documents not yet generated
  const generateBtns = page.getByRole('button', { name: /^Generate$/i });
  const count = await generateBtns.count();
  if (count > 0) {
    console.log(`[generateArchitectureOntology] Clicking ${count} Generate button(s)`);
    for (let i = 0; i < count; i++) {
      await generateBtns.nth(i).click().catch(() => {});
      await page.waitForTimeout(500);
    }
  }

  // Wait for at least one document to show "Generated" status (up to 3 min)
  console.log('[generateArchitectureOntology] Waiting for document to reach Generated status...');
  await expect.poll(async () => {
    const generated = await page.locator('p:has-text("Generated")').first().isVisible().catch(() => false);
    if (!generated) {
      const refreshBtn = page.locator('button:has-text("Refresh")').first();
      await refreshBtn.click().catch(() => {});
      await page.waitForTimeout(2000);
    }
    return generated;
  }, { timeout: 180000, intervals: [5000, 10000, 15000] }).toBe(true);
  console.log('[generateArchitectureOntology] Architecture ontology confirmed as Generated');
}

export async function connectRepoInKnowledgeBase(page, gitURL) {
  await page.locator("li.relative > button[aria-label='Knowledge Base']").click();
  await page.waitForTimeout(2000);
  
}

export async function uploadDocumentInAIChat(page, fileType = 'pdf', projectId) {
  await page.goto(`${process.env.TARGET_URL || "https://ai.accionbreeze.com/"}chat/requirement_agent/${projectId}`);
  const filePath = join(__dirname, '..', 'test-data', 'documents', `fileName.${fileType}`);
  await page.locator('input[type="file"]').first().setInputFiles(filePath);
}

// ─── Document-row ontology generation (current Sources panel) ─────────────────
// Flow verified on Dev: row "Generate" -> "Impact agent" dialog -> pick ontologies,
// optionally "Skip approval" -> "Generate (N)" -> row goes In Progress -> Merged.
// NOTE: a status of "Not Generated" also contains the word "Generated", so never
// match on that substring - assert on "Merged" instead.

export function documentRow(page, fileName) {
  return page
    .locator('div')
    .filter({ has: page.getByRole('checkbox', { name: `Select ${fileName}`, exact: true }) })
    .filter({ hasText: /Created/ }) // the full card (status + actions), not just the checkbox wrapper
    .last();
}

/**
 * Generate the given ontologies for an uploaded document and wait until it is merged.
 * Approval is skipped so the run needs no manual review step.
 * @param {string} fileName       document as listed in Sources (e.g. "fileName.txt")
 * @param {string[]} ontologies   any of "Functional" | "Design" | "Architecture" | "Code"
 * @returns {Promise<'Merged'|'Ready for review'>} the final state of the document row
 */
export async function generateOntologiesForDocument(page, fileName, ontologies = ['Functional'], { timeout = 300000, skipApproval = true } = {}) {
  const row = documentRow(page, fileName);
  await expect(row, `Document "${fileName}" should be listed in Sources`).toBeVisible({ timeout: 30000 });
  await row.getByRole('button', { name: 'Generate', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Select ontologies to analyze/i)).toBeVisible();

  // Only Functional is pre-selected. Selecting Design also includes Functional.
  const wanted = new Set(ontologies);
  const clickCard = (name) => dialog.getByText(name, { exact: true }).first().click();
  for (const name of ['Design', 'Architecture', 'Code']) {
    if (wanted.has(name)) await clickCard(name);
  }
  if (!wanted.has('Functional') && !wanted.has('Design')) await clickCard('Functional');

  const skipSwitch = dialog.getByRole('switch');
  if (((await skipSwitch.getAttribute('aria-checked')) === 'true') !== skipApproval) await skipSwitch.click();
  await expect(skipSwitch).toHaveAttribute('aria-checked', String(skipApproval));

  await dialog.getByRole('button', { name: /^Generate \(\d+\)$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });

  // "Skip approval" is not always honored (Design has been seen ending in "Ready for review"),
  // so accept either end state and report which one occurred.
  const currentRow = () => documentRow(page, fileName);
  await expect(
    currentRow(),
    `"${fileName}" did not reach "Merged" or "Ready for review" for ${ontologies.join(', ')} within ${timeout / 1000}s`
  ).toContainText(/Merged|Ready for review/, { timeout });
  return /Merged/.test(await currentRow().innerText()) ? 'Merged' : 'Ready for review';
}

/** Read the node count shown in a graph column header, e.g. "PERSONA 2" -> 2. */
export async function getGraphColumnCount(page, columnLabel) {
  // Headers are upper-cased by CSS, so match case-insensitively on the DOM text.
  const header = page.locator('div').filter({ hasText: new RegExp(`^\\s*${columnLabel}\\s*\\d+`, 'i') }).last();
  await expect(header, `Column header "${columnLabel}" should be visible`).toBeVisible({ timeout: 15000 });
  const text = await header.innerText();
  return Number(text.match(/\d+/)?.[0] ?? 0);
}


// ─── Review flow (Ready for review -> Review -> Improve / Reject / Approve) ───

/** Open the review panel of a document that is "Ready for review". */
export async function openDocumentReview(page, fileName) {
  await documentRow(page, fileName).getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText(`Review: ${fileName}`)).toBeVisible({ timeout: 30000 });
  for (const name of ['Reject', 'Improve', 'Approve']) {
    await expect(page.getByRole('button', { name, exact: true }), `"${name}" in the review panel`).toBeVisible();
  }
}

/**
 * Improve: shows the chat agent. Sending feedback must be accepted by the agents service, the agent
 * must finish revising ("Agent is revising the draft..." disappears) and its reply must reference
 * the request (the instruction text appears in the thread more than once: user message + reply).
 * @param {string} keyword a distinctive word from the instruction that the agent's reply should echo
 */
export async function improveDraft(page, instruction, keyword, { timeout = 180000 } = {}) {
  await page.getByRole('button', { name: 'Improve', exact: true }).click();
  await expect(page.getByText('Improve this draft')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeVisible();
  const feedback = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/feedback$/.test(new URL(r.url()).pathname),
    { timeout: 30000 }
  );
  const box = page.getByPlaceholder('Describe what to change…');
  await box.fill(instruction);
  await box.press('Enter');
  expect((await feedback).status(), 'Improve feedback should be accepted by the agent').toBe(200);

  await expect(page.getByText('Agent is revising the draft'), 'Agent should finish revising').toBeHidden({ timeout });
  await expect
    .poll(() => page.getByText(new RegExp(keyword, 'i')).count(), {
      message: `Agent reply should reference "${keyword}" (user message + reply = at least 2 mentions)`,
      timeout: 60000,
    })
    .toBeGreaterThanOrEqual(2);
}

/** Approve: the run is applied to the graph and the document moves Merging -> Merged. */
export async function approveDraft(page, fileName, { timeout = 180000 } = {}) {
  const approved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/approve$/.test(new URL(r.url()).pathname),
    { timeout: 30000 }
  );
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  expect((await approved).status(), 'Approve should return 200').toBe(200);
  await expect(documentRow(page, fileName), `"${fileName}" did not reach "Merged" after approval`).toContainText(/Merged/, { timeout });
}

/**
 * Reject: no confirmation dialog; the run is rejected and the graph is left unchanged.
 * While the agent is still working on an Improve revision the backend answers 409 (conflict),
 * so retry until it settles, then require a 200.
 */
export async function rejectDraft(page, fileName, { timeout = 180000 } = {}) {
  const deadline = Date.now() + timeout;
  let status = 0;
  while (Date.now() < deadline) {
    const rejected = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/reject$/.test(new URL(r.url()).pathname),
      { timeout: 30000 }
    );
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    status = (await rejected).status();
    if (status !== 409) break;
    await page.waitForTimeout(5000); // revision still running - try again
  }
  expect(status, 'Reject should return 200 (409 means the agent was still busy for the whole wait)').toBe(200);
  await expect(documentRow(page, fileName)).toContainText(/Rejected/, { timeout: 30000 });
  await expect(documentRow(page, fileName).getByRole('button', { name: 'View summary' })).toBeVisible();
}

/** Upload a file the app must refuse (unsupported type) and return the message shown. */
export async function uploadUnsupportedFile(page, { name, mimeType, buffer }) {
  await page.getByRole('button', { name: /Upload Documents/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const chooserPromise = page.waitForEvent('filechooser', { timeout: 15000 });
  await dialog.getByText(/Drag.*drop files here/i).first().click();
  await (await chooserPromise).setFiles({ name, mimeType, buffer });
  const message = page.getByText(/files are supported\./i).first();
  await expect(message, `"${name}" should be rejected with a supported-types message`).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /Upload All/i }), 'Nothing should be queued for upload').toBeHidden();
  const text = (await message.innerText()).trim();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  return text;
}


// ── Document and ontology scenarios (role-aware, per the Roles and Permissions Matrix) ──

const R = ACTING_ROLE;

// A Viewer cannot create a project, so the End User prepares one (with a generated functional
// ontology) and shares it with the Viewer account - that is the project the Viewer run works on.
export async function prepareSharedProjectForViewer(ownerPage) {
  await ownerPage.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  projectState.projectName = `SanityCheck-${stamp()}-Automation`;
  projectState.projectId = await createTrackedProject(ownerPage, projectState.projectName);
  await ownerPage.goto(`${DEFAULT_BASE_URL}dashboard/${projectState.projectId}`, { waitUntil: 'domcontentloaded' });
  await uploadFirstDocumentInKnowledgeBase(ownerPage, 'txt');
  await generateOntologiesForDocument(ownerPage, 'fileName.txt', ['Functional']);
  await shareProject(ownerPage, projectState.projectId, process.env.BREEZE_USERNAME_VIEWER, 'Viewer');
}

// A Viewer is not shown the document list at all (no rows, checkboxes, Upload or Generate), so the page
// is "ready" when the project header and the graph panel are there, not when a document is listed.
async function waitForProjectOntologyPage(page) {
  await expect(
    page.getByRole('button', { name: projectState.projectName }).first(),
    `The shared project should open for ${ROLE_LABEL[R]} (url: ${page.url()})`
  ).toBeVisible({ timeout: 30000 });
}

// Documents are uploaded and generated from the ontology pages: a read-only role must not be offered
// Upload and must see Generate disabled.
export async function expectOntologyActionsBlocked(page, type) {
  await page.goto(`${DEFAULT_BASE_URL}ontology/${projectState.projectId}/${type}`, { waitUntil: 'domcontentloaded' });
  await waitForProjectOntologyPage(page);
  // Case-insensitive on purpose: the button reads "Upload Documents", and a case-sensitive match would never find it.
  // Check every way in: the Upload button, any "upload" control, and the file input / drag-drop zone.
  // Upload is hidden (not disabled) for a Viewer, so count VISIBLE matches: removed from the page and
  // hidden by CSS both pass, while a visible button (enabled or disabled) fails.
  const uploadEntryPoints = {
    'Upload Documents button': page.getByRole('button', { name: /Upload\s+Documents?/i }),
    'any upload button or link': page.getByRole('button', { name: /upload/i }).or(page.getByRole('link', { name: /upload/i })),
    'drag-and-drop zone': page.getByText(/Drag.*drop files here/i),
  };
  const visibleCount = async (locator) => (await Promise.all((await locator.all()).map((l) => l.isVisible()))).filter(Boolean).length;
  for (const [label, locator] of Object.entries(uploadEntryPoints)) {
    expect(await settle(page, () => visibleCount(locator)), `${label} must be hidden from ${ROLE_LABEL[R]}`).toBe(0);
  }
  await expect(page.getByRole('dialog'), `No upload dialog should be open for ${ROLE_LABEL[R]}`).toBeHidden();
  // Not usable: disabled while the document is still "Not Generated", or gone once it is already merged.
  const generate = await settle(page, () => stateOf(page.getByRole('button', { name: 'Generate', exact: true })));
  expect(['absent', 'disabled'], `Generate must not be available to ${ROLE_LABEL[R]} (was "${generate}")`).toContain(generate);
}

export async function uploadAndGenerateFunctional(page) {
  await ensureProjectOpen(page);
  if (!can(7)) {
    // Matrix row 7: a Viewer cannot upload or generate, but can view what the End User generated.
    await expectOntologyActionsBlocked(page, 'functional');
    // Load the page once and let its data arrive (reloading on every poll would only ever show the loading state).
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForProjectOntologyPage(page);
    await expect
      .poll(() => getGraphColumnCount(page, 'PERSONA'), {
        message: 'The Viewer should see the personas generated for the shared project',
        timeout: 60000,
        intervals: [2000],
      })
      .toBeGreaterThan(0);
    return;
  }
  await uploadFirstDocumentInKnowledgeBase(page, 'txt');

  // Agent validation: generating must start a run on the agents service (impact-analysis-runs)
  const agentRun = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/impact-analysis-runs$/.test(new URL(r.url()).pathname),
    { timeout: 60000 }
  );
  await generateOntologiesForDocument(page, 'fileName.txt', ['Functional']);
  expect((await agentRun).status(), 'Impact-analysis agent run should be accepted (202)').toBe(202);

  // The panel can lag behind a merge (known refresh issue), so refresh until personas appear.
  await expect.poll(async () => {
    await page.getByRole('button', { name: 'Refresh All Data' }).click();
    return getGraphColumnCount(page, 'PERSONA');
  }, { message: 'Functional ontology should contain personas after generation', timeout: 60000, intervals: [3000] }).toBeGreaterThan(0);
}

export async function uploadArchitectureOntology(page) {
  await ensureProjectOpen(page);
  if (!can(13)) {
    await expectOntologyActionsBlocked(page, 'architecture'); // matrix row 13
    return;
  }
  await uploadFirstDocumentInKnowledgeBasewithartictecturemodelingOntology(page, 'txt');
  await generateOntologiesForDocument(page, 'architecture.txt', ['Architecture']);
}

export async function generateDesignOntology(page) {
  await ensureProjectOpen(page);
  if (!can(19)) {
    await expectOntologyActionsBlocked(page, 'design'); // matrix row 19
    return;
  }
  await uploadDocumentwithDesignOntology(page, 'pdf');
  const state = await generateOntologiesForDocument(page, 'fileName.pdf', ['Design']);
  if (state !== 'Merged') {
    // Generation succeeded but the app held the result for review; nothing is merged to assert on.
    test.info().annotations.push({ type: 'note', description: `Design generation ended in "${state}" (approval not skipped)` });
    return;
  }

  await expect.poll(async () => {
    await page.getByRole('button', { name: 'Refresh Design Data' }).click();
    return getGraphColumnCount(page, 'JOURNEY');
  }, { message: 'Design ontology should contain user journeys after generation', timeout: 60000, intervals: [3000] }).toBeGreaterThan(0);
}

export async function reviewImproveAndReject(page) {
  test.skip(!can(7), `${ROLE_LABEL[R]} cannot generate, so there is no draft to review (Generate is checked as blocked above).`);
  const reviewProjectName = `SanityReview-${stamp()}-Automation`;
  const reviewProjectId = await createTrackedProject(page, reviewProjectName);
  await page.goto(`${DEFAULT_BASE_URL}ontology/${reviewProjectId}/functional`, { waitUntil: 'domcontentloaded' });

  // Unsupported file types are refused with a clear message
  const message = await uploadUnsupportedFile(page, {
    name: 'bad_file.exe',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('MZ not a document'),
  });
  expect(message).toMatch(/PDF, DOCX, PPTX, XLSX, HTML, TXT, MD, CSV, JSON, JPG, PNG/);

  // A supported type is accepted and listed
  await uploadFirstDocumentInKnowledgeBase(page, 'docx');
  await expect(documentRow(page, 'fileName.docx'), 'Supported .docx should be listed').toContainText(/Not Generated/);

  // Generate WITHOUT skipping approval, then review: Improve (agent chat) and Reject
  await uploadFirstDocumentInKnowledgeBase(page, 'txt');
  const state = await generateOntologiesForDocument(page, 'fileName.txt', ['Functional'], { skipApproval: false });
  expect(state, "Without 'Skip approval' the draft must wait for review").toBe('Ready for review');

  await openDocumentReview(page, 'fileName.txt');
  await improveDraft(page, 'Add an Auditor persona', 'Auditor');
  await rejectDraft(page, 'fileName.txt');
  expect(await getGraphColumnCount(page, 'PERSONA'), 'Rejecting must leave the graph unchanged').toBe(0);
}

export async function reviewApprove(page) {
  test.skip(!can(7), `${ROLE_LABEL[R]} cannot generate, so there is no draft to approve (Generate is checked as blocked above).`);
  const approveProjectId = await createTrackedProject(page, `SanityApprove-${stamp()}-Automation`);
  await page.goto(`${DEFAULT_BASE_URL}ontology/${approveProjectId}/functional`, { waitUntil: 'domcontentloaded' });
  await uploadFirstDocumentInKnowledgeBase(page, 'txt');

  const state = await generateOntologiesForDocument(page, 'fileName.txt', ['Functional'], { skipApproval: false });
  expect(state, "Without 'Skip approval' the draft must wait for review").toBe('Ready for review');

  await openDocumentReview(page, 'fileName.txt');
  await approveDraft(page, 'fileName.txt');

  // Approving applies the draft: personas appear in the functional graph
  await expect.poll(async () => {
    await page.getByRole('button', { name: 'Refresh All Data' }).click();
    return getGraphColumnCount(page, 'PERSONA');
  }, { message: 'Approved draft should add personas to the graph', timeout: 60000, intervals: [3000] }).toBeGreaterThan(0);
}
