import type { PublicSiteTemplate } from "../domain/site-template.js";
import type { TemplateCatalogService } from "./template-catalog-service.js";
import { APPROVED_TEMPLATE_CATEGORIES } from "./approved-template-catalog-registration.js";

/** Post-publication readback, invoked only by the explicit operator CLI. */
export async function verifyPublicCatalog(
  catalog: Pick<TemplateCatalogService, "listActiveTemplates" | "listActiveCategories">,
  expectedKeys: readonly string[],
  bucket: string,
): Promise<{ readonly templates: number; readonly categories: number }> {
  const categories = await catalog.listActiveCategories();
  for (const definition of APPROVED_TEMPLATE_CATEGORIES)
    if (!categories.data.some(category => category.categoryKey === definition.categoryKey))
      throw new Error(`Public category missing: ${definition.categoryKey}`);
  const templates: PublicSiteTemplate[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const result = await catalog.listActiveTemplates({ tags: [], page, limit: 100 });
    templates.push(...result.data); totalPages = result.pagination.totalPages; page++;
  } while (page <= totalPages);
  const keys = new Set(templates.map(template => template.templateKey));
  if (keys.size !== templates.length || expectedKeys.some(key => !keys.has(key)))
    throw new Error("Public template catalog identity verification failed");
  for (const category of categories.data) {
    const filtered = await catalog.listActiveTemplates({ category: category.categoryKey, tags: [], page: 1, limit: 100 });
    const expectedCount = templates.filter(template => template.categoryId === category.id).length;
    if (filtered.pagination.total !== expectedCount || filtered.data.some(template => template.categoryId !== category.id))
      throw new Error(`Public category filter failed: ${category.categoryKey}`);
  }
  for (const template of templates) {
    if ("sourceObject" in template || "sourceSha256" in template)
      throw new Error("Private source metadata was exposed publicly");
    for (const preview of Object.values(template.previews))
      if (typeof preview !== "string" || !preview.startsWith(`https://storage.googleapis.com/${encodeURIComponent(bucket)}/sites/templates/`))
        throw new Error("Public preview URL verification failed");
  }
  return { templates: templates.length, categories: categories.data.length };
}
