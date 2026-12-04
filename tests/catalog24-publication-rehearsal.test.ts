/**
 * Opt-in local publication rehearsal. Runs the production registration and
 * publication services with REAL npm builds and REAL Playwright publication QA,
 * but in-memory repositories and local create-only storage: no MongoDB, Redis,
 * GCS, deployment or AI provider. Writes the resulting catalog state for the
 * gallery and instantiation rehearsals.
 *
 * CATALOG24_REHEARSAL_ROOT=<new empty directory> vitest run tests/catalog24-publication-rehearsal.test.ts
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCatalogSelection } from "../src/templates/application/approved-catalog-lineup.js";
import { ApprovedTemplateCatalogPublicationService, type ApprovedTemplatePublicationSummary } from "../src/templates/application/approved-template-catalog-publication.js";
import { ApprovedTemplateCatalogRegistrationService } from "../src/templates/application/approved-template-catalog-registration.js";
import { discoverCatalogTemplateKeys } from "../src/templates/application/catalog-template-keys.js";
import { TemplateCatalogCache } from "../src/templates/cache/template-catalog-cache.js";
import { PlaywrightTemplateBrowserQA } from "../src/templates/publishing/template-browser-qa.js";
import { TrustedInternalTemplateBuildRunner, type TemplateBuildRunner } from "../src/templates/publishing/template-build.js";
import {
  InMemoryTemplateCatalog, InMemoryTemplateCategories, LocalCreateOnlyArtifactStorage, MemoryCatalogRedis,
} from "./support/in-memory-template-catalog.js";

const root = process.env.CATALOG24_REHEARSAL_ROOT;
const catalogRoot = resolve("template-drafts/catalog-24");
const legacyRoot = resolve("templates");

describe.skipIf(!root)("catalog24 local publication rehearsal", () => {
  it("publishes the original eight, then registers and publishes all 24 with real builds and browser QA", async () => {
    const output = resolve(root!);
    await mkdir(output, { recursive: true });
    if ((await readdir(output)).length) throw new Error(`Rehearsal root must be empty: ${output}`);
    const storage = new LocalCreateOnlyArtifactStorage(join(output, "storage"));
    const templates = new InMemoryTemplateCatalog(), categories = new InMemoryTemplateCategories();
    const cache = new TemplateCatalogCache(new MemoryCatalogRedis(), "catalog24-rehearsal");
    const durations = new Map<string, number>();
    let current = "";
    const real = new TrustedInternalTemplateBuildRunner();
    const builder: TemplateBuildRunner = { build: async directory => { const result = await real.build(directory); durations.set(current, result.durationMs); return result; } };
    const log: string[] = [];
    const publication = new ApprovedTemplateCatalogPublicationService(templates, categories, storage, cache, builder,
      { info: message => { log.push(message); console.info(message); } }, new PlaywrightTemplateBrowserQA());
    const registration = new ApprovedTemplateCatalogRegistrationService(categories, templates, cache);

    const results: Record<string, unknown>[] = [];
    const failures: Record<string, string> = {};
    const publishEach = async (stage: string, directory: string, keys: readonly string[]) => {
      for (const key of keys) {
        current = `${stage}:${key}`;
        const started = Date.now();
        try {
          const [summary] = (await publication.publishAll(directory, [key])).templates as ApprovedTemplatePublicationSummary[];
          results.push({ stage, ...summary!, buildMs: durations.get(current), totalMs: Date.now() - started });
        } catch (error) {
          failures[current] = error instanceof Error ? `${(error as { code?: string }).code ?? "ERROR"}: ${error.message}` : String(error);
          results.push({ stage, templateKey: key, result: "FAIL", error: failures[current], totalMs: Date.now() - started });
        }
        await writeFile(join(output, "rehearsal-progress.json"), JSON.stringify({ results, failures }, null, 2));
      }
    };

    // Existing state: the original eight registered and published at their current repository versions.
    const legacyKeys = await discoverCatalogTemplateKeys(legacyRoot);
    await registration.register(legacyRoot, legacyKeys);
    await publishEach("original", legacyRoot, legacyKeys);

    const selection = await resolveCatalogSelection(catalogRoot);
    const registered = await registration.register(catalogRoot, selection.templateKeys);
    await publishEach("catalog24", catalogRoot, selection.templateKeys);

    const state = { categories: [...categories.records.values()], templates: [...templates.records.values()], bucket: storage.bucketName };
    await writeFile(join(output, "catalog-state.json"), JSON.stringify(state, null, 2));
    await writeFile(join(output, "rehearsal-report.json"), JSON.stringify({
      registered: { templatesCreated: registered.templatesCreated, templatesExisting: registered.templatesExisting, categoriesExisting: registered.categoriesExisting },
      results, failures, storageObjects: storage.created.length, mocked: ["MongoDB repositories", "Redis cache", "GCS storage (local create-only directory)"],
      live: ["npm ci --prefer-offline", "npm run build", "Playwright Chromium publication QA and preview capture"],
    }, null, 2));

    expect(failures).toEqual({});
    expect(registered).toMatchObject({ templatesCreated: 24, categoriesExisting: 12, conflicts: 0 });
    const catalogResults = results.filter(item => item.stage === "catalog24");
    expect(catalogResults.map(item => item.templateKey)).toEqual(selection.templateKeys);
    for (const item of catalogResults) expect(item, String(item.templateKey)).toMatchObject({ build: "PASS", qa: "PASS", viewportsChecked: 3, mongo: "ACTIVATED", source: "CREATED", desktop: "CREATED", tablet: "CREATED", mobile: "CREATED" });
    expect(storage.created).toHaveLength((legacyKeys.length + 24) * 4);
  }, 4 * 60 * 60_000);
});
