import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { AuthUserMiddleware } from "../auth/auth-user.js";
import { TemplateInstantiationService } from "../templates/application/template-instantiation-service.js";
import { parseTemplateCatalogQuery, parseTemplateVersion, validateTemplateKey } from "../templates/http/template-catalog-query.js";
import { createLocalSitesProduct } from "../sites/generation/create-local-sites-product.js";
import { SiteSourceSnapshotService } from "../sites/generation/source-snapshot.js";
import { readPromptHistory } from "../sites/history/prompt-history.js";
import type { SiteId, VersionId, JobId, UserId } from "../shared/types.js";
import { DevelopmentPreviewManager } from "./development-preview-manager.js";
import { DevJobManager } from "./dev-job-manager.js";
import { createLocalDraftCatalog, developmentDraftCatalogEnabled } from "./local-draft-catalog.js";
import { LocalProjectStore } from "./local-project-store.js";
import { LocalDraftAuth } from "./local-draft-auth.js";
import { localTextPatches, LOCAL_EDIT_HELP } from "./local-offline-edit.js";
import { createLocalDraftEditor, type LocalDraftAgentFactory } from "./local-draft-editor.js";
import { LocalArtifactStore } from "../persistence/local-artifact-store.js";
import { LocalDraftBrowserQA } from "./local-draft-browser-qa.js";
import { createLocalDraftPublishing, type LocalPublishingDependencies } from "./local-draft-publishing.js";
import { handleVercelAccountRoute, handleVercelCallback, isVercelCallback } from "../integrations/vercel/vercel-integration-routes.js";
import { handlePublishPreparationRoute } from "../publishing/publish-preparation-routes.js";
import { ArtifactMediaStore, ASSET_LIMITS } from "../sites/assets/media-store.js";
import { ingestUserImage, userAssetsManifest } from "../sites/assets/user-asset-ingestion.js";
import { createLocalDraftBilling, type LocalCreditMock } from "./local-draft-billing.js";
import { resolveTerminalJobBillingFields } from "./job-billing-result.js";
import { claimGenerationRequest, recoveredGeneration } from "./generation-request.js";

export interface LocalDraftServerOptions {
  env?: NodeJS.ProcessEnv;
  root?: string;
  catalogRoot?: string;
  rehearsalRoot?: string;
  buildIndex?: string;
  assetCacheRoot?: string;
  host?: string;
  port?: number;
  /** Test injection only. Production cannot construct this development server. */
  authenticate?: AuthUserMiddleware;
  /** Offline test injection; runtime uses the existing configured provider registry. */
  agentFactory?: LocalDraftAgentFactory;
  publishing?: LocalPublishingDependencies;
  /** Deterministic test-only credit backend; never selectable through requests or environment. */
  creditMock?: LocalCreditMock;
}
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) { raw += String(chunk); if (Buffer.byteLength(raw) > 64_000) throw fail("INVALID_REQUEST", "Request too large"); }
  const value: unknown = JSON.parse(raw || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail("INVALID_REQUEST", "Expected a JSON object");
  return value as Record<string, unknown>;
}
const send = (res: ServerResponse, status: number, value: unknown, contentType = "application/json") => {
  res.writeHead(status, { "Content-Type": contentType, "Cache-Control": "no-store" });
  res.end(Buffer.isBuffer(value) ? value : JSON.stringify(value));
};

