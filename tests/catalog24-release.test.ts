/**
 * Phase 4B offline release checks: reversible legacy visibility, existing-project
 * continuity, and read-only registration/publication preflight. No database,
 * storage, build or AI provider is used.
 */
import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { Mongoose, Model } from "mongoose";
import { ApprovedTemplateCatalogPublicationService } from "../src/templates/application/approved-template-catalog-publication.js";
import { TemplateCatalogVisibilityService } from "../src/templates/application/template-catalog-visibility.js";
import { resolveCatalogSelection } from "../src/templates/application/approved-catalog-lineup.js";
import { parseCatalogCliArguments } from "../src/templates/cli/catalog-cli-arguments.js";
import { parseVisibilityCliArguments } from "../src/templates/cli/template-catalog-visibility-cli.js";
import { MongoSiteTemplateRepository } from "../src/templates/persistence/mongo-template-repositories.js";
import { createMongoTemplateModels, type MongoTemplateModels } from "../src/templates/persistence/mongo-template-models.js";
import { parseTemplateCatalogQuery } from "../src/templates/http/template-catalog-query.js";
import { TemplateInstantiationService } from "../src/templates/application/template-instantiation-service.js";
import { validateTemplateSource } from "../src/templates/publishing/template-source.js";
import { packageTemplateSource } from "../src/templates/publishing/template-package.js";
import { createLocalSitesProduct } from "../src/sites/generation/create-local-sites-product.js";
import { SiteSourceSnapshotService } from "../src/sites/generation/source-snapshot.js";
import { InMemorySiteProjectRepository } from "../src/persistence/in-memory-repositories.js";
import { MockExecutionProvider } from "../src/execution/mock-execution-provider.js";
import type { LocalExecutionProvider } from "../src/execution/local/local-execution.provider.js";
import { MockAgentProvider } from "../src/agents/mock-agent-provider.js";
import { AgentProviderRegistry } from "../src/agents/registry/agent-provider-registry.js";
import type { BrowserQAReport } from "../src/browser-qa/browser-qa-domain.js";
import type { UserId } from "../src/shared/types.js";
import { catalogRoot, existingCatalog, fakeBuilder, fakeQA, integratedCatalog, legacyRoot } from "./support/catalog24-fixtures.js";

const total = async (h: Awaited<ReturnType<typeof integratedCatalog>>, query = "") =>
  (await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams(`${query}&limit=12`)))).pagination.total;

describe("catalog Mongo preflight initialization", () => {
  it("disables automatic DDL only for preflight models, even alongside ordinary models", async () => {
    const isolated = new Mongoose();
    const connection = isolated.createConnection();
    Object.assign(connection.config, { autoCreate: true, autoIndex: true, autoSearchIndex: true });
    // Intercept DDL itself: neither this regression nor ordinary-model control
    // opens a database connection or sends a command.
    const create = vi.spyOn(Model, "createCollection").mockResolvedValue(undefined as never);
    const indexes = vi.spyOn(Model, "ensureIndexes").mockResolvedValue(undefined);
    const search = vi.spyOn(Model, "createSearchIndexes").mockResolvedValue([]);
    onTestFinished(async () => { vi.restoreAllMocks(); await connection.close(); });
    const ordinary = createMongoTemplateModels(connection);
    await Promise.all([ordinary.templates.init(), ordinary.categories.init()]);
    expect(create).toHaveBeenCalledTimes(2);
    expect(indexes).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenCalledTimes(2);
    create.mockClear(); indexes.mockClear(); search.mockClear();

    const preflight = createMongoTemplateModels(connection, { readOnly: true });
    await Promise.all([preflight.templates.init(), preflight.categories.init()]);
    expect(create).not.toHaveBeenCalled();
    expect(indexes).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    expect(preflight.templates.collection.name).toBe(ordinary.templates.collection.name);
    expect(preflight.categories.collection.name).toBe(ordinary.categories.collection.name);
    expect(preflight.templates).not.toBe(ordinary.templates);
    expect(createMongoTemplateModels(connection, { readOnly: true }).templates).toBe(preflight.templates);
    expect(connection.readyState).toBe(0);
  });
});

