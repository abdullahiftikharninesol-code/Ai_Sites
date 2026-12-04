/** Shared offline catalog states: the existing original eight, and the integrated 24 on top. */
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveCatalogSelection } from "../../src/templates/application/approved-catalog-lineup.js";
import { ApprovedTemplateCatalogPublicationService } from "../../src/templates/application/approved-template-catalog-publication.js";
import { ApprovedTemplateCatalogRegistrationService } from "../../src/templates/application/approved-template-catalog-registration.js";
import { TemplateCatalogService } from "../../src/templates/application/template-catalog-service.js";
import { TemplateCatalogCache } from "../../src/templates/cache/template-catalog-cache.js";
import { loadTemplateManifest } from "../../src/templates/publishing/template-manifest.js";
import { templateObjectPaths } from "../../src/templates/publishing/template-object-paths.js";
import type { TemplateBrowserQA } from "../../src/templates/publishing/template-browser-qa.js";
import type { BrowserQAReport } from "../../src/browser-qa/browser-qa-domain.js";
import { InMemoryTemplateCatalog, InMemoryTemplateCategories, LocalCreateOnlyArtifactStorage, MemoryCatalogRedis } from "./in-memory-template-catalog.js";

export const catalogRoot = resolve("template-drafts/catalog-24");
export const legacyRoot = resolve("templates");
export const BUCKET = "catalog24-test-bucket";
const report = { reportVersion: 1, runId: "catalog24-fast", status: "PASS", browser: { name: "chromium", version: "mock" }, viewports: [], routes: [], checks: [], artifactRefs: [], screenshots: [], summary: { passed: 0, failed: 0, warnings: 0, skipped: 0 }, startedAt: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), durationMs: 0 } as BrowserQAReport;

/** Writes small deterministic per-template preview files; real QA is the rehearsal test. */
export const fakeQA: TemplateBrowserQA = {
  async run(input) {
    await mkdir(input.previewDirectory, { recursive: true });
    const previews = {} as Record<"desktop" | "tablet" | "mobile", { path: string; sizeBytes: number }>;
    const { templateKey, version } = await loadTemplateManifest(input.buildDirectory);
    for (const name of ["desktop", "tablet", "mobile"] as const) {
      const path = join(input.previewDirectory, `${name}.webp`);
      const bytes = Buffer.from(`preview:${templateKey}:v${version}:${input.routes.join(",")}:${name}`);
      await writeFile(path, bytes);
      previews[name] = { path, sizeBytes: bytes.byteLength };
    }
    return { passed: true, routesChecked: input.routes.length, viewportsChecked: 3, report, previews };
  },
};
export const fakeBuilder = { build: async () => ({ durationMs: 0, packageManager: "npm" as const }) };

/** Existing production-like state: twelve categories and the original eight active at their repo versions. */
export async function existingCatalog() {
  const templates = new InMemoryTemplateCatalog(), categories = new InMemoryTemplateCategories(), redis = new MemoryCatalogRedis();
  const cache = new TemplateCatalogCache(redis, "catalog24-test");
  const registration = new ApprovedTemplateCatalogRegistrationService(categories, templates, cache);
  await registration.register(legacyRoot);
  for (const record of [...templates.records.values()]) {
    const objects = templateObjectPaths(record.templateKey, record.version);
    await templates.activateTemplateVersion({ ...record, status: "active", sourceObject: objects.source, sourceSha256: "e".repeat(64), previews: { ...objects.previews } });
  }
  const catalog = new TemplateCatalogService(templates, categories, cache, BUCKET);
  return { templates, categories, cache, redis, registration, catalog };
}

/** The existing state plus all 24 approved templates registered and published (fake build/QA). */
export async function integratedCatalog() {
  const state = await existingCatalog();
  const before = new Map([...state.templates.records].map(([identity, record]) => [identity, structuredClone(record)]));
  const selection = await resolveCatalogSelection(catalogRoot);
  const registered = await state.registration.register(catalogRoot, selection.templateKeys);
  const storage = new LocalCreateOnlyArtifactStorage(await mkdtemp(join(tmpdir(), "catalog24-storage-")));
  const publication = new ApprovedTemplateCatalogPublicationService(state.templates, state.categories, storage, state.cache, fakeBuilder, { info: () => undefined }, fakeQA);
  const published = await publication.publishAll(catalogRoot, selection.templateKeys);
  return { ...state, before, registered, published, storage, lineup: selection.lineup! };
}
