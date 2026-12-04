import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TemplateCatalogService } from "../templates/application/template-catalog-service.js";
import { resolveCatalogSelection } from "../templates/application/approved-catalog-lineup.js";
import { TemplateCatalogCache, type TemplateCatalogRedis } from "../templates/cache/template-catalog-cache.js";
import type { SiteCategory, SiteTemplate } from "../templates/domain/site-template.js";
import type { SiteTemplateRepository, SiteCategoryRepository } from "../templates/repositories.js";
import { loadTemplateManifest } from "../templates/publishing/template-manifest.js";
import { validateTemplateSource } from "../templates/publishing/template-source.js";
import { packageTemplateSource } from "../templates/publishing/template-package.js";
import { StaticTemplatePreviewServer, type TemplatePreviewServerSession } from "../templates/publishing/template-preview-server.js";
import { APPROVED_TEMPLATE_CATEGORIES } from "../templates/application/approved-template-catalog-registration.js";
import { templateMetadata } from "../templates/domain/template-metadata.js";
import { prepareLocalDraftAssets } from "./local-draft-assets.js";

/** Draft data is available only in the development entry point, never the production API. */
export function developmentDraftCatalogEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV !== undefined && env.NODE_ENV !== "development") return false;
  return env.SITES_DEV_CATALOG !== "mongo";
}

export async function createLocalDraftCatalog(catalogRoot: string, rehearsalRoot: string, buildIndex: string, cacheRoot = "D:/DevCache/getchatly-sites/catalog-assets") {
  const selection = await resolveCatalogSelection(catalogRoot);
  if (selection.templateKeys.length !== 24) throw new Error("Development catalog requires exactly 24 approved packages");
  const records: SiteTemplate[] = [], sessions = new Map<string, TemplatePreviewServerSession>();
  const screenshots = new Map<string, string>(), archives = new Map<string, Uint8Array>();
  const previewServer = new StaticTemplatePreviewServer();
  const epoch = new Date();
  const categories: SiteCategory[] = APPROVED_TEMPLATE_CATEGORIES.map(row => ({ ...row, id: `local-category:${row.categoryKey}`, status: "active", createdAt: epoch, updatedAt: epoch }));
  try {
    for (const key of selection.templateKeys) {
      const manifest = await loadTemplateManifest(join(catalogRoot, key));
      const source = await validateTemplateSource(join(catalogRoot, key)), archive = await packageTemplateSource(source);
      const category = categories.find(row => row.categoryKey === manifest.categoryKey);
      if (!category) throw new Error(`Unapproved category for ${key}`);
      const assets = await prepareLocalDraftAssets({ source, manifest, sourceSha256: archive.sha256, cacheRoot, rehearsalRoot, buildIndex });
      const sourceObject = `${key}/${manifest.version}/source.zip`;
      archives.set(sourceObject, archive.bytes);
      records.push({ ...templateMetadata(manifest), id: `local-template:${key}:${manifest.version}`, templateKey: key, version: manifest.version, name: manifest.name, description: manifest.description, categoryId: category.id, tags: manifest.tags, routes: manifest.routes, status: "active", sourceObject, sourceSha256: archive.sha256, previews: { desktop: `${key}/desktop.webp`, tablet: `${key}/tablet.webp`, mobile: `${key}/mobile.webp` }, createdAt: epoch, updatedAt: epoch });
      for (const size of ["desktop", "tablet", "mobile"] as const) {
        const file = join(assets, "previews", `${size}.webp`);
        await readFile(file); // Validate availability at startup, before serving any cards.
        screenshots.set(`${key}/${size}`, file);
      }
      sessions.set(key, await previewServer.start(join(assets, "dist")));
    }
  } catch (error) { await Promise.allSettled([...sessions.values()].map(session => session.close())); throw error; }
  const templates: SiteTemplateRepository = {
    findById: async id => records.find(row => row.id === id),
    findTemplateVersion: async (key, version) => records.find(row => row.templateKey === key && row.version === version),
    findLatestActiveTemplate: async key => records.find(row => row.templateKey === key),
    listActiveTemplates: async query => {
      const rows = records.filter(row => (!query.categoryId || row.categoryId === query.categoryId) && query.tags.every(tag => row.tags.includes(tag)) && (!query.search || `${row.name} ${row.description} ${row.tags.join(" ")}`.toLowerCase().includes(query.search.toLowerCase())))
        .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || a.templateKey.localeCompare(b.templateKey));
      const facets = new Map<string, { key: string; name: string; count: number }>();
      for (const row of rows) if (row.subcategory) { const value = facets.get(row.subcategory.key) ?? { ...row.subcategory, count: 0 }; value.count++; facets.set(value.key, value); }
      const selected = rows.filter(row => !query.subcategory || row.subcategory?.key === query.subcategory);
      return { items: selected.slice((query.page - 1) * query.limit, query.page * query.limit), total: selected.length, subcategories: [...facets.values()] };
    },
  };
  const categoryStore: SiteCategoryRepository = {
    listActiveCategories: async () => categories.filter(row => records.some(template => template.categoryId === row.id)).sort((a, b) => a.sortOrder - b.sortOrder),
    findCategoryByKey: async key => categories.find(row => row.categoryKey === key),
  };
  const cache = new Map<string, string>();
  const redis: TemplateCatalogRedis = { getString: async key => cache.get(key), setString: async (key, value) => { cache.set(key, value); return true; }, increment: async key => { const next = Number(cache.get(key) ?? "0") + 1; cache.set(key, String(next)); return next; } };
  return {
    service: new TemplateCatalogService(templates, categoryStore, new TemplateCatalogCache(redis, "local-drafts"), "unused-local-preview-bucket"),
    templates, source: { readObject: async (object: string) => archives.get(object) },
    preview: (key: string) => sessions.get(key)?.baseUrl,
    screenshot: async (key: string, size: string) => { const file = screenshots.get(`${key}/${size}`); return file ? readFile(file) : undefined; },
    close: () => Promise.allSettled([...sessions.values()].map(session => session.close())),
  };
}
