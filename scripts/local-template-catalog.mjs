// Explicit local development adapter. No Mongo, GCS, registration/publication or real AI.
// Edits run through the REAL edit pipeline (context, patch application, build, browser QA,
// versioning); only the model response is replaced by a deterministic local patch for two
// explicit request forms. Restore uses the real one-step rollback.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadRehearsalCatalog, MemoryCatalogRedis } from '../tests/support/in-memory-template-catalog.ts';
import { TemplateCatalogService } from '../src/templates/application/template-catalog-service.ts';
import { TemplateCatalogCache } from '../src/templates/cache/template-catalog-cache.ts';
import { parseTemplateCatalogQuery, parseTemplateVersion, validateTemplateKey } from '../src/templates/http/template-catalog-query.ts';
import { resolveCatalogSelection } from '../src/templates/application/approved-catalog-lineup.ts';
import { loadTemplateManifest } from '../src/templates/publishing/template-manifest.ts';
import { validateTemplateSource } from '../src/templates/publishing/template-source.ts';
import { packageTemplateSource } from '../src/templates/publishing/template-package.ts';
import { StaticTemplatePreviewServer } from '../src/templates/publishing/template-preview-server.ts';
import { TemplateInstantiationService } from '../src/templates/application/template-instantiation-service.ts';
import { createLocalSitesProduct } from '../src/sites/generation/create-local-sites-product.ts';
import { DevelopmentPreviewManager } from '../src/dev-server/development-preview-manager.ts';
import { SiteSourceSnapshotService } from '../src/sites/generation/source-snapshot.ts';
import { AgentProviderRegistry } from '../src/agents/registry/agent-provider-registry.ts';
import { MockAgentProvider } from '../src/agents/mock-agent-provider.ts';

const root = process.env.LOCAL_CATALOG_DATA_ROOT;
if (!root || !/^[dD]:[\\/]/.test(root) || process.env.NODE_ENV !== 'development') throw new Error('Use the isolated D: local catalog launcher');
const HOST = '127.0.0.1', PORT = 4315, origin = `http://${HOST}:${PORT}`;
const origins = new Set(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3002', 'http://127.0.0.1:3002']);
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const u = new URL(input instanceof Request ? input.url : input);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('Offline catalog forbids remote requests');
  return realFetch(input, init);
};
const repo = process.cwd(), catalogRoot = resolve(repo, 'template-drafts/catalog-24');
const selection = await resolveCatalogSelection(catalogRoot);
if (selection.templateKeys.length !== 24) throw new Error('Expected the approved 24-template lineup');
const rehearsal = process.env.LOCAL_CATALOG_REHEARSAL_ROOT || 'D:/CodexTemp/phase4a/rehearsal';
const built = JSON.parse(await readFile('D:/CodexTemp/catalog24/latest-qa.json', 'utf8'));
const state = await loadRehearsalCatalog(rehearsal);
const previewServer = new StaticTemplatePreviewServer(), live = new Map(), manifests = new Map();
const approved = new Map();
for (const key of selection.templateKeys) {
  const manifest = await loadTemplateManifest(join(catalogRoot, key));
  const record = await state.templates.findTemplateVersion(key, manifest.version);
  const archive = await packageTemplateSource(await validateTemplateSource(join(catalogRoot, key)));
  if (!record || record.sourceSha256 !== archive.sha256 || record.name !== manifest.name || record.description !== manifest.description)
    throw new Error(`Validated local rehearsal is stale for ${key}; no cloud fallback`);
  const session = await previewServer.start(join(built.run, key, 'dist'));
  live.set(key, session); manifests.set(key, manifest); approved.set(`${key}:${manifest.version}`, record);
}
// Filter only this ephemeral fixture. The legacy restaurant and old shared-key versions stay untouched on disk.
state.templates.records.clear();
for (const record of approved.values()) state.templates.seed(record);
const catalog = new TemplateCatalogService(state.templates, state.categories, new TemplateCatalogCache(new MemoryCatalogRedis(), 'local-approved24'), state.bucket);
// Deterministic offline "model": returns the patch the adapter computed for the current request.
let plannedPatches = [];
const capabilities = new MockAgentProvider().getCapabilities();
const offlineEditor = { id: 'local-offline-editor', getCapabilities: () => capabilities,
  createResponse: async request => ({ id: `local-offline-${randomUUID()}`, model: request.model,
    message: { role: 'assistant', content: JSON.stringify({ patches: plannedPatches }) }, toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 }, latencyMs: 0, finishReason: 'stop' }) };