/** In-process development profile for the normal Sites API; never used by src/http/main. */
export async function createLocalDraftServer(options: LocalDraftServerOptions = {}) {
  const env = options.env ?? process.env;
  if (!developmentDraftCatalogEnabled(env)) throw new Error("Draft catalog is unavailable outside development");
  process.env.npm_config_offline = "true";
  const host = options.host ?? env.SITES_DEV_SERVER_HOST ?? "127.0.0.1";
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error("Draft catalog requires a loopback listener");
  const port = options.port ?? Number(env.SITES_DEV_SERVER_PORT ?? 4310);
  const root = resolve(options.root ?? env.SITES_DEV_CATALOG_DATA_ROOT ?? "D:/DevCache/getchatly-sites/local-drafts");
  const catalog = await createLocalDraftCatalog(options.catalogRoot ?? resolve("template-drafts/catalog-24"), options.rehearsalRoot ?? "D:/CodexTemp/phase4a/rehearsal", options.buildIndex ?? "D:/CodexTemp/catalog24/latest-qa.json", options.assetCacheRoot);
  const store = new LocalProjectStore(root), auth = new LocalDraftAuth(store, env, options.authenticate);
  const editing = createLocalDraftEditor(env, options.agentFactory), editor = editing.offline;
  const billing = createLocalDraftBilling(store, env, options.creditMock);
  const artifacts = new LocalArtifactStore(join(root, "artifacts"));
  const product = createLocalSitesProduct({ artifactRoot: join(root, "artifacts"), executionRoot: join(root, "execution"), keepWorkspace: true,
    artifacts, browserQA: new LocalDraftBrowserQA(artifacts),
    projects: store.projects, versions: store.versions, jobs: billing.jobs, versionCommitter: store.committer,
    ...(editing.mode !== "offline" ? { billing: billing.port } : {}),
    agentRegistry: editing.registry, orchestrationAgent: editing.agent });
  const previews = new DevelopmentPreviewManager(product.pipeline, product.execution, 24 * 60 * 60 * 1000);
  const jobs = new DevJobManager(product.progress), snapshots = new SiteSourceSnapshotService(product.artifacts);
  const media = new ArtifactMediaStore(product.artifacts);
  const selectedAssets = (owner: string, data: Record<string, unknown>) => {
    const ids = data.attachments ?? [], references = data.referenceAttachments ?? [];
    if (!Array.isArray(ids) || !Array.isArray(references) || ids.length > 12 || ids.some(id => typeof id !== "string") || references.some(id => typeof id !== "string")) throw fail("INVALID_REQUEST", "Invalid selected images");
    const assets = ids.map(id => store.asset(owner, id as string));
    if (assets.some(asset => !asset)) throw fail("USER_ASSET_NOT_FOUND", "One or more selected images are unavailable");
    if (!assets.length && references.length) throw fail("INVALID_REQUEST", "References must be selected attachments");
    return assets.length ? userAssetsManifest(assets as NonNullable<typeof assets[number]>[], references as string[]) : undefined;
  };
  const publishing = createLocalDraftPublishing(root, store, product, host, env, options.publishing);
  const billingFields = async (id: JobId, owner: string) => ({
    ...await resolveTerminalJobBillingFields({ jobId: id, ownerId: owner, jobs: product.jobs, readCanonicalQuota: value => billing.readQuota(value) }),
    billingMode: billing.mode(),
  });
  /** Paid AI readiness: the configured credit gate (setting names only) and the verified connection state. */
  const billingReadiness = () => { const issue = billing.configurationIssue(); const connection = billing.connection(); return { billingMode: billing.mode(), billingConfigured: !issue, ...(connection ? { billingConnection: connection } : {}), ...(issue ? { billingUnavailableReason: issue } : {}) }; };
  const hidden = new Set<string>();
  const instantiate = new TemplateInstantiationService({ templates: catalog.templates, source: catalog.source, execution: product.execution,
    artifacts: product.artifacts, projects: store.projects, versions: store.committer, browserQA: product.browserQA,
    cleanupSite: async id => { hidden.add(id); const value = await store.projects.getById(id); if (value) await store.projects.save({ ...value, status: "ARCHIVED", updatedAt: new Date() }); } });
  const origins = new Set(["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3001", "http://127.0.0.1:3001", "http://localhost:3002", "http://127.0.0.1:3002"]);
  let origin = "", ready = false, rollbackRunning = false;
  const owns = async (id: string, owner: string) => {
    const value = await store.projects.getById(id as SiteId);
    if (!value || value.ownerId !== owner || value.status === "ARCHIVED" || hidden.has(id)) throw fail("SITE_NOT_FOUND", "Local site not found");
    return value;
  };
  const decorate = <T extends { templateKey: string }>(value: T) => ({ ...value, localPreviewUrl: catalog.preview(value.templateKey), previews: Object.fromEntries(["desktop", "tablet", "mobile"].map(size => [size, `${origin}/api/dev/catalog-previews/${value.templateKey}/${size}.webp`])) });
  const server = createServer((req, res) => { void (async () => {
    if (!ready) return send(res, 503, { error: { message: "Local catalog is starting" } });
    const hostHeader = req.headers.host ?? "";
    const currentPort = new URL(origin).port;
    if (![`${host}:${currentPort}`, `127.0.0.1:${currentPort}`, `localhost:${currentPort}`, `[::1]:${currentPort}`].includes(hostHeader)) return send(res, 403, { error: { message: "Loopback host required" } });
    const requestOrigin = req.headers.origin;
    if (requestOrigin && !origins.has(requestOrigin)) return send(res, 403, { error: { message: "Local frontend origin required" } });
    if (requestOrigin) { res.setHeader("Access-Control-Allow-Origin", requestOrigin); res.setHeader("Vary", "Origin"); }
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization"); res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    const url = new URL(req.url ?? "/", origin), path = url.pathname, method = req.method;
    if (method === "GET" && (path === "/api/dev/health" || path === "/healthz")) {
      if (req.headers["sec-fetch-site"] === "cross-site" && !requestOrigin) return send(res, 403, { error: { message: "Cross-site session creation is unavailable" } });
      await auth.establish(req, res);
      return send(res, 200, { status: "ok", mode: "local-draft-catalog", editMode: editing.mode, editSelection: editing.selection,
        agentProvider: editing.mode === "ai" ? editing.agent.id : editing.mode === "offline" ? "offline-text-patches" : "unavailable",
        ...(editing.model ? { agentModel: editing.model } : {}), ...(editing.unavailableReason ? { editUnavailableReason: editing.unavailableReason } : {}),
        executionProvider: "local", persistence: "local-files", localDraftCatalog: true, publishingSupported: true,
        publishingEnabled: publishing.publisher.liveEnabled && publishing.connections.configuration().configured, ...billingReadiness() });
    }
    const screenshot = /^\/api\/dev\/catalog-previews\/([a-z0-9-]+)\/(desktop|tablet|mobile)\.webp$/.exec(path);
    if (method === "GET" && screenshot) { const bytes = await catalog.screenshot(screenshot[1]!, screenshot[2]!); return bytes ? send(res, 200, bytes, "image/webp") : send(res, 404, {}); }
    if (isVercelCallback(method ?? "GET", path)) return handleVercelCallback(url, res, publishing.connections);
    const owner = await auth.owner(req, res);
    if (res.writableEnded) return;
    if (!owner) return send(res, 401, { error: { code: "AUTH_REQUIRED", message: "A valid local session or GetChatly account is required" } });
    if (await handleVercelAccountRoute(req, res, path, owner, publishing.connections)) return;
    if (await handlePublishPreparationRoute(method ?? "GET", path, res, owner, publishing.preparations, () => publishing.publisher)) return;
    if (method === "POST" && path === "/api/dev/assets") {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) { const bytes = Buffer.from(chunk as Uint8Array); size += bytes.length; if (size > ASSET_LIMITS.maxBytes) throw fail("IMAGE_TOO_LARGE", "Image exceeds the configured size limit"); chunks.push(bytes); }
      const asset = await ingestUserImage(media, { originalName: url.searchParams.get("name") ?? "", mimeType: url.searchParams.get("mime") ?? "", bytes: Buffer.concat(chunks) });
      await store.saveAsset(owner, asset);
      return send(res, 201, { id: asset.id, originalName: asset.originalName, mimeType: asset.mimeType, managedPath: asset.managedPath });
    }
    if (method === "GET" && path === "/api/site-templates") { const page = await catalog.service.listActiveTemplates(parseTemplateCatalogQuery(url.searchParams)); return send(res, 200, { ...page, data: page.data.map(decorate) }); }
    if (method === "GET" && path === "/api/site-categories") return send(res, 200, await catalog.service.listActiveCategories());
    const template = /^\/api\/site-templates\/([^/]+)$/.exec(path);
    if (method === "GET" && template) return send(res, 200, decorate(await catalog.service.getActiveTemplate(validateTemplateKey(template[1]!), parseTemplateVersion(url.searchParams))));
    const use = /^\/api\/site-templates\/([^/]+)\/instantiate$/.exec(path);
    if (method === "POST" && use) {
      const value = await body(req);
      if (value.version !== undefined && (!Number.isSafeInteger(value.version) || Number(value.version) < 1)) throw fail("INVALID_REQUEST", "Invalid version");
      if (value.projectName !== undefined && (typeof value.projectName !== "string" || !value.projectName.trim() || value.projectName.length > 60)) throw fail("INVALID_REQUEST", "Invalid project name");
      const result = await instantiate.instantiate({ ownerId: owner as UserId, templateKey: validateTemplateKey(use[1]!), ...(typeof value.version === "number" ? { version: value.version } : {}), ...(typeof value.projectName === "string" ? { projectName: value.projectName } : {}) });
      const session = await previews.adopt(result.projectId, result.versionId, result.environmentId, result.preview);
      return send(res, 201, { projectId: result.projectId, versionId: result.versionId, preview: { sessionId: session.id, url: session.url } });
    }
    if (method === "POST" && path === "/api/dev/sites") {
      const data = await body(req);
      if (typeof data.prompt !== "string" || !data.prompt.trim() || data.prompt.length > 20_000) throw fail("INVALID_REQUEST", "A generation prompt is required");
      if (editing.mode !== "ai") return send(res, 503, { error: { code: "PROVIDER_NOT_AVAILABLE", message: editing.unavailableReason ?? "Prompt generation requires an explicitly enabled AI provider. Offline text editing cannot generate a website." } });
      await billing.ready(owner);
      const assetManifest = selectedAssets(owner, data);
      if (rollbackRunning) throw fail("DEV_JOB_BUSY", "A local restore is running");
      const prompt = data.prompt;
      const claim = await claimGenerationRequest(store.jobs, owner, editing.agent.id, { prompt,
        ...(typeof data.generationRequestId === "string" ? { requestId: data.generationRequestId } : {}), attachments: data.attachments, references: data.referenceAttachments });
      if (!claim.created) return send(res, 202, { jobId: claim.job.id });
      const job = jobs.start("GENERATE", async (onIntelligence, outerRequestId) => {
        const result = await product.orchestrator.generateWebsite({ generationJob: claim.job, outerRequestId, userId: owner as UserId, prompt, planningMode: "deterministic",
          agentProvider: editing.agent.id, browserQAEnabled: true, retainPreview: true, onIntelligence, ...(assetManifest ? { assetManifest } : {}) });
        if (!result.preview.url) throw fail("PREVIEW_RESTORE_FAILED", "Generation did not produce a preview");
        const session = await previews.adopt(result.siteId, result.versionId, result.preview.environmentId, { url: result.preview.url, port: result.preview.port });
        return { projectId: result.siteId, versionId: result.versionId, preview: { sessionId: session.id, url: session.url },
          ...(result.intelligence ? { intelligence: result.intelligence } : {}), ...await billingFields(result.jobId, owner) };
      }, owner, claim.job.id);
      return send(res, 202, { jobId: job.id });
    }
    if (method === "GET" && path === "/api/dev/sites") {
      const rows = await store.projects.listByOwner(owner);
      // Only durably saved websites: a prompt generation registers its project before generating, and a failed
      // or in-progress generation has no saved version yet.
      const sites = await Promise.all(rows.items.filter(row => row.status !== "ARCHIVED" && !hidden.has(row.id) && Boolean(row.latestVersionId)).map(async row => {
        const publication = await publishing.store.publications.findPublication(row.id);
        return { projectId: row.id, name: row.name, slug: row.slug, latestVersion: row.versionNumber,
          ...(publication ? { hostedUrl: publication.publicUrl } : {}), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
      }));
      return send(res, 200, { sites });
    }
    const site = /^\/api\/dev\/sites\/([^/]+)$/.exec(path);
    if (method === "GET" && site) {
      const value = await owns(site[1]!, owner), versions = await store.versions.listBySite(value.id), active = await previews.active(value.id);
      const publication = await publishing.store.publications.findPublication(value.id);
      return send(res, 200, { project: { projectId: value.id, name: value.name, slug: value.slug, latestVersionId: value.latestVersionId,
          ...(publication ? { publishedVersionId: publication.versionId, publishedDeploymentId: publication.deploymentId } : {}) },
        versions: versions.items.map(row => ({ versionId: row.id, versionNumber: row.versionNumber, createdAt: row.createdAt.toISOString(), buildStatus: row.buildStatus, browserQAStatus: row.browserQAStatus, published: publication?.versionId === row.id })),
        capabilities: { runtime: false, auth: false, collections: [], actions: [] }, deployments: publication ? [{ deploymentId: publication.deploymentId, versionId: publication.versionId, status: "PUBLISHED", published: true }] : [], domains: [],
        ...(publication ? { hostedUrl: publication.publicUrl } : {}),
        ...await readPromptHistory(billing.history(owner, value.id), value, owner, url.searchParams.get("historyCursor") ?? undefined),
        ...(active ? { activePreview: { previewSessionId: active.id, versionId: active.versionId, previewUrl: active.url } } : {}) });
    }
    if (method === "PATCH" && site) { const value = await owns(site[1]!, owner), data = await body(req); if (typeof data.name !== "string" || !data.name.trim() || data.name.length > 60) throw fail("INVALID_REQUEST", "Name must contain 1 to 60 characters"); await store.projects.save({ ...value, name: data.name.trim(), updatedAt: new Date() }); return send(res, 200, { projectId: value.id, name: data.name.trim() }); }
    const files = /^\/api\/dev\/sites\/([^/]+)\/versions\/([^/]+)\/files$/.exec(path);
    if (method === "GET" && files) {
      await owns(files[1]!, owner); const version = await store.versions.getById(files[2]! as VersionId);
      if (!version || version.siteId !== files[1]) throw fail("VERSION_NOT_FOUND", "Version not found");
      const snapshot = await snapshots.verify(version.sourceArtifactRef), selected = url.searchParams.get("path");
      if (selected !== null) { const file = snapshot.manifest.files.find(row => row.path === selected); if (!file) throw fail("SOURCE_FILE_NOT_FOUND", "File not found"); return send(res, 200, { ...file, content: snapshot.files[selected] }); }
      return send(res, 200, { siteId: files[1], versionId: files[2], files: snapshot.manifest.files });
    }
    const edit = /^\/api\/dev\/sites\/([^/]+)\/edit$/.exec(path);
    if (method === "POST" && edit) {
      const value = await owns(edit[1]!, owner), data = await body(req);
      if (typeof data.prompt !== "string" || !data.prompt.trim() || data.prompt.length > 20_000) throw fail("INVALID_REQUEST", "A change request is required");
      if (editing.mode === "unavailable") return send(res, 503, { error: { code: "PROVIDER_NOT_AVAILABLE", message: editing.unavailableReason } });
      if (data.expectedEditMode !== undefined && data.expectedEditMode !== editing.mode) throw fail("EDIT_MODE_CONFLICT", "Editing mode changed. Refresh the editor before submitting; no edit was started.");
      const assetManifest = selectedAssets(owner, data);
      if (editing.mode === "offline" && assetManifest) throw fail("LOCAL_EDIT_UNSUPPORTED", "Image editing requires an enabled AI provider.");
      let operationId: string | undefined;
      if (editing.mode === "ai") {
        await billing.ready(owner, value.id);
        if (typeof data.editRequestId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(data.editRequestId)) throw fail("INVALID_REQUEST", "A stable editRequestId is required for credit-based edits");
        const key = createHash("sha256").update(JSON.stringify([owner, value.id, data.editRequestId])).digest("hex");
        const signature = createHash("sha256").update(JSON.stringify([data.prompt, data.baseVersionId, data.attachments ?? [], data.referenceAttachments ?? []])).digest("hex");
        const previous = store.editRequest(key);
        if (previous) {
          if (previous.signature !== signature) throw fail("INVALID_REQUEST", "The edit request ID was already used for different instructions");
          return send(res, 202, { jobId: previous.jobId, projectId: value.id });
        }
        if (jobs.mutationRunning || rollbackRunning) throw fail("DEV_JOB_BUSY", "Another local edit or restore is running");
        if (data.baseVersionId !== undefined && data.baseVersionId !== value.latestVersionId) throw fail("VERSION_CONFLICT", "This local version is no longer current");
        const claim = await store.claimEdit({ key, owner, siteId: value.id, signature, jobId: randomUUID(), requestId: data.editRequestId, ...(value.latestVersionId ? { baseVersionId: value.latestVersionId } : {}), createdAt: new Date() });
        if (!claim.created) return send(res, 202, { jobId: claim.request.jobId, projectId: value.id });
        if (jobs.mutationRunning || rollbackRunning) {
          await billing.jobs.save({ id: claim.request.jobId as JobId, siteId: value.id, userId: owner as UserId, operation: "EDIT", prompt: data.prompt,
            provider: editing.agent.id, status: "FAILED", stage: "FAILED", errorCode: "DEV_JOB_BUSY", errorMessage: "Another local edit or restore is running; retry this request.",
            billingStatus: "NOT_CHARGED", creditsCharged: 0, logicalCalls: 0, physicalRequests: 0, retries: 0, modelOutputReceived: false, websiteGenerated: false, createdAt: new Date(), updatedAt: new Date() });
          return send(res, 202, { jobId: claim.request.jobId, projectId: value.id });
        }
        operationId = claim.request.jobId;
      } else if (data.baseVersionId !== undefined && data.baseVersionId !== value.latestVersionId) throw fail("VERSION_CONFLICT", "This local version is no longer current");
      if (rollbackRunning) throw fail("DEV_JOB_BUSY", "A local restore is running");
      const instruction = data.prompt;
      const job = jobs.start("EDIT", async (onIntelligence, requestId) => {
        if (editing.mode === "offline") {
          try {
            const version = value.latestVersionId ? await store.versions.getById(value.latestVersionId) : undefined;
            if (!version) throw fail("VERSION_NOT_FOUND", "Version not found");
            editor.patches = localTextPatches(await snapshots.verify(version.sourceArtifactRef), instruction);
          } catch (reason) {
            await store.jobs.save({ id: requestId as JobId, siteId: value.id, userId: owner as UserId, operation: "EDIT", prompt: instruction, provider: editor.id, status: "FAILED", stage: "FAILED", billingStatus: "NOT_CHARGED", creditsCharged: 0, logicalCalls: 0, physicalRequests: 0, retries: 0, modelOutputReceived: false, websiteGenerated: false, errorCode: "LOCAL_EDIT_UNSUPPORTED", errorMessage: LOCAL_EDIT_HELP, createdAt: new Date(), updatedAt: new Date() });
            throw reason;
          }
        }
        try {
          const result = await product.orchestrator.editWebsite({ outerRequestId: requestId, ...(operationId ? { jobId: operationId as JobId } : {}), userId: owner as UserId, siteId: value.id,
            ...(value.latestVersionId ? { versionId: value.latestVersionId } : {}), instruction, agentProvider: editing.agent.id,
            browserQAEnabled: true, retainPreview: true, onIntelligence, ...(assetManifest ? { assetManifest } : {}) });
          if (!result.preview.url) throw fail("PREVIEW_RESTORE_FAILED", "The local edit did not produce a preview");
          const session = await previews.adopt(value.id, result.newVersionId, result.preview.environmentId, { url: result.preview.url, port: result.preview.port });
          return { projectId: value.id, versionId: result.newVersionId, ...(result.editOutcome ? { editOutcome: result.editOutcome } : {}), preview: { sessionId: session.id, url: session.url },
            ...(result.intelligence ? { intelligence: result.intelligence } : {}), ...await billingFields(result.jobId, owner) };
        } finally { editor.patches = []; }
      }, owner, operationId);
      return send(res, 202, { jobId: job.id, projectId: value.id });
    }
    const job = /^\/api\/dev\/jobs\/([^/]+)$/.exec(path);
    if (method === "GET" && job) {
      const live = jobs.getOwned(job[1]!, owner);
      const accepted = store.editRequestByJob(owner, job[1]!);
      const cached = await store.jobs.getById(job[1] as JobId);
      const generation = cached?.operation === "GENERATE" && cached.userId === owner ? cached : undefined;
      if (!live && !accepted && !generation) return send(res, 404, { error: { code: "NOT_FOUND", message: "Job not found" } });
      if (generation) { try { await billing.ready(owner); } catch { /* Preserve durable generation status while billing is unavailable. */ } }
      if (accepted) { try { await billing.ready(owner, accepted.siteId); } catch { /* Saved local status remains available while billing is unavailable. */ } }
      const durable = await product.jobs.getById((live?.historyJobId ?? job[1]) as JobId);
      if (durable && String(durable.userId) !== owner) return send(res, 404, { error: { code: "NOT_FOUND", message: "Job not found" } });
      const recovered = durable && { id: durable.id, historyJobId: durable.id, projectId: durable.siteId,
        ...(accepted?.versionId ? { versionId: accepted.versionId } : durable.stage === "NO_CHANGES_REQUIRED" && accepted?.baseVersionId ? { versionId: accepted.baseVersionId, editOutcome: "NO_CHANGES_REQUIRED" } : {}),
        status: ["QUEUED", "RUNNING"].includes(durable.status) ? "FAILED" : durable.status, currentStage: durable.stage,
        ...(["QUEUED", "RUNNING", "FAILED"].includes(durable.status) ? { error: { code: durable.errorCode ?? "LOCAL_PROCESS_INTERRUPTED", message: durable.errorMessage ?? "The local process was interrupted. The accepted operation will not invoke AI again." } } : {}) };
      const value = live ?? (generation && durable ? recoveredGeneration(durable, (await store.projects.getById(durable.siteId))?.latestVersionId) : recovered);
      return value ? send(res, 200, { ...value, ...(durable?.generationRequestId ? { generationRequestId: durable.generationRequestId } : {}), ...(accepted?.requestId ? { editRequestId: accepted.requestId } : {}), ...(durable ? await billingFields(durable.id, owner) : { billingMode: billing.mode() }) }) : send(res, 404, { error: { code: "NOT_FOUND", message: "Job not found" } });
    }
    const rollback = /^\/api\/dev\/sites\/([^/]+)\/rollback$/.exec(path);
    if (method === "POST" && rollback) {
      const value = await owns(rollback[1]!, owner), data = await body(req);
      if (jobs.mutationRunning || rollbackRunning) throw fail("DEV_JOB_BUSY", "Another local edit or restore is running");
      if (typeof data.expectedVersionId !== "string") throw fail("INVALID_REQUEST", "expectedVersionId is required");
      rollbackRunning = true;
      try {
        const result = await product.pipeline.rollbackToPreviousVersion({ siteId: value.id, ownerId: value.ownerId, expectedVersionId: data.expectedVersionId as VersionId });
        const active = await previews.active(value.id); if (active) await previews.stop(active.id);
        return send(res, 200, { projectId: value.id, versionId: result.version.id, versionNumber: result.version.versionNumber, restoredFromVersionId: result.restoredFromVersionId });
      } finally { rollbackRunning = false; }
    }
    const preview = /^\/api\/dev\/sites\/([^/]+)\/versions\/([^/]+)\/preview$/.exec(path);
    if (method === "POST" && preview) {
      const value = await owns(preview[1]!, owner);
      if (value.latestVersionId !== preview[2]) throw fail("VERSION_NOT_FOUND", "Only the current saved version can be previewed");
      const session = await previews.start(value.id, preview[2]! as VersionId);
      return send(res, 201, { previewSessionId: session.id, previewUrl: session.url });
    }
    return send(res, 403, { error: { code: "LOCAL_OPERATION_UNAVAILABLE", message: "This operation is unavailable in the local development profile." } });
  })().catch((reason: unknown) => {
    if (res.headersSent) return;
    const value = reason as { code?: string; message?: string }, code = value.code ?? "LOCAL_REQUEST_FAILED";
    send(res, code === "CREDIT_BILLING_UNAVAILABLE" ? 503 : code === "AUTHENTICATION_REQUIRED" ? 401 : code.includes("NOT_FOUND") ? 404 : ["DEV_JOB_BUSY", "VERSION_CONFLICT", "EDIT_MODE_CONFLICT"].includes(code) ? 409 : 400, { error: { code, message: value.message ?? "Local request failed" } });
  }); });
  server.requestTimeout = 600_000;
  return {
    mode: "local-draft-catalog" as const,
    /** Startup summary without secrets: provider id/model and setting names only. */
    editingStatus: () => ({ editMode: editing.mode, selection: editing.selection, ...(editing.mode === "ai" ? { agentProvider: editing.agent.id } : {}),
      ...(editing.model ? { agentModel: editing.model } : {}), ...(editing.unavailableReason ? { editUnavailableReason: editing.unavailableReason } : {}), ...billingReadiness() }),
    async start() {
      try {
        await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(port, host, done); });
        const address = server.address(); if (!address || typeof address === "string") throw new Error("No local listener");
        origin = `http://${host === "::1" ? "[::1]" : host}:${address.port}`;
        await store.open(); await publishing.open(); ready = true;
        // Verify an operator-approved credit database now so health is accurate; requests still re-check it.
        if (editing.mode === "ai") void billing.probe();
        // Dependency installation stays offline even when the operator enables an AI provider.
        process.env.npm_config_offline = "true";
        return origin;
      } catch (reason) { server.close(); await publishing.close(); await catalog.close(); throw reason; }
    },
    async close() {
      ready = false; server.closeAllConnections();
      await new Promise<void>(done => { server.close(() => done()); });
      await publishing.close(); await previews.close(); await catalog.close(); await auth.close(); await billing.close();
    },
  };
}
