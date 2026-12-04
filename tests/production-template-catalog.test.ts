import type { Connection } from "mongoose";
import jwt from "jsonwebtoken";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createSitesVersionApi } from "../src/http/create-sites-version-api.js";
import type { ProductionTemplateCatalog } from "../src/http/production-template-catalog.js";
import type { TemplateCatalogResponse } from "../src/templates/application/template-catalog-service.js";
import type { PublicSiteTemplate } from "../src/templates/domain/site-template.js";
import { integratedCatalog } from "./support/catalog24-fixtures.js";

const KEY = "phase4e-offline-auth-key";
let state: Awaited<ReturnType<typeof integratedCatalog>>;
beforeAll(async () => { state = await integratedCatalog(); }, 120_000);
const closers: Array<{ close(): Promise<void> }> = [];
afterEach(async () => { for (const api of closers.splice(0)) await api.close(); vi.restoreAllMocks(); });

async function harness(catalog: ProductionTemplateCatalog | null = state.catalog) {
  const model = vi.fn(() => { throw new Error("PRIVATE DATABASE DETAIL MUST NOT LEAK"); });
  let connected = false;
  const database = { connection: { models: {}, model } as unknown as Connection,
    connect: async () => { connected = true; }, disconnect: async () => { connected = false; },
    status: () => ({ provider: "mongodb" as const, connected }) };
  const api = createSitesVersionApi({ JWTKEY: KEY, DATABASE: "mongodb://offline-fixture/sites", SITES_HTTP_HOST: "127.0.0.1", SITES_HTTP_PORT: "0", SITES_HTTP_ORIGINS: "https://app.example" },
    { database, identities: { findAdmin: async () => null, findActiveUser: async id => ["owner-a", "owner-b"].includes(id) ? { id, status: "active" } : null },
      ...(catalog ? { templateCatalog: catalog } : {}) });
  closers.push(api);
  const base = await api.start();
  const call = async <T = TemplateCatalogResponse>(path: string, owner: string | null = "owner-a", method = "GET") => {
    const response = await fetch(base + path, { method, headers: { ...(owner ? { authorization: `Bearer ${jwt.sign({ userId: owner }, KEY, { expiresIn: "5m" })}` } : {}), origin: "https://app.example" } });
    return { status: response.status, headers: response.headers, body: await response.json() as T };
  };
  return { call, model };
}

describe("production catalog through the actual API composition", () => {
  it("serves authenticated frontend catalog/category/detail paths using the existing service and DTOs", async () => {
    const h = await harness();
    const list = await h.call("/api/site-templates?page=1&limit=12");
    expect(list.status).toBe(200);
    expect(list.body.pagination).toMatchObject({ page: 1, limit: 12, total: 25, totalPages: 3 });
    expect(list.body.data).toHaveLength(12);
    expect(list.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(list.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(list.body)).not.toMatch(/sourceObject|sourceSha256/);
    expect((await h.call("/api/site-categories")).body.data).toHaveLength(12);
    const detail = await h.call<PublicSiteTemplate>("/api/site-templates/modern-saas");
    expect(detail.body).toMatchObject({ templateKey: "modern-saas", version: 2 });
    expect((await h.call<PublicSiteTemplate>("/api/site-templates/modern-saas?version=1")).body.version).toBe(1);
    expect(h.model).not.toHaveBeenCalled();
  });

  it("preserves filtering, literal search, facets and nonoverlapping frontend pages", async () => {
    const h = await harness();
    const filtered = await h.call("/api/site-templates?category=saas&subcategory=workflow-automation&search=VECTOR&tags=illustrated");
    expect(filtered.body.data.map((row: { templateKey: string }) => row.templateKey)).toEqual(["saas-vector"]);
    expect(filtered.body.facets!.subcategories.length).toBeGreaterThan(0);
    const pages = await Promise.all([1, 2, 3].map(page => h.call(`/api/site-templates?page=${page}&limit=12`)));
    expect(pages.map(page => page.body.data.length)).toEqual([12, 12, 1]);
    expect(new Set(pages.flatMap(page => page.body.data.map((row: { templateKey: string }) => row.templateKey))).size).toBe(25);
    expect((await h.call("/api/site-templates?search=(.*)")).body.pagination.total).toBe(0);
  });

  it("requires authentication before catalog access while allowing both owners to browse shared templates", async () => {
    const read = vi.spyOn(state.catalog, "listActiveTemplates");
    const h = await harness();
    expect((await h.call("/api/site-templates", null)).status).toBe(401);
    expect((await h.call("/api/site-templates", "unknown-owner")).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    expect((await h.call("/api/site-templates", "owner-b")).status).toBe(200);
  });

  it("validates parameters and maps missing templates without leaking internal errors", async () => {
    const h = await harness();
    for (const path of ["/api/site-templates?limit=0", "/api/site-templates?limit=101", "/api/site-templates?category=BAD", "/api/site-templates/modern-saas?version=0", "/api/site-templates/BAD"])
      expect((await h.call(path)).status, path).toBe(400);
    expect((await h.call("/api/site-templates/missing-template")).status).toBe(404);
    vi.spyOn(state.catalog, "listActiveTemplates").mockRejectedValueOnce(new Error("PRIVATE CONFIGURATION"));
    const failed = await h.call("/api/site-templates");
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("PRIVATE");
  });

  it("initializes lazily and fails closed when the catalog database is unavailable", async () => {
    const h = await harness(null);
    expect(h.model).not.toHaveBeenCalled();
    expect((await h.call("/api/site-templates", null)).status).toBe(401);
    expect(h.model).not.toHaveBeenCalled();
    expect((await h.call<{ error: { code: string } }>("/api/site-templates")).body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(h.model).toHaveBeenCalledOnce();
  });

  it("gates production project execution until durable storage composition is available", async () => {
    const h = await harness();
    expect((await h.call("/api/site-templates/restaurant-maison/instantiate", "owner-a", "POST")).status).toBe(503);
    expect((await h.call("/api/dev/sites", "owner-a", "POST")).status).toBe(402);
  });
});
