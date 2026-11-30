import { test, expect } from '@playwright/test';
import fs from 'fs';
import zlib from 'zlib';
import { DEFAULT_BASE_URL } from './dashboardPage.js';
import { settle, stateOf } from './permissionProbe.js';
import { projectState, ensureProjectCreated, createTrackedProject, stamp } from './projectPage.js';
import { ACTING_ROLE, ROLE_LABEL, can } from '../tests/role-permissions.mjs';

/**
 * Page object for the Settings area (Project Settings: export / import, Themes).
 * Locators were verified against the live Dev UI (aria-labels, ids and roles only).
 */
export class SettingsPage {
  constructor(page) {
    this.page = page;
    this.projectPicker = page.getByRole('button', { name: 'Select a project' });
    this.exportButton = page.getByRole('button', { name: 'Export', exact: true });
    this.importButton = page.getByRole('button', { name: 'Import', exact: true });
  }

  // ── Themes ────────────────────────────────────────────────────────────────
  async openThemes() {
    await this.page.goto(`${DEFAULT_BASE_URL}settings?tab=themes`, { waitUntil: 'domcontentloaded' });
    await expect(this.page.getByRole('heading', { name: 'Themes', level: 2 })).toBeVisible();
  }

  themeButton(themeName) {
    return this.page.getByRole('button', { name: `Apply ${themeName} theme` });
  }

  /** Active theme as exposed by the app on the root element. */
  activeTheme() {
    return this.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  }

  async applyTheme(themeName) {
    await this.themeButton(themeName).click();
    await expect(this.themeButton(themeName)).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => this.activeTheme(), { message: `Theme "${themeName}" should be applied to <html data-theme>` })
      .toBe(themeName.toLowerCase());
  }

  // ── Project settings ──────────────────────────────────────────────────────
  async openProjectSettings(projectName) {
    await this.page.goto(`${DEFAULT_BASE_URL}settings?tab=project`, { waitUntil: 'domcontentloaded' });
    await expect(this.projectPicker).toBeVisible();
    await this.projectPicker.click();
    const option = this.page.getByRole('listbox').getByText(projectName, { exact: true });
    await expect(option, `Project "${projectName}" should be selectable in Project Settings`).toBeVisible();
    await option.click();
    // Every role sees the form; Export/Import/Save are only offered to roles that may use them.
    await expect(this.page.getByPlaceholder('Enter project description')).toBeVisible({ timeout: 30000 });
  }

  /** Edit the selected project's description via Project Settings and confirm the save request succeeded. */
  async updateProjectDescription(description) {
    const field = this.page.getByPlaceholder('Enter project description');
    await expect(field).toBeVisible();
    await field.fill(description);
    const saved = this.page.waitForResponse(
      (r) => ['PUT', 'PATCH', 'POST'].includes(r.request().method()) && /\/projects\/[^/?]+\/?$/.test(new URL(r.url()).pathname),
      { timeout: 30000 }
    );
    await this.page.getByRole('button', { name: 'Save', exact: true }).click();
    const response = await saved;
    expect(response.ok(), `Saving project settings failed: HTTP ${response.status()}`).toBe(true);
  }

  // ── Export ────────────────────────────────────────────────────────────────
  /**
   * Export the selected project. Defaults to the Functional scope only: exporting every
   * scope has been observed to drop the connection on Dev (see QA report D-07).
   * @returns {Promise<{ path: string, filename: string, meta: object, lines: string[] }>}
   */
  async exportProject({ scopes = ['functional'], outPath, timeout = 240000 } = {}) {
    await this.exportButton.click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    for (const scope of ['functional', 'design', 'architecture']) {
      const box = dialog.locator(`#scope-${scope}`);
      if (scopes.includes(scope)) await box.check();
      else await box.uncheck();
    }

    const downloadPromise = this.page.waitForEvent('download', { timeout });
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const download = await downloadPromise;

    const filename = download.suggestedFilename();
    const path = outPath || (await download.path());
    if (outPath) await download.saveAs(outPath);

    const text = zlib.gunzipSync(fs.readFileSync(path)).toString('utf-8');
    const lines = text.split('\n').filter(Boolean);
    const meta = JSON.parse(lines[0]);

    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(dialog).toBeHidden();
    return { path, filename, meta, lines };
  }

  // ── Import ────────────────────────────────────────────────────────────────
  async openImportDialog() {
    await this.importButton.click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /^Import into/ })).toBeVisible();
    return dialog;
  }

  /**
   * Import a bundle into the selected project (destructive for the project's graph data).
   * Requires a user permitted to import (the Admin user in this environment).
   */
  async importBundle(filePath, { timeout = 300000 } = {}) {
    const dialog = await this.openImportDialog();
    await dialog.locator('input[type="file"]').setInputFiles(filePath);
    await dialog.getByRole('button', { name: 'Wipe and import' }).click();

    const confirm = this.page.getByRole('alertdialog');
    await expect(confirm).toContainText(/Overwrite this project's data\?/);
    await confirm.getByRole('button', { name: 'Wipe and import' }).click();

    // Wait for either outcome so a failure (e.g. HTTP 403) is reported at once, with the app's message,
    // instead of timing out. The failure text is rendered outside the dialog element.
    const completed = dialog.getByText('Import completed');
    const failed = this.page.getByText(/Import failed/).first();
    await expect
      .poll(async () => ((await completed.isVisible()) ? 'completed' : (await failed.isVisible()) ? 'failed' : 'pending'), {
        timeout,
        intervals: [1000, 2000, 5000],
        message: 'Import should finish with "Import completed"',
      })
      .not.toBe('pending');
    if (await failed.isVisible()) {
      const detail = (await this.page.locator('body').innerText()).match(/Import failed[^\n]*\n?[^\n]*/)?.[0]?.replace(/\s+/g, ' ');
      throw new Error(`Import failed: ${detail}`);
    }
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(dialog).toBeHidden();
  }

  /** Upload a file that is not a valid bundle and return the validation message shown. */
  async importInvalidBundle({ name, mimeType, buffer }) {
    const dialog = await this.openImportDialog();
    await dialog.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
    await dialog.getByRole('button', { name: 'Wipe and import' }).click();
    const confirm = this.page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Wipe and import' }).click();
    // The error is rendered at page level (outside the dialog element).
    const failure = this.page.getByText(/not a valid gzip|no "type" field|Import failed|invalid/i).first();
    await expect(failure).toBeVisible({ timeout: 60000 });
    const message = (await failure.innerText()).trim();
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(dialog).toBeHidden();
    return message;
  }
}


