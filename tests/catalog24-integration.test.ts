import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadApprovedCatalogLineup, parseApprovedCatalogLineup, resolveCatalogSelection } from "../src/templates/application/approved-catalog-lineup.js";
import { validateApprovedCatalog } from "../src/templates/application/approved-catalog-validation.js";
import { ApprovedTemplateCatalogPublicationService } from "../src/templates/application/approved-template-catalog-publication.js";
import { APPROVED_TEMPLATE_CATEGORIES, APPROVED_TEMPLATE_KEYS } from "../src/templates/application/approved-template-catalog-registration.js";
import { discoverCatalogTemplateKeys } from "../src/templates/application/catalog-template-keys.js";
import type { TemplateCatalogService } from "../src/templates/application/template-catalog-service.js";
import { verifyPublicCatalog } from "../src/templates/application/verify-public-catalog.js";
import { parseCatalogCliArguments } from "../src/templates/cli/catalog-cli-arguments.js";
import { parseTemplateCatalogQuery } from "../src/templates/http/template-catalog-query.js";
import { loadTemplateManifest } from "../src/templates/publishing/template-manifest.js";
import { BUCKET, catalogRoot, fakeBuilder, fakeQA, integratedCatalog, legacyRoot } from "./support/catalog24-fixtures.js";

const lineup = (await loadApprovedCatalogLineup(catalogRoot))!;
const keys = lineup.map(entry => entry.key);

async function allPages(catalog: TemplateCatalogService, query: string) {
  const items = [];
  let page = 1, totalPages = 1;
  do {
    const result = await catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams(`${query}&page=${page}&limit=12`)));
    items.push(...result.data); totalPages = result.pagination.totalPages; page++;
  } while (page <= totalPages);
  return items;
}

describe("approved 24-template lineup", () => {
  it("is the approved inventory: 24 unique keys and names, two per approved category", () => {
    expect(keys).toHaveLength(24);
    expect(new Set(lineup.map(entry => entry.name)).size).toBe(24);
    for (const category of APPROVED_TEMPLATE_CATEGORIES)
      expect(lineup.filter(entry => entry.category === category.categoryKey), category.categoryKey).toHaveLength(2);
  });

  it("resolves the selection from the lineup, rejecting unknown keys and unapproved package directories", async () => {
    expect((await resolveCatalogSelection(catalogRoot)).templateKeys).toEqual(keys);
    expect((await resolveCatalogSelection(catalogRoot, ["events-summit", "modern-saas"])).templateKeys).toEqual(["modern-saas", "events-summit"]);
    await expect(resolveCatalogSelection(catalogRoot, ["restaurant"])).rejects.toMatchObject({ code: "APPROVED_TEMPLATE_MANIFEST_INVALID" });
    // Roots without a lineup keep directory discovery (the original eight).
    expect((await resolveCatalogSelection(legacyRoot)).templateKeys).toEqual(await discoverCatalogTemplateKeys(legacyRoot));
    const copy = await mkdtemp(join(tmpdir(), "catalog24-lineup-"));
    await writeFile(join(copy, "catalog.json"), JSON.stringify({ templates: [{ key: "saas-vector", name: "Vector", category: "saas" }] }));
    await cp(join(catalogRoot, "saas-vector", "site-template.json"), join(copy, "saas-vector", "site-template.json"), { recursive: true });
    await mkdir(join(copy, "unapproved-extra"));
    await expect(resolveCatalogSelection(copy)).rejects.toThrow(/unapproved template directories: unapproved-extra/);
    await writeFile(join(copy, "catalog.json"), JSON.stringify({ templates: [{ key: "saas-vector", name: "Renamed", category: "saas" }, { key: "unapproved-extra", name: "Extra", category: "saas" }] }));
    await mkdir(join(copy, "unapproved-extra"), { recursive: true });
    await writeFile(join(copy, "unapproved-extra", "site-template.json"), "{}");
    await expect(resolveCatalogSelection(copy, ["saas-vector"])).rejects.toThrow(/does not match the approved catalog lineup/);
    expect(() => parseApprovedCatalogLineup({ templates: [{ key: "a", name: "A", category: "unknown" }] })).toThrow(/unapproved category/);
    expect(() => parseApprovedCatalogLineup({ templates: [{ key: "a", name: "A", category: "saas" }, { key: "b", name: "a", category: "saas" }] })).toThrow(/names must be unique/);
  });

  it("parses operator CLI arguments strictly and keeps the original default root", () => {
    expect(parseCatalogCliArguments([])).toEqual({ root: legacyRoot });
    expect(parseCatalogCliArguments(["--catalog", "template-drafts/catalog-24", "--templates=modern-saas, saas-vector"]))
      .toEqual({ root: catalogRoot, templateKeys: ["modern-saas", "saas-vector"] });
    expect(parseCatalogCliArguments(["--output", "out"], { allowOutput: true }).output).toBe(resolve("out"));
    for (const argv of [["--output", "out"], ["--catalog"], ["--catalog", "--templates"], ["--catalog=a", "--catalog=b"], ["stray"]])
      expect(() => parseCatalogCliArguments(argv)).toThrow();
  });

  it("validates every manifest, source, asset sidecar and deterministic ZIP offline, superseding the originals", async () => {
    const result = await validateApprovedCatalog(catalogRoot, { baselineRoot: legacyRoot });
    expect(result.errors).toEqual([]);
    expect(result.templates.map(item => item.templateKey)).toEqual(keys);
    expect(result.categories).toHaveLength(12);
    for (const template of result.templates) {
      expect(template.fonts, template.templateKey).toBeGreaterThan(0);
      expect(template.subcategory, template.templateKey).toBeDefined();
    }
    // These evolved designs draw their imagery in JSX/CSS; every other design bundles artwork files.
    expect(result.templates.filter(item => item.images === 0).map(item => item.templateKey)).toEqual([
      "modern-saas", "creative-agency", "personal-portfolio", "corporate-business", "ecommerce-store", "restaurant-corner", "real-estate", "healthcare-clinic",
    ]);
    expect(result.templates.map(item => item.displayOrder)).toEqual(keys.map((_, index) => (index + 1) * 10));
    expect(result.baseline?.superseded).toEqual([
      { templateKey: "corporate-business", baselineVersion: 2, catalogVersion: 3 },
      { templateKey: "creative-agency", baselineVersion: 2, catalogVersion: 3 },
      { templateKey: "ecommerce-store", baselineVersion: 1, catalogVersion: 2 },
      { templateKey: "healthcare-clinic", baselineVersion: 2, catalogVersion: 3 },
      { templateKey: "modern-saas", baselineVersion: 1, catalogVersion: 2 },
      { templateKey: "personal-portfolio", baselineVersion: 1, catalogVersion: 2 },
      { templateKey: "real-estate", baselineVersion: 2, catalogVersion: 3 },
    ]);
    expect(result.baseline?.notInCatalog).toEqual(["restaurant"]);
    expect(result.warnings.some(warning => /shares a name or description/.test(warning))).toBe(false);
  }, 120_000);
});