describe("legacy restaurant visibility", () => {
  it("plans without writing, then archives every active version so exactly 24 designs remain", async () => {
    const h = await integratedCatalog();
    expect(await total(h)).toBe(25);
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const writes = h.templates.writes.length;
    const plan = await service.plan({ action: "archive", templateKey: "restaurant", lineup: h.lineup });
    expect(plan.changes).toEqual([{ version: 2, from: "active", to: "archived" }]);
    expect(plan.rollback).toBe("--restore restaurant --versions 2");
    expect(h.templates.writes).toHaveLength(writes);
    expect(await total(h)).toBe(25);

    const original = structuredClone(h.templates.records.get("restaurant:2")!);
    const generation = await h.cache.generation();
    const result = await service.apply({ action: "archive", templateKey: "restaurant", lineup: h.lineup });
    expect(result.applied.map(item => [item.version, item.status])).toEqual([[2, "archived"]]);
    expect(Number(await h.cache.generation())).toBeGreaterThan(Number(generation));
    // The cached 25-design response is not served after invalidation.
    expect(await total(h)).toBe(24);
    for (const category of ["restaurant", "saas", "events"]) expect(await total(h, `category=${category}`)).toBe(2);
    await expect(h.catalog.getActiveTemplate("restaurant")).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    await expect(h.catalog.getActiveTemplate("restaurant", 2)).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    // Nothing deleted: the historical record keeps its artifacts and identity.
    const archived = (await h.templates.findTemplateVersion("restaurant", 2))!;
    expect({ ...archived, status: original.status, updatedAt: original.updatedAt }).toEqual(original);

    await expect(service.plan({ action: "archive", templateKey: "restaurant", lineup: h.lineup })).rejects.toThrow(/no active version/);
  });

  it("restores the exact record and the 25-design listing with the printed rollback", async () => {
    const h = await integratedCatalog();
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const original = structuredClone(h.templates.records.get("restaurant:2")!);
    await service.apply({ action: "archive", templateKey: "restaurant", lineup: h.lineup });
    const restoreArgs = parseVisibilityCliArguments(["--restore", "restaurant", "--versions", "2", "--apply"]);
    await service.apply({ action: "restore", templateKey: restoreArgs.templateKey, versions: restoreArgs.versions! });
    expect(await total(h)).toBe(25);
    expect({ ...h.templates.records.get("restaurant:2")!, updatedAt: original.updatedAt }).toEqual(original);
    expect((await h.catalog.getActiveTemplate("restaurant")).version).toBe(2);
    await expect(service.plan({ action: "restore", templateKey: "restaurant", versions: [2] })).rejects.toThrow(/is active, not archived/);
  });

  it("refuses unsafe requests before any write", async () => {
    const h = await integratedCatalog();
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const writes = h.templates.writes.length;
    await expect(service.plan({ action: "archive", templateKey: "corporate-business", lineup: h.lineup })).rejects.toThrow(/approved catalog lineup/);
    await expect(service.plan({ action: "archive", templateKey: "unknown-design", lineup: h.lineup })).rejects.toThrow(/no registered versions/);
    await expect(service.plan({ action: "restore", templateKey: "restaurant", versions: [9] })).rejects.toThrow(/does not exist/);
    await expect(service.plan({ action: "restore", templateKey: "restaurant", versions: [] })).rejects.toThrow(/explicit list/);
    // Before the approved 24 are live, the legacy listing must stay visible.
    const early = await existingCatalog();
    const { lineup } = await resolveCatalogSelection(catalogRoot);
    await expect(new TemplateCatalogVisibilityService(early.templates, early.cache).plan({ action: "archive", templateKey: "restaurant", lineup: lineup! }))
      .rejects.toThrow(/not yet active, so restaurant stays visible/);
    expect(h.templates.writes).toHaveLength(writes);
  });

  it("does not advertise an archive-all rollback that would hide an independently active version", async () => {
    const h = await integratedCatalog();
    const original = h.templates.records.get("restaurant:2")!;
    h.templates.seed({ ...original, id: "archived-legacy-v1", version: 1, status: "archived" });
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const plan = await service.plan({ action: "restore", templateKey: "restaurant", versions: [1] });
    expect(plan.rollback).toBeUndefined();
    await service.apply({ action: "restore", templateKey: "restaurant", versions: [1] });
    expect(h.templates.records.get("restaurant:2")).toEqual(original);
    expect((await h.templates.findLatestActiveTemplate("restaurant"))?.version).toBe(2);
  });

  it("archives older active versions too, so none can resurface, and reports partial conflicts", async () => {
    const h = await integratedCatalog();
    const v2 = h.templates.records.get("restaurant:2")!;
    h.templates.seed({ ...v2, id: "legacy-restaurant-v1", version: 1, sourceObject: "sites/templates/restaurant/v1/source/template.zip" });
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    expect((await service.plan({ action: "archive", templateKey: "restaurant", lineup: h.lineup })).changes.map(change => change.version)).toEqual([1, 2]);
    const invalidate = vi.spyOn(h.cache, "invalidateTemplateCatalogCache");
    const transition = h.templates.transitionTemplateStatus.bind(h.templates);
    vi.spyOn(h.templates, "transitionTemplateStatus").mockImplementation(async (key, version, from, to, at) => version === 2 ? undefined : transition(key, version, from, to, at));
    await expect(service.apply({ action: "archive", templateKey: "restaurant", lineup: h.lineup })).rejects.toMatchObject({ code: "TEMPLATE_METADATA_CONFLICT", metadata: { applied: [1] } });
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("uses a conditional Mongo update that only moves complete publications", async () => {
    const exec = vi.fn().mockResolvedValue(null);
    const findOneAndUpdate = vi.fn(() => ({ lean: () => ({ exec }) }));
    const sortExec = vi.fn().mockResolvedValue([]);
    const find = vi.fn(() => ({ sort: vi.fn(() => ({ lean: () => ({ exec: sortExec }) })) }));
    const repository = new MongoSiteTemplateRepository({ templates: { findOneAndUpdate, find } } as unknown as MongoTemplateModels);
    const at = new Date(0);
    expect(await repository.transitionTemplateStatus("restaurant", 2, "active", "archived", at)).toBeUndefined();
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { templateKey: "restaurant", version: 2, status: "active", sourceObject: { $exists: true }, sourceSha256: { $exists: true },
        "previews.desktop": { $exists: true }, "previews.tablet": { $exists: true }, "previews.mobile": { $exists: true } },
      { $set: { status: "archived", updatedAt: at } }, { returnDocument: "after", runValidators: true });
    expect(await repository.listTemplateVersions("restaurant")).toEqual([]);
    expect(find).toHaveBeenCalledWith({ templateKey: "restaurant" });
    const expected = { id: "saved-publication-id", sourceSha256: "a".repeat(64), updatedAt: new Date(1) };
    await repository.transitionTemplateStatus("restaurant", 2, "active", "archived", at, expected);
    expect(findOneAndUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ _id: expected.id,
      sourceSha256: expected.sourceSha256, updatedAt: expected.updatedAt, templateKey: "restaurant", version: 2, status: "active" }),
    { $set: { status: "archived", updatedAt: at } }, { returnDocument: "after", runValidators: true });
  });

  it("parses the operator command strictly, dry-run by default", () => {
    expect(parseVisibilityCliArguments(["--archive", "restaurant"])).toMatchObject({ action: "archive", templateKey: "restaurant", apply: false });
    expect(parseVisibilityCliArguments(["--restore=restaurant", "--versions=2,1", "--apply"])).toMatchObject({ action: "restore", versions: [2, 1], apply: true });
    for (const argv of [[], ["--archive", "a", "--restore", "b"], ["--restore", "restaurant"], ["--archive", "restaurant", "--versions", "2"],
      ["--restore", "restaurant", "--versions", "0"], ["--archive", "../x"], ["--archive", "restaurant", "--apply=yes"], ["--delete", "restaurant"]])
      expect(() => parseVisibilityCliArguments(argv), argv.join(" ")).toThrow();
  });
});

