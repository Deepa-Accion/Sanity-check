import fs from 'fs';
import { test, expect } from '@playwright/test';
import { projectState } from './projectPage.js';
import { ACTING_ROLE, ROLE_LABEL, can } from '../tests/role-permissions.mjs';

/**
 * Thin API helpers for API-integrated sanity checks (backend reads).
 *
 * Configuration (all from .env, nothing hardcoded):
 *   BREEZE_API_URL   optional - backend base URL. If unset it is discovered from the
 *                    first backend call the UI itself makes (POST /users/login).
 */

let discoveredApiBase = null;

/**
 * Start recording the backend origin from the UI's own calls: the login call every role makes
 * (POST /users/login) or a project call. A Viewer never creates a project, so login is the reliable one.
 */
export function trackApiBase(page) {
  page.on('response', (response) => {
    if (discoveredApiBase) return;
    const url = new URL(response.url());
    if (!/^\/(users\/login|projects)\/?$/.test(url.pathname)) return;
    if (url.origin !== new URL(page.url()).origin) discoveredApiBase = url.origin;
  });
}

export function getApiBase() {
  const base = (process.env.BREEZE_API_URL || discoveredApiBase || '').replace(/\/$/, '');
  if (!base) {
    throw new Error('Backend API URL unknown: set BREEZE_API_URL in .env or run a UI project-creation step first.');
  }
  return base;
}

export function getAccessToken() {
  // Same role as the browser: the QA Dashboard's ROLE selection (default / admin / viewer).
  const role = String(process.env.ROLE || 'default').toLowerCase();
  const fileName = { admin: 'session-auth-admin.json', viewer: 'session-auth-viewer.json' }[role] || 'session-auth.json';
  const file = new URL(`../${fileName}`, import.meta.url);
  const session = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const token = session?.value?.access_token;
  if (!token) throw new Error(`No access_token in ${fileName} - global-setup login did not complete.`);
  return token;
}

/**
 * Generic backend call. `auth: false` sends no Authorization header (to prove the API rejects anonymous
 * callers). Never throws on 4xx/5xx - the test asserts on the status.
 */
export async function apiCall(request, method, path, { auth = true, data, timeout = 30000 } = {}) {
  const started = Date.now();
  const response = await request.fetch(`${getApiBase()}${path}`, {
    method,
    headers: auth ? { Authorization: `Bearer ${getAccessToken()}` } : {},
    ...(data !== undefined && { data }),
    timeout,
    failOnStatusCode: false,
  });
  return { response, status: response.status(), ms: Date.now() - started };
}

/** Authenticated GET against the backend as the role selected for this run. */
export async function apiGet(request, path) {
  return request.get(`${getApiBase()}${path}`, {
    headers: { Authorization: `Bearer ${getAccessToken()}` },
  });
}

// ── API call capture ─────────────────────────────────────────────────────────
// Records every backend (fetch/XHR) call the UI makes during a run, grouped by method + path pattern
// (ids replaced by :id), with the status codes seen and the tests that triggered it. Written to
// custom-reports/api-calls-<role>.json after every new endpoint, so a run always leaves the list behind.

const capturedCalls = new Map();
const hookedPages = new WeakSet();

const normalizePath = (pathname) =>
  pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d{3,}(?=\/|$)/g, '/:n');

function writeCapturedCalls() {
  const role = String(process.env.ROLE || 'default').toLowerCase();
  const dir = new URL('../custom-reports/', import.meta.url);
  fs.mkdirSync(dir, { recursive: true });
  const calls = [...capturedCalls.values()]
    .map((c) => ({ method: c.method, origin: c.origin, path: c.path, count: c.count, statuses: [...c.statuses].sort(), tests: [...c.tests] }))
    .sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
  fs.writeFileSync(new URL(`api-calls-${role}.json`, dir), JSON.stringify({ role, total: calls.length, calls }, null, 2), 'utf-8');
}

