import type { Connection } from "mongoose";
import { requireSitesSubscription } from "../auth/sites-subscription.js";
import type { SitesApiService, SitesApiAssets } from "../sites/application/sites-api-service.js";
import type { UserProvidedAsset } from "../sites/assets/user-asset-ingestion.js";
import { validateTemplateKey } from "../templates/http/template-catalog-query.js";
import type { ProductionRoute, ProductionRouteContext } from "./production-http-routes.js";

const invalid = () => Object.assign(new Error("Invalid request"), { code: "INVALID_REQUEST" });
const unavailable = () => Object.assign(new Error("Durable project storage and isolated execution must be configured"), { code: "PROJECT_STORAGE_UNAVAILABLE" });
function object(body: ProductionRouteContext["body"]) {
  if (!body || body instanceof Uint8Array) throw invalid();
  return body;
}
function string(value: unknown, maximum: number) {
  if (typeof value !== "string" || !value.trim() || value.length > maximum) throw invalid();
  return value;
}
function ids(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8 || value.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id))) throw invalid();
  return [...new Set(value as string[])];
}
export function mongoSitesApiAssets(connection: Pick<Connection, "db">): SitesApiAssets {
  const collection = () => {
    if (!connection.db) throw unavailable();
    return connection.db.collection<{ _id: string; ownerId: string; asset: UserProvidedAsset }>("sites_api_assets");
  };
  return {
    async save(ownerId, asset) { await collection().insertOne({ _id: asset.id, ownerId, asset }); },
    async get(ownerId, id) { return (await collection().findOne({ _id: id, ownerId }, { maxTimeMS: 5_000 }))?.asset; },
  };
}
/** These are the existing frontend contracts; '/api/dev' is a historical URL, not a dev-auth exception. */
export function productionProjectApi(service?: SitesApiService, durableStorageReady?: () => Promise<boolean>) {
  const app = () => {
    if (!service) throw durableStorageReady
      ? Object.assign(new Error("Approved project execution is required"), { code: "PROJECT_EXECUTION_UNAVAILABLE" }) : unavailable();
    return service;
  };
  const json = (context: ProductionRouteContext, status: number, result: unknown) => {
    context.response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    context.response.end(JSON.stringify(result));
  };
  const submit = async (context: ProductionRouteContext, kind: "GENERATE" | "EDIT") => {
    requireSitesSubscription(context.request.user);
    const body = object(context.body), requestId = kind === "GENERATE" ? body.generationRequestId : body.editRequestId;
    if (requestId !== undefined && typeof requestId !== "string" || body.baseVersionId !== undefined && typeof body.baseVersionId !== "string") throw invalid();
    const result = await app().submit(context.ownerId, kind, { prompt: string(body.prompt, 50_000),
      ...(requestId === undefined ? {} : { requestId }),
      ...(body.baseVersionId === undefined ? {} : { baseVersionId: body.baseVersionId }),
      attachments: ids(body.attachments), references: ids(body.referenceAttachments),
      ...(body.templateReference === undefined ? {} : { templateReference: body.templateReference }) }, context.params.siteId);
    json(context, 202, result);
  };
  const routes: readonly ProductionRoute[] = [
    { access: "authenticated", method: "GET", path: "/api/sites/capabilities", handle: async context => {
      let projectOperations = false;
      try { await app().ready(); projectOperations = true; } catch { /* Trusted adapters must pass both probes. */ }
      const storageReady = durableStorageReady ? await durableStorageReady() : projectOperations;
      json(context, 200, { projectOperations, storageReady, durableStorageRequired: true, isolatedExecutionRequired: true, preview: projectOperations && !!service?.options.previews });
    } },
    { access: "authenticated", method: "POST", path: "/api/dev/sites", body: "json", handle: context => submit(context, "GENERATE") },
    { access: "authenticated", method: "POST", path: "/api/dev/sites/:siteId/edit", body: "json", handle: context => submit(context, "EDIT") },
    { access: "authenticated", method: "GET", path: "/api/dev/jobs/:jobId", handle: async context => json(context, 200, await app().job(context.ownerId, context.params.jobId!)) },
    { access: "authenticated", method: "GET", path: "/api/dev/jobs/:jobId/events", handle: async context => {
      const job = await app().job(context.ownerId, context.params.jobId!);
      // Bounded authenticated status snapshot; clients reconnect/poll, no long-lived unbounded dev event bus.
      context.response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      context.response.end(`event: status\ndata: ${JSON.stringify(job)}\n\n`);
    } },
    { access: "authenticated", method: "POST", path: "/api/site-templates/:templateKey/instantiate", body: "json", handle: async context => {
      const body = object(context.body);
      if (body.version !== undefined && (!Number.isSafeInteger(body.version) || Number(body.version) < 1)) throw invalid();
      json(context, 201, await app().instantiate(context.ownerId, validateTemplateKey(context.params.templateKey!), body.version as number | undefined,
        body.projectName === undefined ? undefined : string(body.projectName, 60)));
    } },
    { access: "authenticated", method: "POST", path: "/api/dev/sites/:siteId/rollback", body: "json", handle: async context => {
      const body = object(context.body);
      json(context, 200, await app().rollback(context.ownerId, context.params.siteId!, string(body.expectedVersionId, 220)));
    } },
    { access: "authenticated", method: "POST", path: "/api/dev/assets", body: "bytes", handle: async context => {
      const originalName = context.url.searchParams.get("name") ?? context.request.headers["x-sites-file-name"], mimeType = context.url.searchParams.get("mime") ?? context.request.headers["content-type"];
      if (!(context.body instanceof Uint8Array)) throw invalid();
      json(context, 201, await app().upload(context.ownerId, { originalName: string(originalName, 200), mimeType: string(mimeType, 100), bytes: context.body }));
    } },
    { access: "authenticated", method: "POST", path: "/api/dev/sites/:siteId/versions/:versionId/preview", handle: async context => json(context, 201,
      await app().startPreview(context.ownerId, context.params.siteId!, context.params.versionId!)) },
    ...(["GET", "DELETE"] as const).map((method): ProductionRoute => ({ access: "authenticated", method, path: "/api/dev/previews/:previewId", handle: async context => {
      const service = app(); await service.ready();
      if (!service.options.previews) throw Object.assign(new Error("Preview unavailable"), { code: "PROJECT_EXECUTION_UNAVAILABLE" });
      json(context, 200, await (method === "GET" ? service.options.previews.get(context.ownerId, context.params.previewId!) : service.options.previews.stop(context.ownerId, context.params.previewId!)));
    } })),
  ];
  return { routes, start: async () => { await service?.start(); }, close: async () => { await service?.close(); } };
}