describe("exact-version publication rollback", () => {
  it("recovers a successful canary from partial publication while retaining artifacts and original versions", async () => {
    const h = await existingCatalog();
    const originals = structuredClone([...h.templates.records]);
    const keys = ["restaurant-maison", "healthcare-brightside-dental"];
    await h.registration.register(catalogRoot, keys);
    const { LocalCreateOnlyArtifactStorage } = await import("./support/in-memory-template-catalog.js");
    const storage = new LocalCreateOnlyArtifactStorage(await mkdtemp(join(tmpdir(), "phase4e-partial-publication-")));
    const put = storage.putObject.bind(storage);
    vi.spyOn(storage, "putObject").mockImplementation(async write => {
      if (write.object.includes("/healthcare-brightside-dental/")) throw new Error("second canary upload unavailable");
      return put(write);
    });
    const publication = new ApprovedTemplateCatalogPublicationService(h.templates, h.categories, storage, h.cache, fakeBuilder, { info: () => undefined }, fakeQA);
    const generation = await h.cache.generation();
    await expect(publication.publishAll(catalogRoot, keys)).rejects.toMatchObject({ code: "GCS_UPLOAD_FAILED" });
    expect(Number(await h.cache.generation())).toBeGreaterThan(Number(generation));
    const published = (await h.templates.findLatestActiveTemplate("restaurant-maison"))!;
    expect((await h.templates.findTemplateVersion("healthcare-brightside-dental", 1))?.status).toBe("draft");
    const artifactCount = storage.created.length;
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    await service.apply({ action: "rollback", templateKey: published.templateKey, version: published.version, sourceSha256: published.sourceSha256! });
    await expect(h.catalog.getActiveTemplate(published.templateKey)).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    expect(await storage.readObject(published.sourceObject!)).toBeDefined();
    expect(storage.created).toHaveLength(artifactCount);
    for (const [identity, record] of originals) expect(h.templates.records.get(identity)).toEqual(record);
    await service.apply({ action: "restore", templateKey: published.templateKey, versions: [published.version] });
    expect((await h.catalog.getActiveTemplate(published.templateKey)).version).toBe(published.version);
    vi.restoreAllMocks();
  }, 120_000);

  it.each(["modern-saas", "restaurant-maison"])("rolls back only %s's latest version and restores visibility without touching packages", async key => {
    const h = await integratedCatalog();
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const current = structuredClone((await h.templates.findLatestActiveTemplate(key))!);
    const previous = await h.templates.listTemplateVersions(key);
    const writes = h.templates.writes.length, artifactCount = h.storage.created.length;
    const request = { action: "rollback" as const, templateKey: key, version: current.version, sourceSha256: current.sourceSha256! };
    const plan = await service.plan(request);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]?.expected).toMatchObject({ id: current.id, sourceSha256: current.sourceSha256 });
    expect(h.templates.writes).toHaveLength(writes);
    const generation = await h.cache.generation();
    await service.apply(request);
    expect(Number(await h.cache.generation())).toBeGreaterThan(Number(generation));
    for (const old of previous.filter(item => item.version !== current.version))
      expect(await h.templates.findTemplateVersion(key, old.version)).toEqual(old);
    if (key === "modern-saas") expect((await h.catalog.getActiveTemplate(key)).version).toBe(1);
    else await expect(h.catalog.getActiveTemplate(key)).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    await service.apply({ action: "restore", templateKey: key, versions: [current.version] });
    expect((await h.catalog.getActiveTemplate(key)).version).toBe(current.version);
    expect({ ...(await h.templates.findTemplateVersion(key, current.version)), updatedAt: current.updatedAt }).toEqual(current);
    expect(h.storage.created).toHaveLength(artifactCount);
    expect(await total(h)).toBe(25);
  }, 120_000);

  it("refuses wrong hashes, missing versions and nonlatest active versions before mutation", async () => {
    const h = await integratedCatalog();
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const writes = h.templates.writes.length, generation = await h.cache.generation();
    for (const [version, hash] of [[0, "a".repeat(64)], [999, "a".repeat(64)], [2, "a".repeat(64)], [1, "e".repeat(64)], [2, "invalid"]] as const)
      await expect(service.apply({ action: "rollback", templateKey: "modern-saas", version, sourceSha256: hash })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(h.templates.writes).toHaveLength(writes);
    expect(await h.cache.generation()).toBe(generation);
  }, 120_000);

  it("refuses a changed record and invalidates cache after a lost successful-write acknowledgement", async () => {
    const h = await integratedCatalog();
    const record = structuredClone((await h.templates.findLatestActiveTemplate("modern-saas"))!);
    const service = new TemplateCatalogVisibilityService(h.templates, h.cache);
    const request = { action: "rollback" as const, templateKey: record.templateKey, version: record.version, sourceSha256: record.sourceSha256! };
    const transition = h.templates.transitionTemplateStatus.bind(h.templates);
    const spy = vi.spyOn(h.templates, "transitionTemplateStatus");
    spy.mockImplementationOnce(async (...args) => {
      h.templates.seed({ ...record, updatedAt: new Date(record.updatedAt.getTime() + 1) });
      return transition(...args);
    });
    await expect(service.apply(request)).rejects.toMatchObject({ code: "TEMPLATE_METADATA_CONFLICT", metadata: { applied: [] } });
    expect((await h.templates.findTemplateVersion(record.templateKey, record.version))?.status).toBe("active");
    h.templates.seed(record);
    const generation = await h.cache.generation();
    spy.mockImplementationOnce(async (...args) => { await transition(...args); throw new Error("lost acknowledgement"); });
    await expect(service.apply(request)).rejects.toThrow("lost acknowledgement");
    expect((await h.templates.findTemplateVersion(record.templateKey, record.version))?.status).toBe("archived");
    expect(Number(await h.cache.generation())).toBeGreaterThan(Number(generation));
    spy.mockRestore();
    await service.apply({ action: "restore", templateKey: record.templateKey, versions: [record.version] });
  }, 120_000);

  it("requires one version and a hash at the CLI, keeping dry-run as the default", () => {
    const base = ["--rollback", "restaurant-maison", "--versions", "1", "--expect-sha256", "a".repeat(64)];
    expect(parseVisibilityCliArguments(base)).toMatchObject({ action: "rollback", versions: [1], sourceSha256: "a".repeat(64), apply: false });
    for (const args of [["--rollback", "restaurant-maison"], [...base, "--restore", "restaurant"],
      ["--rollback", "restaurant-maison", "--versions", "1,2", "--expect-sha256", "a".repeat(64)],
      ["--restore", "restaurant-maison", "--versions", "1", "--expect-sha256", "a".repeat(64)]])
      expect(() => parseVisibilityCliArguments(args)).toThrow();
  });
});

