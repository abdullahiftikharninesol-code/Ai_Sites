import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { APPROVED_TEMPLATE_CATEGORIES, APPROVED_TEMPLATE_KEYS } from "../src/templates/application/approved-template-catalog-registration.js";
import { discoverCatalogTemplateKeys, validateCatalogTemplateKeys } from "../src/templates/application/catalog-template-keys.js";
import { templateMetadata, templateMetadataMatches, validateTemplateMetadata, type TemplateMetadata } from "../src/templates/domain/template-metadata.js";
import { toPublicSiteTemplate } from "../src/templates/domain/site-template.js";
import { parseTemplateCatalogQuery } from "../src/templates/http/template-catalog-query.js";
import { createMongoTemplateModels, toTemplate, type MongoSiteTemplateRecord, type MongoTemplateModels } from "../src/templates/persistence/mongo-template-models.js";
import { MongoSiteTemplateRepository } from "../src/templates/persistence/mongo-template-repositories.js";
import { templateCatalogPipeline } from "../src/templates/persistence/template-catalog-pipeline.js";
import { verifyPublicCatalog } from "../src/templates/application/verify-public-catalog.js";
import { loadTemplateManifest, parseTemplateManifest } from "../src/templates/publishing/template-manifest.js";

const metadata: TemplateMetadata = {
  subcategory: { key: "hair-salon", name: "Hair Salon" }, displayOrder: 0,
  capabilities: [{ key: "booking", mode: "demo" }, { key: "newsletter", mode: "integration", integration: "mailchimp" }],
  designProfile: { typography: "Editorial serif", palette: ["#111111", "#ffffff"], hero: "Full-bleed", navigation: "Side navigation", imagery: "Photography", sections: ["hero", "services", "contact"] },
};
const manifest = { templateKey: "salon-editorial", version: 3, name: "Editorial Salon", description: "A salon design", categoryKey: "beauty-wellness", tags: ["salon"], status: "draft", routes: [{ path: "/", label: "Home" }] };
const record = (key: string, version: number, fields: Partial<MongoSiteTemplateRecord> = {}): MongoSiteTemplateRecord => ({
  _id: `${key}-${version}`, templateKey: key, version, name: key, description: "Description", categoryId: "beauty", tags: [], status: "active",
  routes: [{ path: "/", label: "Home" }], sourceObject: `sites/templates/${key}/v${version}/source/template.zip`, sourceSha256: "a".repeat(64),
  previews: { desktop: `sites/templates/${key}/v${version}/previews/desktop.webp`, tablet: `sites/templates/${key}/v${version}/previews/tablet.webp`, mobile: `sites/templates/${key}/v${version}/previews/mobile.webp` }, createdAt: new Date(0), updatedAt: new Date(0), ...fields,
});

describe("catalog metadata compatibility", () => {
  it("retains all original keys and defines exactly twelve categories", async () => {
    expect(APPROVED_TEMPLATE_CATEGORIES.map(item => item.categoryKey)).toEqual(["saas", "agency", "portfolio", "business", "ecommerce", "restaurant", "real-estate", "healthcare", "beauty-wellness", "education", "travel", "events"]);
    expect(await discoverCatalogTemplateKeys("templates")).toEqual([...APPROVED_TEMPLATE_KEYS].sort());
    for (const key of APPROVED_TEMPLATE_KEYS) expect((await loadTemplateManifest(`templates/${key}`)).templateKey).toBe(key);
    expect(() => validateCatalogTemplateKeys(["../outside"])).toThrow();
    expect(() => validateCatalogTemplateKeys(["duplicate", "duplicate"])).toThrow();
  });
  it("accepts legacy manifests and validates all optional metadata", () => {
    expect(parseTemplateManifest(manifest)).not.toHaveProperty("designProfile");
    expect(parseTemplateManifest({ ...manifest, ...metadata })).toMatchObject(metadata);
    for (const invalid of [{ displayOrder: -1 }, { displayOrder: 0.5 }, { subcategory: { key: "invalid key", name: "Salon" } }, { capabilities: [{ key: "booking", mode: ["demo"] }] }, { capabilities: [{ key: "booking", mode: "integration" }] }, { capabilities: [{ key: "booking", mode: "demo" }, { key: "booking", mode: "demo" }] }, { designProfile: { hero: false } }, { designProfile: { unexpected: "value" } }]) {
      expect(() => parseTemplateManifest({ ...manifest, ...invalid })).toThrow();
    }
    expect(() => validateTemplateMetadata({ capabilities: [{ key: "booking", mode: "demo" }] })).not.toThrow();
  });
  it("roundtrips strict Mongo metadata without any database connection or defaults on old records", async () => {
    const connection = mongoose.createConnection();
    try {
      const models = createMongoTemplateModels(connection);
      const document = new models.templates({ ...record("salon", 3), ...metadata });
      await document.validate();
      const mapped = toTemplate(document.toObject());
      expect(templateMetadata(mapped)).toEqual(metadata);
      const dto = toPublicSiteTemplate(mapped, "catalog-test");
      expect(dto).toMatchObject(metadata); expect(dto).not.toHaveProperty("sourceObject"); expect(dto).not.toHaveProperty("sourceSha256");
      expect(templateMetadata(toTemplate(new models.templates(record("old", 1)).toObject()))).toEqual({});
      await expect(new models.templates({ ...record("bad", 1), designProfile: { privateKey: "forbidden" } }).validate()).rejects.toThrow();
    } finally { await connection.close(); }
  });
  it("compares optional metadata independent of object property order", () => {
    expect(templateMetadataMatches(metadata, { ...metadata, subcategory: { name: "Hair Salon", key: "hair-salon" } })).toBe(true);
    expect(templateMetadataMatches(metadata, { ...metadata, displayOrder: 2 })).toBe(false);
  });
});