const agentRegistry = new AgentProviderRegistry(); agentRegistry.register(offlineEditor);
const project = createLocalSitesProduct({ artifactRoot: join(root, 'artifacts'), executionRoot: join(root, 'execution'), keepWorkspace: true,
  agentRegistry, orchestrationAgent: offlineEditor });
const owner = 'isolated-local-catalog-owner', hidden = new Set(), pending = new Map();
const committer = { commit: async (p, draft) => {
  const previous = await project.versions.listBySite(p.id);
  const versionNumber = Math.max(0, ...previous.items.map(row => row.versionNumber)) + 1;
  const version = { ...draft, versionNumber };
  await project.versions.save(version);
  await project.projects.save({ ...p, status: 'ACTIVE', latestVersionId: version.id, updatedAt: new Date() });
  return version;
} };
const instantiate = new TemplateInstantiationService({ templates: state.templates, source: state.storage, execution: project.execution,
  artifacts: project.artifacts, projects: project.projects, versions: committer, browserQA: project.browserQA,
  cleanupSite: async id => { hidden.add(id); await project.artifacts.deletePrefix(`sites/${id}`); } });
const previews = new DevelopmentPreviewManager(project.pipeline, project.execution, 24 * 60 * 60 * 1000);
const snapshots = new SiteSourceSnapshotService(project.artifacts);
const decorate = value => ({ ...value, localPreviewUrl: live.get(value.templateKey)?.baseUrl,
  previews: Object.fromEntries(['desktop', 'tablet', 'mobile'].map(size => [size, `${origin}/__local/screenshots/${value.templateKey}/${size}.webp`])) });