describe("existing customer projects across archival", () => {
  it("keeps editing, history and rollback working for a project created from the archived legacy template", async () => {
    const root = await mkdtemp(join(tmpdir(), "catalog24-legacy-project-"));
    // The mock execution provider serves previews on preview.local; every other request is refused.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith("http://preview.local/")) throw new Error(`Offline test forbids network request: ${url}`);
      return new Response('<!doctype html><html><body><div id="root"></div></body></html>', { status: 200 });
    });
    onTestFinished(() => fetchSpy.mockRestore());
    const h = await integratedCatalog();
    const archive = await packageTemplateSource(await validateTemplateSource(join(legacyRoot, "restaurant")));
    const legacy = h.templates.records.get("restaurant:2")!;
    h.templates.records.set("restaurant:2", { ...legacy, sourceSha256: archive.sha256 });
    const owner = "phase4b-legacy-owner" as UserId;
    const instruction = "Change the page title in index.html to Legacy project still editable.";
    let patches: { path: string; find: string; replace: string; mode: "unique" }[] = [];
    const mock = new MockAgentProvider({ customResponse: request => ({ id: "phase4b-offline", model: request.model,
      message: { role: "assistant", content: JSON.stringify({ patches }) }, toolCalls: [], usage: { inputTokens: 10, outputTokens: 10 }, latencyMs: 0, finishReason: "stop" }) });
    const provider = { id: "phase4b-offline", getCapabilities: () => mock.getCapabilities(), createResponse: mock.createResponse.bind(mock) };
    const registry = new AgentProviderRegistry(); registry.register(provider);
    const execution = new MockExecutionProvider();
    const execute = execution.executeCommand.bind(execution);
    vi.spyOn(execution, "executeCommand").mockImplementation(async (environment, command) => {
      const result = await execute(environment, command.executable === "npm" && command.args?.[0] === "ci" ? { ...command, args: ["run", "build"] } : command);
      if (result.exitCode === 0) await execution.writeFile(environment, "dist/index.html", "<main>offline</main>");
      return result;
    });
    const projects = new InMemorySiteProjectRepository();
    const product = createLocalSitesProduct({ execution: execution as unknown as LocalExecutionProvider, executionRoot: join(root, "execution"), artifactRoot: join(root, "artifacts"),
      agentRegistry: registry, orchestrationAgent: provider, projects });
    const qa = { reportVersion: 1, runId: "phase4b", status: "PASS", browser: { name: "chromium", version: "mock" }, viewports: [], routes: [], checks: [], artifactRefs: [], screenshots: [],
      summary: { passed: 0, failed: 0, warnings: 0, skipped: 0 }, startedAt: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), durationMs: 0 } as BrowserQAReport;
    vi.spyOn(product.browserQA, "run").mockResolvedValue(qa);
    const service = new TemplateInstantiationService({ templates: h.templates, source: { readObject: async () => archive.bytes }, execution: product.execution,
      artifacts: product.artifacts, projects: product.projects, browserQA: product.browserQA, cleanupSite: async () => undefined,
      versions: { commit: async (project, draft) => {
        const version = { ...draft, versionNumber: ((await product.versions.listBySite(project.id)).items.length) + 1 };
        await product.versions.save(version);
        await product.projects.save({ ...project, latestVersionId: version.id, status: "ACTIVE", updatedAt: new Date() });
        return version;
      } } });
    // Created while the legacy listing was live.
    const created = await service.instantiate({ ownerId: owner, templateKey: "restaurant" });
    const snapshots = new SiteSourceSnapshotService(product.artifacts);
    const baseline = await snapshots.verify((await product.versions.getById(created.versionId))!.sourceArtifactRef);
    expect([baseline.manifest.templateId, baseline.manifest.templateVersion]).toEqual(["restaurant", 2]);

    await new TemplateCatalogVisibilityService(h.templates, h.cache).apply({ action: "archive", templateKey: "restaurant", lineup: h.lineup });
    // New instantiation is closed; the existing project is untouched and keeps working.
    await expect(service.instantiate({ ownerId: owner, templateKey: "restaurant" })).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    const title = baseline.files["index.html"]!.match(/<title>([^<]+)<\/title>/)![1]!;
    patches = [{ path: "index.html", find: `<title>${title}</title>`, replace: "<title>Legacy project still editable</title>", mode: "unique" }];
    const edited = await product.pipeline.edit({ userId: owner, siteId: created.projectId, instruction, agentProvider: provider.id });
    const changed = await snapshots.verify((await product.versions.getById(edited.newVersionId))!.sourceArtifactRef);
    expect(changed.files["index.html"]).toContain("Legacy project still editable");
    expect([changed.manifest.templateId, changed.manifest.templateVersion]).toEqual(["restaurant", 2]);
    const restored = await product.pipeline.rollbackToPreviousVersion({ ownerId: owner, siteId: created.projectId, expectedVersionId: edited.newVersionId });
    const sha = (snapshot: typeof baseline) => createHash("sha256").update(JSON.stringify(snapshot.manifest.files.map(file => [file.path, file.sha256]))).digest("hex");
    expect(sha(await snapshots.verify(restored.version.sourceArtifactRef))).toBe(sha(baseline));
    await writeFile(join(root, "result.json"), JSON.stringify({ result: "PASS", projectId: created.projectId }));
  }, 120_000);
});