describe("server catalog selection", () => {
  it("validates pagination and scoped subcategory filters", () => {
    expect(parseTemplateCatalogQuery(new URLSearchParams("category=beauty-wellness&subcategory=hair-salon&search=Hair+Salon&page=2&limit=12"))).toMatchObject({ category: "beauty-wellness", subcategory: "hair-salon", search: "Hair Salon", page: 2, limit: 12 });
    for (const query of ["subcategory=bad/key", "page=0", "limit=101", "page=9007199254740991&limit=100", "search=" + "x".repeat(101)]) expect(() => parseTemplateCatalogQuery(new URLSearchParams(query))).toThrow();
  });
  it("groups latest active versions before filtering and counts after deduplication in one facet", async () => {
    const query = parseTemplateCatalogQuery(new URLSearchParams("search=%5Bsalon%5D&subcategory=hair-salon&page=2&limit=12"));
    const pipeline = templateCatalogPipeline(query);
    expect(pipeline.slice(0, 4)).toEqual([{ $match: { status: "active" } }, { $sort: { templateKey: 1, version: -1, _id: 1 } }, { $group: { _id: "$templateKey", template: { $first: "$$ROOT" } } }, { $replaceRoot: { newRoot: "$template" } }]);
    const filter = (pipeline[4] as { $match: Record<string, unknown> }).$match;
    // The subcategory filter applies inside the facet so sibling subcategories stay countable.
    expect(filter).not.toHaveProperty("subcategory.key");
    expect(filter.$or).toContainEqual({ "subcategory.name": /\[salon\]/i });
    expect(pipeline.at(-1)).toEqual({ $facet: {
      items: [{ $match: { "subcategory.key": "hair-salon" } }, { $skip: 12 }, { $limit: 12 }, { $unset: "catalogDisplayOrder" }],
      totals: [{ $match: { "subcategory.key": "hair-salon" } }, { $count: "total" }],
      subcategories: [
        { $match: { "subcategory.key": { $type: "string" } } },
        { $group: { _id: "$subcategory.key", name: { $first: "$subcategory.name" }, count: { $sum: 1 }, order: { $min: "$catalogDisplayOrder" } } },
        { $sort: { order: 1, _id: 1 } },
      ],
    } });
    expect((templateCatalogPipeline({ tags: [], page: 1, limit: 12 }).at(-1) as { $facet: { totals: unknown[] } }).$facet.totals).toEqual([{ $match: {} }, { $count: "total" }]);
    const exec = vi.fn().mockResolvedValue([{ items: [record("salon", 3, metadata)], totals: [{ total: 25 }], subcategories: [{ _id: "hair-salon", name: "Hair Salon", count: 25, order: 0 }] }]);
    const aggregate = vi.fn(() => ({ exec }));
    const repository = new MongoSiteTemplateRepository({ templates: { aggregate } } as unknown as MongoTemplateModels);
    expect(await repository.listActiveTemplates(query)).toMatchObject({ items: [{ templateKey: "salon", version: 3, ...metadata }], total: 25, subcategories: [{ key: "hair-salon", name: "Hair Salon", count: 25 }] });
    expect(aggregate).toHaveBeenCalledWith(pipeline);
    exec.mockResolvedValueOnce([]); expect(await repository.listActiveTemplates(query)).toEqual({ items: [], total: 0, subcategories: [] });
  });

});

it("verifies an expanded public catalog and rejects duplicate identities without fixed eight-item counts", async () => {
  const categories = APPROVED_TEMPLATE_CATEGORIES.map(definition => ({ ...definition, id: definition.categoryKey, createdAt: "", updatedAt: "" }));
  const values = Array.from({ length: 24 }, (_, index) => toPublicSiteTemplate(toTemplate(record(`design-${index}`, 2, { categoryId: categories[index % 12]!.id })), "catalog-test"));
  const catalog = {
    listActiveCategories: () => Promise.resolve({ data: categories }),
    listActiveTemplates: vi.fn((query: { category?: string }) => {
      const data = values.filter(template => !query.category || template.categoryId === query.category);
      return Promise.resolve({ data, pagination: { page: 1, limit: 100, total: data.length, totalPages: 1 } });
    }),
  };
  await expect(verifyPublicCatalog(catalog, values.map(value => value.templateKey), "catalog-test")).resolves.toEqual({ templates: 24, categories: 12 });
  values.push(values[0]!);
  await expect(verifyPublicCatalog(catalog, [], "catalog-test")).rejects.toThrow("identity verification");
});
