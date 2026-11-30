import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { test, expect } from "@playwright/test";
import { getAccessToken } from "../Pages/apiClient.js";
import { ACTING_ROLE, ROLE_LABEL, can, roleTitle as title } from "./role-permissions.mjs";

// API suite. Every test is INDEPENDENT: it builds the prerequisites it needs itself (project, document),
// so one failing call never stops the others. Who may do what comes from the Roles and Permissions
// Matrix (tests/role-permissions.mjs); run with ROLE=viewer / admin / default.
//   End User / Admin : allowed calls succeed, bad input is rejected.
//   Viewer           : project create, upload and impact-analysis are refused (403 "You don't have access");
//                      only reading (projects, functional-graph Persona) works.

const API = (process.env.BREEZE_API_URL || "https://isometric-backend.accionbreeze.com").replace(/\/$/, "");
const AGENTS = (process.env.BREEZE_AGENTS_URL || "https://breezeai-agents.accionbreeze.com").replace(/\/$/, "");
const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../test-data/documents");
const UNKNOWN_UUID = "00000000-0000-4000-8000-000000000000";
// A refused role gets 403 "You don't have access" (straight or curly apostrophe).
const NO_ACCESS = /you\s+don['’]t\s+have\s+access/i;
// The agents service (impact-analysis-runs) words its refusal differently.
const NO_PERMISSION_ON_PROJECT = /you\s+do\s+not\s+have\s+permission\s+to\s+perform\s+this\s+action\s+on\s+the\s+project/i;
// Regenerate-embeddings is served by the backend but words its 403 like the agents service.
const NO_PERMISSION_OR_ACCESS = new RegExp(`${NO_PERMISSION_ON_PROJECT.source}|${NO_ACCESS.source}`, "i");
// POST /projects refuses a role that cannot create with "unauthorized" (401 or 403).
const UNAUTHORIZED = /un-?authori[sz]ed|not\s+authori[sz]ed/i;
const who = ROLE_LABEL[ACTING_ROLE];

const auth = () => ({ Authorization: `Bearer ${getAccessToken()}` });

// ── request builders ─────────────────────────────────────────────────────────
const createProject = (request, headers = auth()) =>
  request.post(`${API}/projects`, {
    headers,
    data: { name: `API-Check-${Date.now()}`, version: "1.0.0", metadata: { description: "", projectContext: "" } },
    failOnStatusCode: false,
  });

const upload = (request, projectUuid, { file = "fileName.txt", mimeType = "text/plain", headers = auth(), withFile = true } = {}) =>
  request.post(`${API}/documents/upload?projectUuid=${projectUuid}`, {
    headers,
    multipart: {
      ...(withFile && { file: { name: file, mimeType, buffer: fs.readFileSync(path.join(DOCS, file)) } }),
      uuid: projectUuid,
    },
    failOnStatusCode: false,
  });

const runBody = (projectUuid, documentId) => ({
  document_id: documentId,
  uuid: projectUuid,
  type: "document",
  config: { agent: "ticket", ontologies: ["functional"], skip_approval: true },
  trigger: "ui",
});
const startRun = (request, body, headers = auth()) =>
  request.post(`${AGENTS}/impact-analysis-runs`, { headers, data: body, failOnStatusCode: false });

// ── independent prerequisites (cached per worker, never cached on failure) ───
let projectPromise = null;
let documentPromise = null;

/** A project this role can act on: one it creates, or (a Viewer cannot create) one it was given access to. */
function targetProject(request) {
  projectPromise ??= (async () => {
    if (can(1)) {
      const res = await createProject(request);
      expect(res.status(), `setup: create project as ${who}`).toBe(201);
      return (await res.json()).uuid;
    }
    const res = await request.get(`${API}/projects/accessible`, { headers: auth(), failOnStatusCode: false });
    expect(res.status(), `setup: list projects accessible to ${who}`).toBe(200);
    const body = await res.json();
    const first = (Array.isArray(body) ? body : body.data || []).find((p) => p.uuid);
    expect(first, `setup: ${who} needs at least one accessible project`).toBeTruthy();
    return first.uuid;
  })().catch((e) => { projectPromise = null; throw e; });
  return projectPromise;
}

/** An uploaded document id for impact-analysis. Only roles allowed to upload can make one. */
function targetDocument(request) {
  documentPromise ??= (async () => {
    const uuid = await targetProject(request);
    const res = await upload(request, uuid);
    expect(res.status(), `setup: upload a document as ${who}`).toBe(200);
    return (await res.json()).metadata.documentId;
  })().catch((e) => { documentPromise = null; throw e; });
  return documentPromise;
}

// ── assertions ───────────────────────────────────────────────────────────────
// message === null: only require that the call did NOT succeed (never 200/201, or any 2xx).
async function expectDenied(res, what, message = NO_ACCESS, statuses = [403]) {
  const body = await res.text();
  if (message === null) {
    expect(res.status(), `${what} must NOT succeed for ${who} (was ${res.status()}: ${body.slice(0, 150)})`).toBeGreaterThanOrEqual(400);
    return;
  }
  expect(statuses, `${what} must be refused for ${who} (was ${res.status()}: ${body.slice(0, 150)})`).toContain(res.status());
  expect(body, `${what} refusal for ${who} should match ${message} (was: ${body.slice(0, 150)})`).toMatch(message);
}

test.describe("API — projects, document upload, impact analysis", () => {
  // ── Projects ───────────────────────────────────────────────────────────────
  test(title("@api POST /projects (create project)"), async ({ request }) => {
    const res = await createProject(request);
    if (!can(1)) return expectDenied(res, "POST /projects", null); // Matrix row 1: Viewer cannot create
    expect(res.status()).toBe(201);
    expect((await res.json()).uuid).toMatch(/^[0-9a-f-]{36}$/i);
  });

  test(title("@api POST /projects without a token is refused"), async ({ request }) => {
    expect((await createProject(request, {})).status()).toBe(401);
  });

  test(title("@api GET /projects/accessible lists the role's projects"), async ({ request }) => {
    const res = await request.get(`${API}/projects/accessible`, { headers: auth(), failOnStatusCode: false });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body) ? body : body.data).toBeInstanceOf(Array);
  });

  // ── Document upload ────────────────────────────────────────────────────────
  test(title("@api POST /documents/upload (valid document)"), async ({ request }) => {
    const uuid = await targetProject(request);
    const res = await upload(request, uuid);
    if (!can(7)) return expectDenied(res, "POST /documents/upload"); // Matrix row 7: Viewer cannot upload
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.feedback).toMatch(/uploaded successfully/i);
    expect(body.metadata?.documentId, "metadata.documentId").toBeTruthy();
    expect(body.metadata?.fileUrl).toContain(uuid);
  });

  test(title("@api POST /documents/upload without a token is refused"), async ({ request }) => {
    const uuid = await targetProject(request);
    expect((await upload(request, uuid, { headers: {} })).status()).toBe(401);
  });

  test(title("@api POST /documents/upload without a file is rejected"), async ({ request }) => {
    const uuid = await targetProject(request);
    const res = await upload(request, uuid, { withFile: false });
    if (!can(7)) return expectDenied(res, "POST /documents/upload (no file)");
    expect(res.status()).toBe(400);
    expect(await res.text()).toMatch(/file is required/i);
  });

  test(title("@api POST /documents/upload with an unsupported type is rejected"), async ({ request }) => {
    const uuid = await targetProject(request);
    const res = await upload(request, uuid, { file: "unsupported-ontology-upload.invalid", mimeType: "application/octet-stream" });
    if (!can(7)) return expectDenied(res, "POST /documents/upload (unsupported type)");
    expect(res.status()).toBe(400);
    expect(await res.text()).toMatch(/unsupported file type/i);
  });

  test(title("@api POST /documents/upload to an unknown project is rejected"), async ({ request }) => {
    const res = await upload(request, UNKNOWN_UUID);
    // Input validation (404) is answered before the role is checked, so a Viewer may see either refusal.
    expect([401, 403, 404], `was ${res.status()}`).toContain(res.status());
  });

  // ── Impact analysis (Generate) ─────────────────────────────────────────────
  test(title("@api POST impact-analysis-runs (start a run)"), async ({ request }) => {
    const uuid = await targetProject(request);
    if (!can(7)) {
      // Matrix row 7: a Viewer cannot generate. No document of its own, so use a made-up id: auth is checked first.
      return expectDenied(await startRun(request, runBody(uuid, 1)), "POST impact-analysis-runs", NO_PERMISSION_ON_PROJECT);
    }
    const documentId = await targetDocument(request);
    const res = await startRun(request, runBody(uuid, documentId));
    expect(res.status()).toBe(202);
    const body = await res.json();
    expect(body.runId).toMatch(/^run_[0-9a-f]+$/);
    expect(body.runStatus).toBe("running");

    const status = await request.get(`${AGENTS}/impact-analysis-runs/${body.runId}`, { headers: auth(), failOnStatusCode: false });
    expect(status.status(), "GET run status").toBe(200);
    expect((await status.json()).runId).toBe(body.runId);
  });

  test(title("@api POST impact-analysis-runs without a token is refused"), async ({ request }) => {
    const uuid = await targetProject(request);
    expect((await startRun(request, runBody(uuid, 1), {})).status()).toBe(401);
  });

  test(title("@api POST impact-analysis-runs with an empty body is rejected"), async ({ request }) => {
    const res = await startRun(request, {});
    // Input validation (400) is answered before the role is checked, so a Viewer may see either refusal.
    if (!can(7)) return expect([400, 401, 403], `was ${res.status()}`).toContain(res.status());
    expect(res.status()).toBe(400);
    expect(await res.text()).toMatch(/project uuid is required/i);
  });

  test(title("@api POST impact-analysis-runs with an unknown document is rejected"), async ({ request }) => {
    const uuid = await targetProject(request);
    const res = await startRun(request, runBody(uuid, 999999999));
    if (!can(7)) return expectDenied(res, "POST impact-analysis-runs (unknown document)", NO_PERMISSION_ON_PROJECT);
    expect(res.status()).toBe(404);
    expect(await res.text()).toMatch(/no document for document_id/i);
  });

  // ── Code ontology: regenerate embeddings (System Admin only, Matrix row 15) ─
  test(title("@api POST code-ontology regenerate-embeddings"), async ({ request }) => {
    const uuid = await targetProject(request);
    const regenerate = (ontologyId) =>
      request.post(`${API}/code-ontology/${uuid}/${ontologyId}/regenerate-embeddings`, { headers: auth(), failOnStatusCode: false });

    if (can(15)) {
      // Admin: calling a real ontology would really regenerate its embeddings, so use an id that does not exist.
      // "Code Ontology does not exist" (404) proves the call passed the permission check without starting anything.
      const res = await regenerate(999999999);
      const body = await res.text();
      expect(res.status(), `Admin must not be refused (was ${res.status()}: ${body.slice(0, 150)})`).toBe(404);
      expect(body).toMatch(/code ontology does not exist/i);
      return;
    }
    // End User / Viewer: refused with 403. Use a real ontology of the project when it has one, so the
    // refusal is the role check and not "not found".
    const list = await request.get(`${API}/code-ontology?projectUuid=${uuid}`, { headers: auth(), failOnStatusCode: false });
    const ontologies = list.status() === 200 ? ((await list.json()).data || []).filter((o) => o.projectUuid === uuid) : [];
    test.skip(!ontologies.length, `Project ${uuid} has no code ontology for ${who} to be refused on`);
    await expectDenied(await regenerate(ontologies[0]._id), "POST regenerate-embeddings", null);
  });

  // ── Reading the functional graph: every role may ───────────────────────────
  test(title("@api GET functional-graph Persona (allowed for every role)"), async ({ request }) => {
    const uuid = await targetProject(request);
    const res = await request.get(`${API}/functional-graph/${uuid}/Persona`, { headers: auth(), failOnStatusCode: false });
    expect(res.status(), `Matrix row 8: ${who} reads personas`).toBe(200);
    expect((await res.json()).data).toBeInstanceOf(Array);
  });

  test(title("@api GET functional-graph Persona without a token is refused"), async ({ request }) => {
    const uuid = await targetProject(request);
    expect((await request.get(`${API}/functional-graph/${uuid}/Persona`, { failOnStatusCode: false })).status()).toBe(401);
  });
});