describe("registration, publication and discovery over the existing catalog", () => {
  it("registers 24 drafts and activates all 24 without touching existing versions", async () => {
    const h = await integratedCatalog();
    expect(h.registered).toMatchObject({ categoriesCreated: 0, categoriesExisting: 12, templatesCreated: 24, templatesExisting: 0, conflicts: 0 });
    expect(h.registered.templates.every(template => template.status === "draft")).toBe(true);
    expect(h.published.templates).toHaveLength(24);
    expect(h.published.templates.every(item => item.mongo === "ACTIVATED" && item.source === "CREATED")).toBe(true);
    expect(h.published.uploadsCreated).toBe(96);
    for (const [identity, record] of h.before) expect(h.templates.records.get(identity), identity).toEqual(record);
    // Re-running both operations is idempotent: no new records, no artifact overwrite.
    const again = await h.registration.register(catalogRoot, keys);
    expect(again).toMatchObject({ templatesCreated: 0, templatesExisting: 24 });
    expect(again.templates.every(template => template.status === "active")).toBe(true);
    const storageObjects = h.storage.created.length;
    const republished = await new ApprovedTemplateCatalogPublicationService(h.templates, h.categories, h.storage, h.cache,
      fakeBuilder, { info: () => undefined }, fakeQA).publishAll(catalogRoot, keys);
    expect(republished.templates.every(item => item.mongo === "EXISTING")).toBe(true);
    expect(republished).toMatchObject({ uploadsCreated: 0, matchingExistingObjects: 96 });
    expect(h.storage.created).toHaveLength(storageObjects);
  }, 120_000);

  it("discovers every template once at its newest version, with the legacy restaurant listing preserved", async () => {
    const h = await integratedCatalog();
    const all = await allPages(h.catalog, "");
    expect(all).toHaveLength(25);
    expect(new Set(all.map(item => item.templateKey)).size).toBe(25);
    expect(all.slice(0, 24).map(item => item.templateKey)).toEqual(keys);
    expect(all[24]).toMatchObject({ templateKey: "restaurant", version: 2 });
    for (const template of all.slice(0, 24)) {
      const manifest = await loadTemplateManifest(join(catalogRoot, template.templateKey));
      expect(template).toMatchObject({ version: manifest.version, name: manifest.name, description: manifest.description, tags: manifest.tags, routes: manifest.routes, subcategory: manifest.subcategory, displayOrder: manifest.displayOrder });
      for (const name of ["desktop", "tablet", "mobile"] as const)
        expect(template.previews[name]).toBe(`https://storage.googleapis.com/${BUCKET}/sites/templates/${template.templateKey}/v${manifest.version}/previews/${name}.webp`);
      expect(template).not.toHaveProperty("sourceObject");
    }
    await expect(verifyPublicCatalog(h.catalog, keys, BUCKET)).resolves.toEqual({ templates: 25, categories: 12 });
  }, 120_000);

  it("paginates twelve per page with stable counts and no overlap", async () => {
    const h = await integratedCatalog();
    const pages = [];
    for (const page of [1, 2, 3]) pages.push(await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams(`page=${page}&limit=12`))));
    expect(pages.map(page => page.data.length)).toEqual([12, 12, 1]);
    expect(pages.every(page => page.pagination.total === 25 && page.pagination.totalPages === 3)).toBe(true);
    expect(new Set(pages.flatMap(page => page.data.map(item => item.templateKey))).size).toBe(25);
    expect((await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams("page=4&limit=12")))).data).toEqual([]);
  }, 120_000);

  it("filters every category and subcategory with matching facets", async () => {
    const h = await integratedCatalog();
    for (const category of APPROVED_TEMPLATE_CATEGORIES) {
      const expected = lineup.filter(entry => entry.category === category.categoryKey).map(entry => entry.key);
      const result = await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams(`category=${category.categoryKey}&limit=12`)));
      const legacy = category.categoryKey === "restaurant" ? ["restaurant"] : [];
      expect(result.data.map(item => item.templateKey), category.categoryKey).toEqual([...expected, ...legacy]);
      expect(result.pagination.total).toBe(expected.length + legacy.length);
      const facets = result.facets!.subcategories;
      expect(facets.map(facet => facet.count)).toEqual(expected.map(() => 1));
      for (const [index, facet] of facets.entries()) {
        const filtered = await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams(`category=${category.categoryKey}&subcategory=${facet.key}&limit=12`)));
        expect(filtered.data.map(item => item.templateKey)).toEqual([expected[index]]);
        // Siblings remain available while one subcategory is selected.
        expect(filtered.facets!.subcategories).toEqual(facets);
      }
    }
    const scoped = await h.catalog.listActiveTemplates(parseTemplateCatalogQuery(new URLSearchParams("category=saas&subcategory=hair-salon")));
    expect(scoped.pagination.total).toBe(0);
  }, 120_000);

  it("searches literal, case-insensitive text across names, descriptions, keys, tags and subcategories", async () => {
    const h = await integratedCatalog();
    const search = async (text: string, extra = "") => (await allPages(h.catalog, `search=${encodeURIComponent(text)}${extra}`)).map(item => item.templateKey);
    expect(await search("VECTOR")).toEqual(["saas-vector"]);
    expect(await search("hair salon")).toEqual(["beauty-wellness-studio-glow"]);
    expect(await search("Guesthouse")).toEqual(["travel-harbor-house"]);
    expect(await search("dental")).toEqual(expect.arrayContaining(["healthcare-brightside-dental", "healthcare-clinic"]));
    expect(await search("rsvp")).toEqual(["events-celebrate"]);
    expect(await search("conference", "&category=events")).toEqual(["events-summit"]);
    expect(await search("illustrated")).toEqual(expect.arrayContaining(keys.filter(key => !APPROVED_TEMPLATE_KEYS.includes(key as never) && !["healthcare-brightside-dental", "restaurant-maison", "restaurant-corner"].includes(key))));
    expect(await search("(.*)")).toEqual([]);
    for (const entry of lineup) expect(await search(entry.name), entry.name).toContain(entry.key);
  }, 120_000);

  it("keeps original versions resolvable for existing projects and serves new projects the newest version", async () => {
    const h = await integratedCatalog();
    for (const [, record] of h.before) {
      const historical = await h.catalog.getActiveTemplate(record.templateKey, record.version);
      expect(historical).toMatchObject({ templateKey: record.templateKey, version: record.version, name: record.name });
      const manifest = keys.includes(record.templateKey) ? await loadTemplateManifest(join(catalogRoot, record.templateKey)) : undefined;
      expect((await h.templates.findLatestActiveTemplate(record.templateKey))?.version).toBe(manifest?.version ?? record.version);
    }
  }, 120_000);
});