export function captureApiCalls(page) {
  if (hookedPages.has(page)) return;
  hookedPages.add(page);
  page.on('response', (response) => {
    try {
      const request = response.request();
      if (!['fetch', 'xhr'].includes(request.resourceType())) return;
      const url = new URL(response.url());
      const path = normalizePath(url.pathname);
      const key = `${request.method()} ${url.origin}${path}`;
      let title = '';
      try { title = test.info().title; } catch { /* outside a test */ }
      const known = capturedCalls.get(key);
      const entry = known || { method: request.method(), origin: url.origin, path, count: 0, statuses: new Set(), tests: new Set() };
      const isNew = !known || !entry.statuses.has(response.status()) || (title && !entry.tests.has(title));
      entry.count++;
      entry.statuses.add(response.status());
      if (title) entry.tests.add(title);
      capturedCalls.set(key, entry);
      if (isNew) writeCapturedCalls();
    } catch { /* capture must never fail a test */ }
  });
}

// ── Request templates: the real calls the UI makes ───────────────────────────
// The UI flows already trigger these calls, so their exact URL and body are recorded (from any page of
// the run: the acting page, the owner page or the admin page) instead of being guessed. A role that must
// be refused has the same request replayed with ITS token.

const API_TEMPLATES = {
  createProject: { label: 'POST /projects', mustNotSucceed: true, match: (m, p) => m === 'POST' && /\/projects\/?$/.test(p) },
  impactAnalysis: { label: 'POST impact-analysis-runs', denied: /you\s+do\s+not\s+have\s+permission\s+to\s+perform\s+this\s+action\s+on\s+the\s+project/i, match: (m, p) => m === 'POST' && /\/impact-analysis-runs\/?$/.test(p) },
  // Allowed (Admin): the UI's own Re-generate Embeddings call. Refused roles are probed on the functional-graph
  // endpoint instead (see `refusedProbe`), which answers 403 "You don't have access" without starting anything.
  regenerateEmbeddings: {
    label: 'POST regenerate-embeddings', match: (m, p) => m === 'POST' && /regenerate-embeddings\/?$/.test(p),
    refusedProbe: (projectId) => ({
      method: 'POST',
      url: `${(process.env.BREEZE_API_URL || 'https://isometric-backend.accionbreeze.com').replace(/\/$/, '')}/functional-graph/v2/${projectId}/regenerate-embeddings?regenerate=true`,
      postData: null,
      contentType: 'application/json',
    }),
  },
};
const capturedTemplates = {};

// The sanity suite keeps these across worker restarts (a failed test restarts the worker), see tests/suite-state.mjs.
export const getApiTemplates = () => ({ ...capturedTemplates });
export const restoreApiTemplates = (saved = {}) => {
  for (const [name, template] of Object.entries(saved)) capturedTemplates[name] ??= template;
};

export function recordApiTemplates(page) {
  page.on('response', (response) => {
    try {
      const request = response.request();
      if (!['fetch', 'xhr'].includes(request.resourceType())) return;
      const url = new URL(response.url());
      for (const [name, rule] of Object.entries(API_TEMPLATES)) {
        if (!rule.match(request.method(), url.pathname)) continue;
        capturedTemplates[name] = {
          method: request.method(),
          url: response.url(),
          postData: request.postData(),
          contentType: request.headers()['content-type'] || 'application/json',
          status: response.status(),
        };
      }
    } catch { /* recording must never fail a test */ }
  });
}