describe("read-only registration and publication preflight", () => {
  it("registration dry run reports exactly what would be created and writes nothing", async () => {
    const h = await existingCatalog();
    const keys = (await resolveCatalogSelection(catalogRoot)).templateKeys;
    const writes = h.templates.writes.length, categories = h.categories.records.size, generation = await h.cache.generation();
    const plan = await h.registration.register(catalogRoot, keys, { dryRun: true });
    expect(plan).toMatchObject({ dryRun: true, cacheInvalidated: false, templatesCreated: 24, templatesExisting: 0, categoriesCreated: 0, conflicts: 0 });
    expect(plan.templates.every(item => item.created && item.status === "draft")).toBe(true);
    expect([h.templates.writes.length, h.categories.records.size, await h.cache.generation()]).toEqual([writes, categories, generation]);
    // A conflicting record already in the database is reported before any write.
    const [first] = keys;
    const manifest = (await import("../src/templates/publishing/template-manifest.js")).loadTemplateManifest;
    const conflicting = await manifest(join(catalogRoot, first!));
    h.templates.seed({ ...[...h.templates.records.values()][0]!, id: "conflict", templateKey: first!, version: conflicting.version, description: "Different metadata" });
    await expect(h.registration.register(catalogRoot, keys, { dryRun: true })).rejects.toMatchObject({ code: "TEMPLATE_METADATA_CONFLICT" });
  });

  it("publication preflight confirms registered drafts without building, storing or activating", async () => {
    const h = await existingCatalog();
    const keys = (await resolveCatalogSelection(catalogRoot)).templateKeys;
    const forbidden = vi.fn(() => Promise.reject(new Error("forbidden")));
    const publication = new ApprovedTemplateCatalogPublicationService(h.templates, h.categories,
      { bucketName: "preflight", readObject: forbidden, putObject: forbidden }, { invalidateTemplateCatalogCache: forbidden }, { build: forbidden }, { info: () => undefined }, fakeQA);
    await expect(publication.preflight(catalogRoot, keys)).rejects.toMatchObject({ code: "TEMPLATE_NOT_FOUND" });
    await h.registration.register(catalogRoot, keys);
    const ready = await publication.preflight(catalogRoot, keys);
    expect(ready.map(item => item.templateKey)).toEqual(keys);
    expect(ready.every(item => item.status === "draft")).toBe(true);
    expect(forbidden).not.toHaveBeenCalled();
    expect(parseCatalogCliArguments(["--catalog", "template-drafts/catalog-24", "--dry-run"], { allowDryRun: true }).dryRun).toBe(true);
    expect(() => parseCatalogCliArguments(["--dry-run"])).toThrow();
    // After a real (fake-build) publication, preflight reports active versions.
    const real = new ApprovedTemplateCatalogPublicationService(h.templates, h.categories,
      new (await import("./support/in-memory-template-catalog.js")).LocalCreateOnlyArtifactStorage(await mkdtemp(join(tmpdir(), "catalog24-preflight-"))), h.cache, fakeBuilder, { info: () => undefined }, fakeQA);
    await real.publishAll(catalogRoot, keys.slice(0, 2));
    expect((await publication.preflight(catalogRoot, keys.slice(0, 2))).map(item => item.status)).toEqual(["active", "active"]);
  }, 120_000);
});
