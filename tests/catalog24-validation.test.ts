import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { zipSync, strToU8 } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InMemorySiteProjectRepository } from "../src/persistence/in-memory-repositories.js";
import { MockExecutionProvider } from "../src/execution/mock-execution-provider.js";
import type { LocalExecutionProvider } from "../src/execution/local/local-execution.provider.js";
import { MockAgentProvider } from "../src/agents/mock-agent-provider.js";
import { AgentProviderRegistry } from "../src/agents/registry/agent-provider-registry.js";
import { createLocalSitesProduct } from "../src/sites/generation/create-local-sites-product.js";
import { SiteSourceSnapshotService } from "../src/sites/generation/source-snapshot.js";
import { readPromptHistory } from "../src/sites/history/prompt-history.js";
import { TemplateInstantiationService } from "../src/templates/application/template-instantiation-service.js";
import { extractTemplateZip } from "../src/templates/application/safe-template-zip.js";
import { loadTemplateManifest } from "../src/templates/publishing/template-manifest.js";
import { validateTemplateSource } from "../src/templates/publishing/template-source.js";
import { packageTemplateSource } from "../src/templates/publishing/template-package.js";
import type { SiteTemplate } from "../src/templates/domain/site-template.js";
import type { BrowserQAReport } from "../src/browser-qa/browser-qa-domain.js";
import type { UserId } from "../src/shared/types.js";

const catalogRoot = resolve("template-drafts/catalog-24");
const catalog = (JSON.parse(await readFile(join(catalogRoot, "catalog.json"), "utf8")) as { templates: { key: string; name: string; category: string }[] }).templates;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const owner = "catalog24-offline-owner" as UserId;
const stranger = "catalog24-offline-stranger" as UserId;
const qa: BrowserQAReport = {
  reportVersion: 1, runId: "catalog24-offline", status: "PASS", browser: { name: "chromium", version: "mock" },
  viewports: [], routes: [], checks: [], artifactRefs: [], screenshots: [],
  summary: { passed: 0, failed: 0, warnings: 0, skipped: 0 },
  startedAt: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), durationMs: 0,
};

