/**
 * Opt-in browser acceptance of the production Sites gallery against the
 * production TemplateCatalogService, using the catalog and preview artifacts
 * produced by tests/catalog24-publication-rehearsal.test.ts. The frontend tree
 * (SitesApp + TemplateGallery + styles) is bundled from the sibling
 * getchatly-frontend-new checkout; only its API module is replaced by a
 * fixture that issues the same HTTP queries. No network, AI, Mongo or GCS.
 *
 * CATALOG24_REHEARSAL_ROOT=<publication rehearsal root> vitest run tests/catalog24-gallery-browser.test.ts
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { loadApprovedCatalogLineup } from "../src/templates/application/approved-catalog-lineup.js";
import { TemplateCatalogService } from "../src/templates/application/template-catalog-service.js";
import { TemplateCatalogCache } from "../src/templates/cache/template-catalog-cache.js";
import { parseTemplateCatalogQuery, parseTemplateVersion, validateTemplateKey } from "../src/templates/http/template-catalog-query.js";
import type { PublicSiteTemplate } from "../src/templates/domain/site-template.js";
import { loadRehearsalCatalog, MemoryCatalogRedis } from "./support/in-memory-template-catalog.js";

const root = process.env.CATALOG24_REHEARSAL_ROOT;
const frontend = resolve(process.env.SITES_FRONTEND_ROOT ?? "../getchatly-frontend-new");
const ready = !!root && existsSync(join(root, "catalog-state.json")) && existsSync(join(frontend, "src/features/sites/__fixtures__/visual/fixture-entry.jsx"));
const lineup = (await loadApprovedCatalogLineup(resolve("template-drafts/catalog-24")))!;

async function bundleFrontend() {
  const esbuild = await import("esbuild");
  const postcss = (await import("postcss")).default;
  const fixtureApi = resolve("tests/fixtures/catalog24-gallery-fixture-api.js");
  const result = await esbuild.build({
    entryPoints: [join(frontend, "src/features/sites/__fixtures__/visual/fixture-entry.jsx")], absWorkingDir: frontend,
    bundle: true, write: false, outdir: join(frontend, ".phase4a-virtual"), entryNames: "ui", jsx: "automatic", logLevel: "silent",
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [{ name: "catalog24-fixture-api", setup(build) { build.onResolve({ filter: /sites-api-client$|^sonner$/ }, () => ({ path: fixtureApi })); } }],
  });
  const assets = new Map(result.outputFiles.map(file => [basename(file.path), Buffer.from(file.contents)]));
  const theme = postcss.parse(await readFile(join(frontend, "src/index.css"), "utf8"));
  const tokens: string[] = [];
  theme.walkRules(rule => { if (rule.selector === ":root" || rule.selector === ".dark") tokens.push(rule.toString()); });
  theme.each(node => {
    if (node.type === "atrule" && ["keyframes", "property"].includes(node.name)) tokens.push(node.toString());
    else if (node.type === "rule" && /(^|[\s,])\.gc-/.test(node.selector)) tokens.push(node.toString());
  });
  return { assets, tokens };
}

describe.skipIf(!ready)("catalog24 gallery browser acceptance", () => {
  it("shows every template once with working previews, categories, subcategories, search, pagination and selection", async () => {
    const output = join(resolve(root!), "gallery");
    await mkdir(output, { recursive: true });
    const state = await loadRehearsalCatalog(resolve(root!));
    const catalog = new TemplateCatalogService(state.templates, state.categories, new TemplateCatalogCache(new MemoryCatalogRedis(), "catalog24-gallery"), state.bucket);
    const { assets, tokens } = await bundleFrontend();
    const calls: { method: string; args: unknown[] }[] = [];
    const queries: string[] = [];
    const handle = async (req: IncomingMessage, res: ServerResponse) => {
      const send = (status: number, body: unknown, type = "application/json") => { res.writeHead(status, { "content-type": type }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
      try {
        const url = new URL(req.url!, "http://local");
        if (url.pathname === "/api/site-templates") { queries.push(url.search); return send(200, await catalog.listActiveTemplates(parseTemplateCatalogQuery(url.searchParams))); }
        if (url.pathname === "/api/site-categories") return send(200, await catalog.listActiveCategories());
        const detail = /^\/api\/site-templates\/([^/]+)$/.exec(url.pathname);
        if (detail) return send(200, await catalog.getActiveTemplate(validateTemplateKey(decodeURIComponent(detail[1]!)), parseTemplateVersion(url.searchParams)));
        if (url.pathname === "/__fixture") {
          let body = ""; for await (const chunk of req) body += chunk;
          const { method, args } = JSON.parse(body) as { method: string; args: string[] };
          calls.push({ method, args });
          const key = String(args[0] ?? "").replace(/^fixture-/, "");
          const preview = { previewSessionId: `preview-${key}`, versionId: "fixture-version-1", previewUrl: `${origin}/site/${key}` };
          if (method === "health") return send(200, { status: "ok" });
          if (method === "sites") return send(200, []);
          if (method === "instantiateTemplate") return send(200, { projectId: `fixture-${key}`, versionId: "fixture-version-1", preview: { sessionId: preview.previewSessionId, url: preview.previewUrl } });
          if (method === "site") {
            const template = (await state.templates.findLatestActiveTemplate(key))!;
            return send(200, { project: { projectId: `fixture-${key}`, name: template.name, slug: key, latestVersion: 1, latestVersionId: "fixture-version-1", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
              versions: [{ versionId: "fixture-version-1", versionNumber: 1, buildStatus: "SUCCEEDED", browserQAStatus: "PASSED" }], capabilities: { runtime: false, collections: [], auth: false, actions: [] }, deployments: [], domains: [], activePreview: preview });
          }
          if (method === "preview") return send(200, preview);
          if (method === "sourceFiles") return send(200, { files: [] });
          return send(200, {});
        }
        const site = /^\/site\/([^/]+)/.exec(url.pathname);
        if (site) return send(200, `<!doctype html><html><body><main><h1 data-template="${site[1]}">Instantiated ${site[1]}</h1></main></body></html>`, "text/html");
        const asset = assets.get(url.pathname.slice(1));
        if (asset) return send(200, asset, url.pathname.endsWith(".css") ? "text/css" : "text/javascript");
        return send(200, `<!doctype html><html class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens.join("\n")}</style><link rel="stylesheet" href="/ui.css"></head><body><div id="root"></div><script src="/ui.js"></script></body></html>`, "text/html");
      } catch (error) {
        send(500, { error: { message: error instanceof Error ? error.message : String(error) } });
      }
    };
    const server: Server = createServer((req, res) => { void handle(req, res); });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const expectedAll: PublicSiteTemplate[] = [];
    for (let page = 1; page <= 3; page++) expectedAll.push(...(await catalog.listActiveTemplates({ tags: [], page, limit: 12 })).data);
    const categoryList = (await catalog.listActiveCategories()).data;
    const browser = await chromium.launch({ headless: true });
    const checks: Record<string, unknown>[] = [];
    const errors: string[] = [], external: string[] = [], previewsServed = new Set<string>();
    try {
      for (const width of [1440, 768, 390]) {
        const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 }, reducedMotion: "reduce" });
        await context.route("**/*", async route => {
          const url = new URL(route.request().url());
          if (url.origin === origin || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
          const prefix = `/${state.bucket}/`;
          if (url.origin === "https://storage.googleapis.com" && url.pathname.startsWith(prefix)) {
            const bytes = await state.storage.readObject(decodeURIComponent(url.pathname.slice(prefix.length)));
            if (bytes) { previewsServed.add(url.pathname); return route.fulfill({ status: 200, contentType: "image/webp", body: Buffer.from(bytes) }); }
          }
          external.push(url.href); return route.abort();
        });
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(`${width}: ${error.message}`));
        page.on("console", message => { if (message.type() === "error") errors.push(`${width}: ${message.text()}`); });
        const shot = (name: string) => page.screenshot({ path: join(output, `${name}-${width}.png`), fullPage: true });
        const noOverflow = async (name: string) => {
          const value = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: innerWidth }));
          expect(value.page, `${name}@${width}: horizontal overflow`).toBeLessThanOrEqual(value.viewport + 1);
        };
        const cards = () => page.locator(".template-card:not(.template-card-skeleton)");
        const settled = async (count: number, total: number) => {
          await page.locator(".catalog-count").filter({ hasText: `${total} ${total === 1 ? "design" : "designs"}` }).waitFor();
          await expect.poll(() => cards().count(), { timeout: 15_000 }).toBe(count);
          await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".template-card-image")].every(image => image.complete && image.naturalWidth > 0), undefined, { timeout: 20_000 });
        };
        const cardNames = () => cards().locator("h2").allTextContents();

        await page.goto(origin, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Templates", exact: true }).first().click();
        // All: 24 approved designs plus the preserved legacy listing, twelve per page, no duplicates.
        await settled(12, expectedAll.length);
        const seen: string[] = [];
        for (let index = 0; index < 3; index++) {
          const names = await cardNames();
          expect(names).toEqual(expectedAll.slice(index * 12, index * 12 + 12).map(item => item.name));
          const descriptions = await cards().locator(".template-card-body > p").allTextContents();
          expect(descriptions).toEqual(expectedAll.slice(index * 12, index * 12 + 12).map(item => item.description));
          seen.push(...names);
          if (index === 0) { await shot("gallery-page-1"); await noOverflow("gallery"); }
          expect(await page.locator(".template-pagination [role=status]").textContent()).toBe(`Page ${index + 1} of 3`);
          if (index < 2) { await page.getByRole("button", { name: "Next", exact: true }).click(); await settled(index === 0 ? 12 : 1, expectedAll.length); }
        }
        expect(new Set(seen).size).toBe(expectedAll.length);
        expect(seen).toEqual(expect.arrayContaining(lineup.map(entry => entry.name)));
        await page.getByRole("button", { name: "Previous", exact: true }).click();
        await settled(12, expectedAll.length);

        // Every category, then each subcategory inside it.
        const categoryGroup = page.getByRole("group", { name: "Filter templates by category" });
        for (const category of categoryList) {
          const expected = expectedAll.filter(item => item.categoryId === category.id);
          await categoryGroup.getByRole("button", { name: category.name, exact: true }).click();
          await settled(expected.length, expected.length);
          expect(await cardNames()).toEqual(expected.map(item => item.name));
          for (const label of await cards().locator(".template-category").allTextContents()) expect(label.startsWith(category.name)).toBe(true);
          const facets = expected.filter(item => item.subcategory).map(item => item.subcategory!);
          const subGroup = page.getByRole("group", { name: `Filter ${category.name} templates by type` });
          await expect.poll(() => subGroup.getByRole("button").allTextContents()).toEqual([`All ${category.name}`, ...facets.map(facet => facet.name)]);
          if (category.categoryKey === "beauty-wellness") await shot("category-beauty-wellness");
          for (const facet of facets) {
            await subGroup.getByRole("button", { name: facet.name, exact: true }).click();
            await settled(1, 1);
            expect(await cardNames()).toEqual(expected.filter(item => item.subcategory?.key === facet.key).map(item => item.name));
            expect(await subGroup.getByRole("button", { name: facet.name, exact: true }).getAttribute("aria-pressed")).toBe("true");
          }
          await subGroup.getByRole("button", { name: `All ${category.name}`, exact: true }).click();
          await settled(expected.length, expected.length);
          await noOverflow(`category ${category.categoryKey}`);
        }
        await categoryGroup.getByRole("button", { name: "All", exact: true }).click();
        await settled(12, expectedAll.length);

        // Search across the whole catalog, beyond the loaded page.
        const search = page.getByRole("searchbox", { name: "Search templates" });
        for (const [text, names] of [["salon", ["Studio Glow"]], ["Harbor", ["Harbor House"]], ["rsvp", ["Celebrate"]], ["workflow", ["Vector"]]] as const) {
          await search.fill(text);
          // Consecutive single-result searches share a count, so wait for the new result itself.
          await expect.poll(cardNames, { timeout: 15_000 }).toEqual(names);
          await settled(names.length, names.length);
        }
        await search.fill("no design has this phrase");
        await page.getByText("No designs match your search.").waitFor();
        await page.getByRole("button", { name: "Clear search" }).click();
        await settled(12, expectedAll.length);

        // Preview dialog with all three preview images.
        await page.getByRole("button", { name: "Preview Vector", exact: true }).click();
        const dialog = page.getByRole("dialog");
        for (const size of ["Desktop", "Tablet", "Mobile"]) {
          await dialog.getByRole("button", { name: size, exact: true }).click();
          await dialog.locator(".template-preview-stage .template-image-shell.loaded").waitFor();
          expect(await dialog.locator(".template-detail-image").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
          if (size === "Desktop") { await shot("preview-dialog"); await noOverflow("preview dialog"); }
        }
        expect(await dialog.locator(".template-detail-sidebar li code").allTextContents()).toEqual(["/", "/workflows", "/builder", "/about", "/contact"]);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });

        // Selecting a card opens that template's workflow (exact key, no generation).
        if (width === 1440) {
          await categoryGroup.getByRole("button", { name: "Beauty & Wellness", exact: true }).click();
          await settled(2, 2);
          const card = cards().filter({ has: page.getByRole("heading", { name: "Lumen Spa", exact: true }) });
          await card.getByRole("button", { name: "Use template" }).click();
          await page.getByTitle("Generated website preview").waitFor();
          await expect.poll(() => page.frameLocator("iframe").locator("h1").getAttribute("data-template")).toBe("beauty-wellness-lumen-spa");
          expect(calls.filter(call => call.method === "instantiateTemplate").map(call => call.args[0])).toEqual(["beauty-wellness-lumen-spa"]);
          expect(calls.some(call => call.method === "generate" || call.method === "edit")).toBe(false);
          await shot("selected-template-editor");
        }
        checks.push({ width, pages: 3, categories: categoryList.length, searches: 4, previewDialog: "PASS" });
        await context.close();
      }
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
      expect(previewsServed.size).toBeGreaterThanOrEqual(expectedAll.length);
      expect(queries.every(query => !/limit=(?!12\b)/.test(query))).toBe(true);
    } finally {
      await writeFile(join(output, "gallery-report.json"), JSON.stringify({ checks, errors, external, previewsServed: previewsServed.size, queries: queries.length, calls: calls.map(call => call.method) }, null, 2));
      await browser.close();
      await new Promise(done => server.close(done));
    }
  }, 30 * 60_000);
});