async function owned(id) {
  const value = !hidden.has(id) && await project.projects.getOwnedById(id, owner);
  if (!value) throw Object.assign(new Error('Local project not found'), { code: 'SITE_NOT_FOUND' });
  return value;
}
async function detail(id) {
  const value = await owned(id), versions = await project.versions.listBySite(id), active = await previews.active(id);
  return { project: { projectId: id, name: value.name, slug: value.slug, status: value.status, latestVersionId: value.latestVersionId, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() },
    versions: versions.items.map(row => ({ versionId: row.id, versionNumber: row.versionNumber, createdAt: row.createdAt.toISOString(), buildStatus: row.buildStatus, browserQAStatus: row.browserQAStatus, published: false })),
    capabilities: { runtime: false, collections: [], auth: false, actions: [] }, deployments: [], domains: [], promptHistory: [],
    ...(active ? { activePreview: { previewSessionId: active.id, versionId: active.versionId, previewUrl: active.url } } : {}) };
}
const EDIT_HELP = 'The local offline editor supports exactly: Change the homepage headline to "New headline" — or — Replace "existing text" with "new text". No AI is used.';
const editError = message => Object.assign(new Error(message), { code: 'LOCAL_EDIT_UNSUPPORTED' });
/** Deterministic, source-derived patch for the two supported request forms (no AI). */
async function planEdit(siteId, instruction) {
  const value = await owned(siteId);
  const version = await project.versions.getById(value.latestVersionId);
  const snapshot = await snapshots.verify(version.sourceArtifactRef);
  const editable = Object.entries(snapshot.files).filter(([path, content]) => typeof content === 'string' && (path === 'index.html' || /^src\/.+\.(?:jsx?|tsx?)$/.test(path)));
  const text = instruction.trim().replace(/[.!]+$/, '');
  let match = /^(?:please\s+)?change\s+the\s+home\s*page\s+(?:headline|heading|title)\s+to\s+["“]([^"”\n]{1,120})["”]$/i.exec(text);
  if (match) {
    // The home view's single <h1>: a Home/Index page file or a Home/HomePage component.
    const component = /\bfunction Home(?:Page)?\s*\(|\b(?:const|let) Home(?:Page)?\s*=/;
    const home = editable.find(([path]) => /(?:^|\/)(?:Home|Index)(?:Page)?\.[jt]sx$/i.test(path)) ?? editable.find(([, content]) => component.test(content));
    if (!home) throw editError('No home page view was found in this project.');
    const start = Math.max(0, home[1].search(component));
    const next = home[1].slice(start + 1).search(/\bfunction (?!Home)[A-Z]|\b(?:const|let) (?!Home)[A-Z]\w*\s*=\s*\(/);
    const scope = home[1].slice(start, next < 0 ? undefined : start + 1 + next);
    const headings = [...scope.matchAll(/(<h1\b[^>]*>)([\s\S]*?)(<\/h1>)/g)];
    if (headings.length !== 1 || home[1].split(headings[0][0]).length !== 2) throw editError('The home page headline could not be identified uniquely.');
    const [whole, open, , close] = headings[0];
    return [{ path: home[0], find: whole, replace: `${open}${match[1]}${close}`, mode: 'unique' }];
  }
  match = /^(?:please\s+)?replace\s+["“]([^"”\n]{1,200})["”]\s+with\s+["“]([^"”\n]{0,200})["”]$/i.exec(text);
  if (match) {
    const holders = editable.filter(([, content]) => content.includes(match[1]));
    const count = holders.reduce((total, [, content]) => total + content.split(match[1]).length - 1, 0);
    if (count !== 1) throw editError(`"${match[1]}" must appear exactly once in the editable source (found ${count}).`);
    return [{ path: holders[0][0], find: match[1], replace: match[2], mode: 'unique' }];
  }
  throw editError(EDIT_HELP);
}
const jobs = new Map();
let mutation;
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const server = createServer((req, res) => { void (async () => {
  if (!['127.0.0.1:4315', 'localhost:4315'].includes(req.headers.host)) return send(res, 403, { error: { message: 'Loopback host required' } });
  const requestOrigin = req.headers.origin;
  if (requestOrigin && !origins.has(requestOrigin)) return send(res, 403, { error: { message: 'Local frontend origin required' } });
  if (requestOrigin) { res.setHeader('access-control-allow-origin', requestOrigin); res.setHeader('vary', 'Origin'); }
  res.setHeader('access-control-allow-headers', 'content-type, authorization'); res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, origin), path = url.pathname;
  if (path === '/api/dev/health' || path === '/healthz') return send(res, 200, { status: 'ok', mode: 'local-offline-catalog', agentProvider: 'disabled', executionProvider: 'local' });
  const screenshot = /^\/__local\/screenshots\/([a-z0-9-]+)\/(desktop|tablet|mobile)\.webp$/.exec(path);
  if (screenshot && manifests.has(screenshot[1])) {
    const record = [...approved.values()].find(row => row.templateKey === screenshot[1]);
    const bytes = await state.storage.readObject(record.previews[screenshot[2]]);
    return send(res, 200, Buffer.from(bytes), 'image/webp');
  }
  if (req.headers.authorization !== 'Bearer local-offline-catalog') return send(res, 401, { error: { message: 'Enable the explicit offline catalog client' } });
  if (req.method === 'GET' && path === '/api/site-templates') { const page = await catalog.listActiveTemplates(parseTemplateCatalogQuery(url.searchParams)); return send(res, 200, { ...page, data: page.data.map(decorate) }); }
  if (req.method === 'GET' && path === '/api/site-categories') return send(res, 200, await catalog.listActiveCategories());
  const template = /^\/api\/site-templates\/([^/]+)$/.exec(path);
  if (req.method === 'GET' && template) return send(res, 200, decorate(await catalog.getActiveTemplate(validateTemplateKey(template[1]), parseTemplateVersion(url.searchParams))));
  const use = /^\/api\/site-templates\/([^/]+)\/instantiate$/.exec(path);
  if (req.method === 'POST' && use) {
    const key = validateTemplateKey(use[1]); if (!manifests.has(key)) throw new Error('Unapproved local template');
    let size = 0; for await (const chunk of req) { size += chunk.length; if (size > 64000) throw new Error('Request too large'); }
    if (!pending.has(key)) pending.set(key, (async () => {
      const result = await instantiate.instantiate({ ownerId: owner, templateKey: key });
      const session = await previews.adopt(result.projectId, result.versionId, result.environmentId, result.preview);
      return { projectId: result.projectId, versionId: result.versionId, preview: { sessionId: session.id, url: session.url } };
    })().catch(error => { pending.delete(key); throw error; }));
    return send(res, 201, await pending.get(key));
  }
  if (req.method === 'GET' && path === '/api/dev/sites') {
    const rows = await project.projects.listByOwner(owner);
    return send(res, 200, { sites: rows.items.filter(row => !hidden.has(row.id)).map(row => ({ projectId: row.id, name: row.name, slug: row.slug, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() })) });
  }
  const site = /^\/api\/dev\/sites\/([^/]+)$/.exec(path);
  if (req.method === 'GET' && site) return send(res, 200, await detail(site[1]));
  const files = /^\/api\/dev\/sites\/([^/]+)\/versions\/([^/]+)\/files(?:\/content)?$/.exec(path);
  if (req.method === 'GET' && files) {
    await owned(files[1]); const version = await project.versions.getById(decodeURIComponent(files[2]));
    if (!version || version.siteId !== files[1]) throw new Error('Local version not found');
    const snapshot = await snapshots.verify(version.sourceArtifactRef);
    const selected = url.searchParams.get('path');
    if (selected) { const file = snapshot.manifest.files.find(row => row.path === selected); if (!file) throw new Error('File not found'); return send(res, 200, { path: selected, content: snapshot.files[selected], sizeBytes: file.sizeBytes, encoding: file.encoding }); }
    return send(res, 200, { siteId: files[1], versionId: files[2], files: snapshot.manifest.files.map(file => ({ path: file.path, sizeBytes: file.sizeBytes, ...(file.encoding ? { encoding: file.encoding } : {}) })) });
  }
  const edit = /^\/api\/dev\/sites\/([^/]+)\/edit$/.exec(path);
  if (req.method === 'POST' && edit) {
    const siteId = decodeURIComponent(edit[1]); await owned(siteId);
    let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 64000) throw new Error('Request too large'); }
    const body = JSON.parse(raw || '{}');
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) throw new Error('A change request is required');
    if (mutation) return send(res, 409, { error: { code: 'DEV_JOB_BUSY', message: 'Another local edit is already running' } });
    const id = randomUUID(), base = { id, projectId: siteId, billingStatus: 'NOT_CHARGED', creditsCharged: 0, createdAt: new Date().toISOString() };
    jobs.set(id, { ...base, status: 'RUNNING', currentStage: 'GENERATING' });
    mutation = (async () => {
      try {
        plannedPatches = await planEdit(siteId, body.prompt);
        const result = await project.pipeline.edit({ userId: owner, siteId, instruction: body.prompt, agentProvider: offlineEditor.id, browserQAEnabled: true, retainPreview: true });
        const session = await previews.adopt(siteId, result.newVersionId, result.preview.environmentId, result.preview);
        jobs.set(id, { ...base, status: 'SUCCEEDED', currentStage: 'COMPLETED', versionId: result.newVersionId, preview: { sessionId: session.id, url: session.url } });
      } catch (error) {
        jobs.set(id, { ...base, status: 'FAILED', currentStage: 'FAILED', error: { code: error.code || 'LOCAL_EDIT_FAILED', message: error.message, retryable: false } });
      } finally { plannedPatches = []; mutation = undefined; }
    })();
    return send(res, 202, { jobId: id, projectId: siteId });
  }
  const job = /^\/api\/dev\/jobs\/([^/]+)$/.exec(path);
  if (req.method === 'GET' && job) {
    const value = jobs.get(decodeURIComponent(job[1]));
    return value ? send(res, 200, value) : send(res, 404, { error: { code: 'NOT_FOUND', message: 'Job not found' } });
  }
  const rollback = /^\/api\/dev\/sites\/([^/]+)\/rollback$/.exec(path);
  if (req.method === 'POST' && rollback) {
    const siteId = decodeURIComponent(rollback[1]); await owned(siteId);
    let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 64000) throw new Error('Request too large'); }
    const { expectedVersionId } = JSON.parse(raw || '{}');
    if (typeof expectedVersionId !== 'string' || !expectedVersionId) throw new Error('expectedVersionId is required');
    if (mutation) return send(res, 409, { error: { code: 'DEV_JOB_BUSY', message: 'Another local edit is already running' } });
    const result = await project.pipeline.rollbackToPreviousVersion({ siteId, ownerId: owner, expectedVersionId });
    const active = await previews.active(siteId); if (active) await previews.stop(active.id);
    return send(res, 200, { projectId: siteId, versionId: result.version.id, versionNumber: result.version.versionNumber, restoredFromVersionId: result.restoredFromVersionId });
  }
  const versionPreview = /^\/api\/dev\/sites\/([^/]+)\/versions\/([^/]+)\/preview$/.exec(path);
  if (req.method === 'POST' && versionPreview) {
    const siteId = decodeURIComponent(versionPreview[1]), versionId = decodeURIComponent(versionPreview[2]);
    const value = await owned(siteId);
    if (versionId !== value.latestVersionId) throw Object.assign(new Error('Version not found'), { code: 'VERSION_NOT_FOUND' });
    const session = await previews.start(siteId, versionId);
    return send(res, 201, { previewSessionId: session.id, previewUrl: session.url });
  }
  const stopPreview = /^\/api\/dev\/previews\/([^/]+)$/.exec(path);
  if (req.method === 'DELETE' && stopPreview) {
    const session = await previews.resolve(decodeURIComponent(stopPreview[1]));
    if (session) { await owned(session.siteId); await previews.stop(session.id); }
    return send(res, 200, { stopped: Boolean(session) });
  }
  if (req.method === 'GET' && /\/publish\/vercel$/.test(path)) return send(res, 200, { liveEnabled: false, status: 'UNPUBLISHED' });
  if (req.method === 'GET' && path.startsWith('/api/integrations/vercel')) return send(res, 200, { configured: false, connected: false, connections: [] });
  return send(res, 403, { error: { code: 'LOCAL_OFFLINE_ONLY', message: `This local catalog supports previews, isolated instantiation, deterministic offline edits and restore. AI generation and cloud publishing are disabled. ${EDIT_HELP}` } });
})().catch(error => { if (!res.headersSent) send(res, 400, { error: { code: error.code || 'LOCAL_CATALOG_FAILED', message: error.message } }); }); });
server.requestTimeout = 600000;
await new Promise((done, reject) => { server.once('error', reject); server.listen(PORT, HOST, done); });
await mkdir('D:/CodexTemp/local-catalog24', { recursive: true });
await writeFile('D:/CodexTemp/local-catalog24/current-server.json', JSON.stringify({ pid: process.pid, root, origin, frontend: 'http://localhost:3000/sites?localCatalog=1', templates: selection.templateKeys.length, categories: 12,
  templatePreviews: Object.fromEntries([...live].map(([key, session]) => [key, session.baseUrl])), mode: 'in-memory catalog/project metadata; local files/build/QA; no real AI or cloud' }, null, 2));
console.log(`Local approved catalog: ${origin} — 24 designs / 12 categories`);
console.log('Open http://localhost:3000/sites?localCatalog=1 (existing GetChatly frontend)');
console.log('No Mongo/GCS, registration, publication, billing or paid AI. Project metadata lasts for this process.');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(); for (const session of live.values()) void session.close(); process.exit(0); });
