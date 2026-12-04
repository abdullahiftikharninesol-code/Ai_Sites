import type { Connection } from "mongoose";
import { SharedRedisConnection } from "../redis/shared-redis.js";
import { TemplateCatalogService } from "../templates/application/template-catalog-service.js";
import { TemplateCatalogCache } from "../templates/cache/template-catalog-cache.js";
import { parseTemplateCatalogQuery, parseTemplateVersion, validateTemplateKey } from "../templates/http/template-catalog-query.js";
import { createMongoTemplateModels } from "../templates/persistence/mongo-template-models.js";
import { MongoSiteCategoryRepository, MongoSiteTemplateRepository } from "../templates/persistence/mongo-template-repositories.js";
import type { ProductionRoute, ProductionRouteContext } from "./production-http-routes.js";

export type ProductionTemplateCatalog = Pick<TemplateCatalogService, "listActiveTemplates" | "listActiveCategories" | "getActiveTemplate">;

/** Reuses catalog services only: no Sites product, execution, AI or startup DDL. */
export function productionTemplateCatalog(connection: Connection, env: NodeJS.ProcessEnv, reads?: ProductionTemplateCatalog) {
  let catalog = reads;
  let redis: SharedRedisConnection | undefined;
  const service = () => {
    if (!catalog) {
      const models = createMongoTemplateModels(connection, { readOnly: true });
      redis = new SharedRedisConnection({ ...(env.REDIS_URL?.trim() ? { url: env.REDIS_URL.trim() } : {}) });
      catalog = new TemplateCatalogService(new MongoSiteTemplateRepository(models), new MongoSiteCategoryRepository(models),
        new TemplateCatalogCache(redis, env.REDIS_CACHE_ENV || env.NODE_ENV || "development"), env.SITES_TEMPLATE_GCS_BUCKET?.trim() ?? "");
    }
    return catalog;
  };
  const respond = async (context: ProductionRouteContext, read: () => Promise<unknown>) => {
    try {
      const result = await read();
      context.response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      context.response.end(JSON.stringify(result));
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const validation = code === "VALIDATION_FAILED";
      const missing = code === "TEMPLATE_NOT_FOUND" || code === "CATEGORY_NOT_FOUND" || code === "CATEGORY_INACTIVE";
      context.response.writeHead(validation ? 400 : missing ? 404 : 503, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      context.response.end(JSON.stringify({ error: {
        code: validation ? "INVALID_REQUEST" : missing ? "TEMPLATE_NOT_FOUND" : "SERVICE_UNAVAILABLE",
        message: validation ? "Invalid catalog request" : missing ? "Template or category not found" : "Template catalog is unavailable",
      } }));
    }
  };
  const routes: readonly ProductionRoute[] = [
    { access: "authenticated", method: "GET", path: "/api/site-templates", handle: context =>
      respond(context, () => { const query = parseTemplateCatalogQuery(context.url.searchParams); return service().listActiveTemplates(query); }) },
    { access: "authenticated", method: "GET", path: "/api/site-categories", handle: context =>
      respond(context, () => service().listActiveCategories()) },
    { access: "authenticated", method: "GET", path: "/api/site-templates/:templateKey", handle: context =>
      respond(context, () => {
        const key = validateTemplateKey(context.params.templateKey!);
        const version = parseTemplateVersion(context.url.searchParams);
        return service().getActiveTemplate(key, version);
      }) },
  ];
  return { routes, close: async () => { await redis?.close(); } };
}