// Real source/package/instantiation/edit/version/snapshot services; process execution,
// inference, catalog eligibility and browser-QA responses are explicitly mocked.
// Real builds and Chromium/axe route checks are a separate local QA run.
describe("isolated 24-template catalog", () => {
  beforeAll(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith("http://preview.local/")) throw new Error(`Offline test forbids network request: ${url}`);
      return new Response('<!doctype html><html><body><div id="root"></div></body></html>', { status: 200 });
    });
  });
  afterAll(() => vi.restoreAllMocks());
  it("contains the approved 24 unique keys in twelve two-template categories", () => {
    expect(catalog).toHaveLength(24);
    expect(new Set(catalog.map(item => item.key)).size).toBe(24);
    const categories = catalog.map(item => item.category);
    expect(new Set(categories).size).toBe(12);
    for (const category of categories) expect(categories.filter(value => value === category)).toHaveLength(2);
  });

  for (const item of catalog) it(`${item.key}: packages, instantiates, edits and restores with byte integrity`, async () => {
    const root = await mkdtemp(join(tmpdir(), "catalog24-offline-"));
    const directory = join(catalogRoot, item.key);
    const manifest = await loadTemplateManifest(directory);
    expect(manifest.status).toBe("draft");
    expect(manifest.templateKey).toBe(item.key);
    expect(manifest.name).toBe(item.name);
    const source = await validateTemplateSource(directory);
    const archive = await packageTemplateSource(source);
    expect((await packageTemplateSource(source)).sha256).toBe(archive.sha256);
    await writeFile(join(root, "template.zip"), archive.bytes);
    const extracted = join(root, "unpacked");
    await mkdir(extracted);
    await extractTemplateZip(archive.bytes, extracted);
    for (const file of source.packageFiles)
      expect(sha(await readFile(join(extracted, file))), file).toBe(sha(await readFile(join(directory, file))));
    const assets = source.packageFiles.filter(path => /\.(woff2|svg|webp)$/.test(path));
    expect(assets.some(path => path.endsWith(".woff2"))).toBe(true);
    expect(assets.length).toBeGreaterThan(2);

    const originalIndex = await readFile(join(directory, "index.html"), "utf8");
    const title = originalIndex.match(/<title>([^<]+)<\/title>/)?.[1];
    expect(title).toBeTruthy();
    const instruction = "Edit index.html only. Set its <title> text to Catalog24 acceptance title.";
    let patches = [{ path: "index.html", find: `<title>${title}</title>`, replace: "<title>Catalog24 acceptance title</title>", mode: "unique" }];
    const mock = new MockAgentProvider({ customResponse: request => ({
      id: "catalog24-offline-edit", model: request.model,
      message: { role: "assistant", content: JSON.stringify({ patches }) }, toolCalls: [],
      usage: { inputTokens: 100, outputTokens: 100 }, latencyMs: 0, finishReason: "stop",
    }) });
    const provider = { id: "catalog24-offline-agent", getCapabilities: () => mock.getCapabilities(), createResponse: mock.createResponse.bind(mock) };
    const registry = new AgentProviderRegistry(); registry.register(provider);
    const execution = new MockExecutionProvider();
    const projects = new InMemorySiteProjectRepository();
    const execute = execution.executeCommand.bind(execution);
    vi.spyOn(execution, "executeCommand").mockImplementation(async (environment, command) => {
      const result = await execute(environment, command.executable === "npm" && command.args?.[0] === "ci"
        ? { ...command, args: ["run", "build"] } : command);
      if (result.exitCode === 0) await execution.writeFile(environment, "dist/index.html", "<main>Offline build response</main>");
      return result;
    });
    const product = createLocalSitesProduct({
      execution: execution as unknown as LocalExecutionProvider, executionRoot: join(root, "execution"), artifactRoot: join(root, "artifacts"),
      agentRegistry: registry, orchestrationAgent: provider,
      projects,
    });
    vi.spyOn(product.browserQA, "run").mockResolvedValue(qa);
    const record: SiteTemplate = { ...manifest, id: `offline:${item.key}`, categoryId: manifest.categoryKey,
      status: "active", sourceObject: "memory://fixture.zip", sourceSha256: archive.sha256,
      previews: {}, createdAt: new Date(0), updatedAt: new Date(0) };
    const templates = { findLatestActiveTemplate: vi.fn(async () => record), findTemplateVersion: vi.fn(async () => record), listActiveTemplates: vi.fn(), findById: vi.fn() };
    const service = new TemplateInstantiationService({
      templates, source: { readObject: async () => archive.bytes }, execution: product.execution,
      artifacts: product.artifacts, projects: product.projects, browserQA: product.browserQA,
      versions: { commit: async (project, draft) => {
        const version = { ...draft, versionNumber: 1 };
        await product.versions.save(version);
        await product.projects.save({ ...project, latestVersionId: version.id, status: "ACTIVE", updatedAt: new Date() });
        return version;
      } }, cleanupSite: async () => undefined,
    });
    const created = await service.instantiate({ ownerId: owner, templateKey: item.key });
    const baselineVersion = (await product.versions.getById(created.versionId))!;
    expect(baselineVersion.usageSummary).toMatchObject({ creditsCharged: 0, logicalCalls: 0, physicalRequests: 0 });
    const snapshots = new SiteSourceSnapshotService(product.artifacts);
    const baseline = await snapshots.verify(baselineVersion.sourceArtifactRef);
    const baselineHashes = Object.fromEntries(baseline.manifest.files.map(file => [file.path, file.sha256]));
    for (const file of assets) expect(baselineHashes[file], file).toBe(sha(await readFile(join(directory, file))));
    expect([baseline.manifest.templateId, baseline.manifest.templateVersion]).toEqual([item.key, manifest.version]);
    expect(await projects.getOwnedById(created.projectId, stranger)).toBeUndefined();
    expect((await product.projects.listByOwner(stranger)).items).toEqual([]);
    await expect(product.pipeline.edit({ userId: stranger, siteId: created.projectId, instruction, agentProvider: provider.id })).rejects.toMatchObject({ code: "VERSION_NOT_FOUND" });
    const edited = await product.pipeline.edit({ userId: owner, siteId: created.projectId, instruction, agentProvider: provider.id, browserQAEnabled: true });
    const editedVersion = (await product.versions.getById(edited.newVersionId))!;
    const changed = await snapshots.verify(editedVersion.sourceArtifactRef);
    expect(changed.files["index.html"]).toContain("<title>Catalog24 acceptance title</title>");
    for (const file of baseline.manifest.files) if (file.path !== "index.html")
      expect(changed.manifest.files.find(value => value.path === file.path)?.sha256, file.path).toBe(file.sha256);
    expect([editedVersion.templateId, editedVersion.templateVersion]).toEqual([item.key, manifest.version]);
    await expect(product.pipeline.rollbackToPreviousVersion({ ownerId: stranger, siteId: created.projectId, expectedVersionId: edited.newVersionId })).rejects.toMatchObject({ code: "SITE_NOT_FOUND" });
    const restored = await product.pipeline.rollbackToPreviousVersion({ ownerId: owner, siteId: created.projectId, expectedVersionId: edited.newVersionId });
    expect(restored.restoredFromVersionId).toBe(created.versionId);
    const snapshot = await snapshots.verify(restored.version.sourceArtifactRef);
    expect(Object.fromEntries(snapshot.manifest.files.map(file => [file.path, file.sha256]))).toEqual(baselineHashes);
    const project = (await product.projects.getById(created.projectId))!;
    expect((await readPromptHistory(product.jobs.history, project, owner)).history.map(row => row.prompt)).toContain(instruction);
    patches = [{ path: "site-template.json", find: item.key, replace: "unauthorized-key", mode: "all" }];
    await expect(product.pipeline.edit({ userId: owner, siteId: created.projectId, instruction: "Overwrite template provenance in site-template.json", agentProvider: provider.id })).rejects.toBeDefined();
    expect((await product.projects.getById(created.projectId))?.latestVersionId).toBe(project.latestVersionId);
    expect((await packageTemplateSource(await validateTemplateSource(directory))).sha256).toBe(archive.sha256);
    if (process.env.CATALOG24_PACKAGE_OUTPUT) {
      const output = resolve(process.env.CATALOG24_PACKAGE_OUTPUT);
      await mkdir(output, { recursive: true });
      await writeFile(join(output, `${item.key}-v${manifest.version}.zip`), archive.bytes);
      await writeFile(join(output, `${item.key}.json`), JSON.stringify({ key: item.key, version: manifest.version, sha256: archive.sha256, bytes: archive.sizeBytes, entries: archive.entries.length, assets: assets.length }, null, 2));
    }
    await writeFile(join(root, "result.json"), JSON.stringify({ key: item.key, sha256: archive.sha256, assets: assets.length, entries: archive.entries.length, result: "PASS", mocked: ["inference", "process execution", "browser response", "catalog eligibility"] }, null, 2));
  }, 120_000);

  it("rejects unsafe ZIP entry paths before extracting any source", async () => {
    const root = await mkdtemp(join(tmpdir(), "catalog24-paths-"));
    for (const path of ["../escape.txt", "/absolute.txt", "public/../../escape.svg", "public/a:stream", "public/CON.svg"])
      await expect(extractTemplateZip(zipSync({ [path]: strToU8("escape") }), root)).rejects.toBeDefined();
  });
});