// The backend refuses a role that may not do something with 403 "You don't have access" (straight or curly apostrophe).
const NO_ACCESS = /you\s+don['’]t\s+have\s+access/i;

/**
 * allowed: the UI call made earlier in this run must have succeeded (2xx).
 * refused: the same request, sent with this role's token, must be rejected with 403 "You don't have access".
 */
async function expectApiAuthorization(request, name, allowed, mutateBody) {
  const rule = API_TEMPLATES[name];
  let template = capturedTemplates[name];
  // A rule with a refusedProbe checks a refused role against that endpoint rather than a replayed UI call.
  if (!allowed && rule.refusedProbe) {
    expect(projectState.projectId, `${rule.label}: the sanity project must exist to probe it`).toBeTruthy();
    template = rule.refusedProbe(projectState.projectId);
  }
  expect(template, `${rule.label} was never made by the UI earlier in this run, so there is nothing to check`).toBeTruthy();

  if (allowed) {
    const message = `${rule.label} should succeed for ${ROLE_LABEL[ACTING_ROLE]} (was ${template.status})`;
    expect(template.status, message).toBeGreaterThanOrEqual(200);
    expect(template.status, message).toBeLessThan(300);
    return;
  }

  let data = template.postData ?? undefined;
  if (data && mutateBody) data = mutateBody(data);
  const response = await request.fetch(template.url, {
    method: template.method,
    headers: { 'Content-Type': template.contentType, Authorization: `Bearer ${getAccessToken()}` },
    ...(data !== undefined && { data }),
    failOnStatusCode: false,
    timeout: 30000,
  });
  const body = await response.text();
  if (rule.mustNotSucceed) {
    // The role must simply not get a success (never 200/201 or any other 2xx). The app answers 403 "You don't have access".
    expect(response.status(), `${rule.label} must NOT succeed for ${ROLE_LABEL[ACTING_ROLE]} (was ${response.status()}: ${body.slice(0, 200)})`).toBeGreaterThanOrEqual(400);
    return;
  }
  expect(response.status(), `${rule.label} must be refused with 403 for ${ROLE_LABEL[ACTING_ROLE]} (was ${response.status()}: ${body.slice(0, 200)})`).toBe(403);
  const expected = rule.denied || NO_ACCESS;
  expect(body, `${rule.label} refusal for ${ROLE_LABEL[ACTING_ROLE]} should match ${expected} (was: ${body.slice(0, 200)})`).toMatch(expected);
}

// A refused create must never create anything, so if authorization were broken the project is still
// recognisable as a throw-away one.
const renameProjectBody = (raw) => {
  try {
    const body = JSON.parse(raw);
    for (const key of ['name', 'projectName']) {
      if (typeof body[key] === 'string') body[key] = `${body[key]}-unauthorized-check`;
    }
    return JSON.stringify(body);
  } catch {
    return raw;
  }
};

// ── API scenarios ────────────────────────────────────────────────────────────
// Who may do what comes from the Roles and Permissions Matrix (rows 1, 7 and 15).

/** POST /projects: End User and Admin create projects; a Viewer is refused. */
export async function apiCreateProjectAuthorization(request) {
  await expectApiAuthorization(request, 'createProject', can(1), renameProjectBody);
}

/** POST impact-analysis-runs (Generate): End User and Admin may start a run; a Viewer is refused. */
export async function apiImpactAnalysisAuthorization(request) {
  await expectApiAuthorization(request, 'impactAnalysis', can(7));
}

/** POST regenerate-embeddings: System Admin only (2xx: 200/201/202); End User and Viewer are refused with 403. */
export async function apiRegenerateEmbeddingsAuthorization(request) {
  await expectApiAuthorization(request, 'regenerateEmbeddings', can(15));
}

/** GET functional-graph/:id/Persona: every role that can open the project reads its personas. */
export async function apiReadPersonas(request) {
  expect(projectState.projectId, 'The sanity project must exist before its API can be read').toBeTruthy();
  const response = await apiGet(request, `/functional-graph/${projectState.projectId}/Persona`);
  expect(response.status(), `GET functional-graph/${projectState.projectId}/Persona for ${ROLE_LABEL[ACTING_ROLE]}`).toBe(200);
  const body = await response.json();
  expect(Array.isArray(body.data), 'Persona response should contain a data array').toBe(true);
  expect(body.data.length, 'The generated functional ontology should expose personas').toBeGreaterThan(0);
}