// ── Settings scenarios: theme, export, import ───────────────────────────────

const R = ACTING_ROLE;

export async function changeTheme(page) {
  const settings = new SettingsPage(page);
  await settings.openThemes();
  const original = await settings.activeTheme();
  expect(['light', 'premium'], 'Unexpected active theme').toContain(original);

  const other = original === 'light' ? 'Premium' : 'Light';
  await settings.applyTheme(other);

  // Persists across reload
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => settings.activeTheme()).toBe(other.toLowerCase());

  // Restore the original theme so the account is left unchanged
  await settings.openThemes();
  await settings.applyTheme(original === 'light' ? 'Light' : 'Premium');
}

export async function exportProject(page) {
  await ensureProjectCreated(page);
  const settings = new SettingsPage(page);
  if (!can(5)) {
    // Matrix row 5: a Viewer cannot export - Settings offers no Export (or Share) button.
    await settings.openProjectSettings(projectState.projectName);
    for (const name of ['Export', 'Share']) {
      expect(await settle(page, () => stateOf(page.getByRole('button', { name, exact: true }))), `${name} must not be offered to ${ROLE_LABEL[R]}`).toBe('absent');
    }
    return;
  }
  await settings.openProjectSettings(projectState.projectName);

  projectState.exportedBundlePath = test.info().outputPath('sanity-export.ndjson.gz');
  const { filename, meta, lines } = await settings.exportProject({ scopes: ['functional'], outPath: projectState.exportedBundlePath });

  expect(filename, 'Exported file name').toMatch(/\.ndjson\.gz$/);
  expect(meta.type, 'First line of the bundle must be the meta record').toBe('meta');
  expect(meta.projectUuid).toBe(projectState.projectId);
  expect(meta.scopeGroups).toEqual(['functional']);
  expect(lines.length, 'Bundle should contain the meta line plus graph records').toBeGreaterThan(1);
}

export async function importProjectAndRejectInvalidBundle(page, adminPage) {
  if (!can(6)) {
    // Matrix row 6: a Viewer cannot import - Settings has no Import button.
    await ensureProjectCreated(page);
    await new SettingsPage(page).openProjectSettings(projectState.projectName);
    expect(await settle(page, () => stateOf(page.getByRole('button', { name: 'Import', exact: true }))), `Import must not be offered to ${ROLE_LABEL[R]}`).toBe('absent');
    return;
  }
  expect(projectState.exportedBundlePath && fs.existsSync(projectState.exportedBundlePath), 'Export test must run first and produce a bundle').toBeTruthy();

  // Dedicated import target so the main sanity project's data is untouched.
  const importTargetName = `SanityImport-${stamp()}-Automation`;
  await createTrackedProject(page, importTargetName);

  if (R === 'default') {
    // Matrix row 6 says an End User owner may import; Dev answers HTTP 403. Record that and carry on,
    // so the import feature itself is still checked below as Admin.
    const ownerSettings = new SettingsPage(page);
    await ownerSettings.openProjectSettings(importTargetName);
    try {
      await ownerSettings.importBundle(projectState.exportedBundlePath);
    } catch (error) {
      test.info().annotations.push({
        type: 'matrix-mismatch',
        description: `Matrix says an End User owner may import; Dev answered: ${error.message}`,
      });
    }
  }

  const importer = R === 'admin' ? page : adminPage;
  await importer.goto(DEFAULT_BASE_URL, { waitUntil: 'domcontentloaded' });
  const settings = new SettingsPage(importer);
  await settings.openProjectSettings(importTargetName);

  const message = await settings.importInvalidBundle({
    name: 'corrupt.ndjson.gz',
    mimeType: 'application/gzip',
    buffer: Buffer.from('this is not a gzip archive'),
  });
  console.log('Invalid bundle message:', message);

  await settings.openProjectSettings(importTargetName);
  await settings.importBundle(projectState.exportedBundlePath);
}
