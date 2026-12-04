import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile, cp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, type Page } from "playwright";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { TemplatePublisher } from "../src/templates/publishing/template-publisher.js";
import { TrustedInternalTemplateBuildRunner } from "../src/templates/publishing/template-build.js";
import { PlaywrightTemplateBrowserQA } from "../src/templates/publishing/template-browser-qa.js";
import { loadTemplateManifest } from "../src/templates/publishing/template-manifest.js";
import { validateTemplateSource } from "../src/templates/publishing/template-source.js";
import { packageTemplateSource } from "../src/templates/publishing/template-package.js";
import { extractTemplateZip } from "../src/templates/application/safe-template-zip.js";
import { assertTemplatePath } from "../src/templates/domain/template-assets.js";
import { TemplateInstantiationService } from "../src/templates/application/template-instantiation-service.js";
import { createLocalSitesProduct } from "../src/sites/generation/create-local-sites-product.js";
import { InMemorySiteProjectRepository } from "../src/persistence/in-memory-repositories.js";
import { MockAgentProvider } from "../src/agents/mock-agent-provider.js";
import { AgentProviderRegistry } from "../src/agents/registry/agent-provider-registry.js";
import { SiteSourceSnapshotService, type SiteSourceSnapshot } from "../src/sites/generation/source-snapshot.js";
import { ArtifactMediaStore } from "../src/sites/assets/media-store.js";
import { ingestUserImage, userAssetsManifest } from "../src/sites/assets/user-asset-ingestion.js";
import { readPromptHistory } from "../src/sites/history/prompt-history.js";
import type { SiteVersionRepository } from "../src/persistence/repositories.js";
import type { SiteVersionCommitter } from "../src/persistence/version-committer.js";
import type { SiteVersion } from "../src/sites/domain/entities.js";
import type { SiteId, UserId, VersionId } from "../src/shared/types.js";
import type { SiteTemplate } from "../src/templates/domain/site-template.js";

const keys = ["restaurant-maison", "healthcare-brightside-dental"];
const viewports = [1440, 768, 390];
const owner = "phase3c-user-A" as UserId, stranger = "phase3c-user-B" as UserId;
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
type Patch = { path: string; find: string; replace: string; mode: "unique" | "all" };
type Evidence = Record<string, unknown>;
const fatal = () => { throw new Error("Forbidden registration/storage/publication/credit side effect"); };

// Matches the production current+previous retention contract; no historical-version loophole.
class CurrentPair implements SiteVersionRepository {
  readonly rows = new Map<SiteId, SiteVersion[]>();
  getById(id: VersionId) { return Promise.resolve([...this.rows.values()].flat().find(row => row.id === id)); }
  save(row: SiteVersion) { this.rows.set(row.siteId, [...(this.rows.get(row.siteId) ?? []), row].slice(-2)); return Promise.resolve(); }
  listBySite(id: SiteId) { return Promise.resolve({ items: this.rows.get(id)?.slice(-1) ?? [] }); }
}

async function identities(directory: string) {
  const source = await validateTemplateSource(directory);
  return Object.fromEntries(await Promise.all(source.packageFiles.map(async file => [file, sha(await readFile(join(directory, file)))] as const)));
}
function snapshotHashes(snapshot: SiteSourceSnapshot) { return Object.fromEntries(snapshot.manifest.files.map(file => [file.path, file.sha256])); }

async function verifyMaisonNumerals(page: Page) {
  const numerals = page.locator(".space__index");
  expect(await numerals.allTextContents()).toEqual([expect.stringMatching(/01/), expect.stringMatching(/02/)]);
  for (const numeral of await numerals.all()) {
    expect(await numeral.getAttribute("aria-hidden")).toBe("true");
    expect(await numeral.getAttribute("tabindex")).toBeNull();
    expect(await numeral.locator("a,button,input,[tabindex]").count()).toBe(0);
  }
  const session = await page.context().newCDPSession(page);
  const exposedNames = async () => (await session.send("Accessibility.getFullAXTree")).nodes.filter(node => !node.ignored).map(node => node.name?.value as string ?? "");
  const before = await exposedNames();
  for (const text of ["The Salon", "The Chef's Counter", "Up to 18 seated", "Up to 8 seated", "From $2,800 minimum spend", "From $1,600 minimum spend",
    "A long candlelit table beneath the arched windows, with its own entrance and sommelier.", "Eight stools at the pass, with courses served and explained by the chefs who cook them."])
    expect(before.map(name => name.replace(/\s+/g, " ").trim().toLowerCase())).toContain(text.toLowerCase());
  expect(before).not.toContain("01"); expect(before).not.toContain("02");
  expect(await page.locator('select[name="space"] option').allTextContents()).toEqual(expect.arrayContaining(["The Salon", "The Chef's Counter"]));
  // Browser-only removal proves the decorative sequence adds no accessible
  // information. Source, package bytes and approved screenshots stay intact.
  await numerals.evaluateAll(nodes => nodes.forEach(node => node.remove()));
  expect(await exposedNames()).toEqual(before);
  await session.detach();
  return { selector: ".space__index", count: 2, equivalentInformation: "Room names, capacities, descriptions, spend and form choices remain available", hiddenFromAccessibilityTree: true, removalChangesAccessibleInformation: false, disposition: "WCAG 1.4.3 pure-decoration exception; see docs/pilot-template-reliability.md" };
}

async function browserAudit(url: string, routes: readonly string[], binaryPaths: readonly string[], root: string, phase: string) {
  const browser = await chromium.launch({ headless: true });
  const evidence: Evidence[] = [];
  try {
    for (const width of viewports) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
      const errors: string[] = [], failures: string[] = [], external: string[] = [];
      await context.route("**/*", route => {
        const value = route.request().url();
        if (value.startsWith(new URL(url).origin) || value.startsWith("data:")) return route.continue();
        external.push(value); return route.abort();
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
      for (const route of routes) {
        await page.goto(url + route, { waitUntil: "networkidle" });
        await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => { image.loading = "eager"; return image.decode(); })); });
        expect(await page.locator("main").count()).toBe(1);
        expect(await page.locator("h1").count()).toBe(1);
        const findings = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          missingAlt: document.querySelectorAll("img:not([alt])").length,
          unnamedButtons: [...document.querySelectorAll("button")].filter(node => node.getClientRects().length && !node.textContent?.trim() && !node.getAttribute("aria-label") && !node.getAttribute("aria-labelledby")).length,
          unlabelledInputs: [...document.querySelectorAll<HTMLInputElement>("input:not([type=hidden]),select,textarea")].filter(node => node.getClientRects().length && !node.labels?.length && !node.getAttribute("aria-label") && !node.getAttribute("aria-labelledby")).length,
          motion: document.getAnimations().filter(animation => animation.playState === "running" && Number(animation.effect?.getComputedTiming().duration) > 1).length,
          navigation: performance.getEntriesByType("navigation").map(entry => ({ duration: entry.duration, domContentLoaded: (entry as PerformanceNavigationTiming).domContentLoadedEventEnd })),
        }));
        expect(findings.overflow, `${phase} ${route} ${width}: overflow`).toBe(false);
        expect(findings.missingAlt).toBe(0); expect(findings.unnamedButtons).toBe(0); expect(findings.unlabelledInputs).toBe(0);
        expect(findings.motion, `${route}: reduced motion`).toBe(0);
        // Optional installed tool only; no package installation or remote script loading.
        let accessibility: unknown;
        const axePath = resolve("../getchatly-frontend-new/node_modules/axe-core/axe.min.js");
        try {
          await readFile(axePath);
          await page.addScriptTag({ path: axePath });
          accessibility = await page.evaluate(async () => {
            const tool = (window as unknown as { axe: { run: (options: { runOnly: { type: string; values: string[] } }) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }> } }).axe;
            const result = await tool.run({ runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } });
            return result.violations.map(row => ({ id: row.id, impact: row.impact, targets: row.nodes.map(node => node.target) }));
          });
        } catch (error) {
          if ((error as { code?: string }).code !== "ENOENT") throw error;
          accessibility = "axe-core not installed; semantic/CDP checks only";
        }
        await page.screenshot({ path: join(root, `${phase}-${width}-${route.replaceAll("/", "_") || "home"}.png`), fullPage: true });
        const numeralDisposition = route === "/private-dining" ? await verifyMaisonNumerals(page) : undefined;
        evidence.push({ width, route, ...findings, accessibility, ...(numeralDisposition ? { numeralDisposition } : {}) });
      }
      if (width === 1440) {
        const decoding = await page.evaluate(async paths => {
          const results = [];
          for (const [index, path] of paths.entries()) {
            if (path.endsWith(".woff2")) {
              const face = await new FontFace(`IntegrationFont${index}`, `url('${path}')`).load(); results.push({ path, decoded: face.status === "loaded" });
            } else {
              const image = new Image(); image.src = path; await image.decode(); results.push({ path, decoded: image.naturalWidth > 0 });
            }
          }
          return results;
        }, binaryPaths.map(path => path.replace(/^public/, "")));
        expect(decoding.every(row => row.decoded)).toBe(true);
        const session = await context.newCDPSession(page);
        const tree = await session.send("Accessibility.getFullAXTree");
        evidence.push({ binaryDecoding: decoding, accessibilityNodes: tree.nodes.length });
      }
      expect(errors, `${phase}: console`).toEqual([]); expect(failures, `${phase}: assets`).toEqual([]); expect(external, `${phase}: external requests`).toEqual([]);
      await context.close();
    }
    return evidence;
  } finally { await browser.close(); }
}

async function interactions(page: Page, url: string, restaurant: boolean) {
  await page.goto(url + (restaurant ? "/menus" : "/treatments"), { waitUntil: "networkidle" });
  const tabs = page.getByRole("tab");
  if (await tabs.count() > 1) { await tabs.last().click(); expect(await tabs.last().getAttribute("aria-selected")).toBe("true"); }
  // Open and close mobile navigation using keyboard, then follow a real route.
  await page.setViewportSize({ width: 390, height: 1000 });
  const menu = page.getByRole("button", { name: /Open menu|Menu/i }).filter({ visible: true }).first();
  await menu.click(); await page.getByRole("dialog", { name: "Site menu" }).waitFor();
  await page.keyboard.press("Escape"); expect(await page.getByRole("dialog", { name: "Site menu" }).count()).toBe(0);
  await page.goto(url + (restaurant ? "/reservations" : "/book"), { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Continue", exact: false }).click();
  expect(await page.locator('[aria-invalid="true"]').count()).toBeGreaterThan(0);
  for (let step = 0; step < 5; step++) {
    const inputs = page.locator("input:visible");
    for (const input of await inputs.all()) {
      const type = await input.getAttribute("type"), name = await input.getAttribute("name");
      if (type === "date") { const day = new Date(); day.setDate(day.getDate() + 7); while (day.getDay() !== 4) day.setDate(day.getDate() + 1); await input.fill(day.toISOString().slice(0, 10)); }
      else if (type !== "radio" && type !== "checkbox") await input.fill(type === "email" ? "phase3c@example.test" : type === "tel" || name === "phone" ? "+15550149999" : "PhaseThree Test");
    }
    const groups = await page.locator('input[type="radio"]').evaluateAll(nodes => [...new Set(nodes.map(node => node.getAttribute("name")))]);
    for (const group of groups) await page.locator(`input[type="radio"][name="${group}"]`).first().check({ force: true });
    for (const checkbox of await page.locator('input[type="checkbox"]').all()) if (await checkbox.isVisible()) await checkbox.check({ force: true });
    const submit = page.getByRole("button", { name: "Send request", exact: false });
    if (await submit.count()) { await submit.click(); break; }
    await page.getByRole("button", { name: "Continue", exact: false }).click();
  }
  expect(await page.getByRole("heading", { name: /Request (received|sent)|Thank you/i }).count()).toBeGreaterThan(0);
}

describe.each(keys)("Phase 3C isolated pilot %s", key => {
  it("packages, instantiates, edits and restores with immutable draft bytes and provenance", async () => {
    const parent = resolve(process.env.SITES_PHASE3C_OUTPUT ?? join(tmpdir(), "sites-pilot-integration"));
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(join(parent, key + "-"));
    const directory = resolve("template-drafts", key);
    const original = await identities(directory);
    const report: Evidence = { key, root, original, mocked: ["catalog eligibility", "repositories", "AI patches"], billing: "No billing service configured", live: ["local npm builds", "loopback previews", "Chromium"] };
    const environments = new Set<string>();
    let product: ReturnType<typeof createLocalSitesProduct> | undefined;
    try {
      const manifest = await loadTemplateManifest(directory), source = await validateTemplateSource(directory);
      expect(manifest.status).toBe("draft"); expect(manifest.routes).toHaveLength(6);
      const archive = await packageTemplateSource(source);
      expect(archive.sha256).toBe(sha(archive.bytes));
      expect((await packageTemplateSource(source)).sha256).toBe(archive.sha256);
      const entries = unzipSync(archive.bytes);
      expect(Object.keys(entries).sort()).toEqual(Object.keys(original).sort());
      for (const [file, bytes] of Object.entries(entries)) expect(sha(bytes), file).toBe(original[file]);
      await writeFile(join(root, "template.zip"), archive.bytes);
      const assets = JSON.parse(await readFile(join(directory, "template-assets.json"), "utf8")) as { assets: { path: string; license: string; redistributionAllowed: boolean }[] };
      for (const asset of assets.assets) { expect(asset.redistributionAllowed).toBe(true); expect(original[asset.license]).toBeDefined(); }
      const binary = Object.keys(original).filter(path => /\.(woff2|webp)$/.test(path));
      report.assets = { zipSha256: archive.sha256, files: archive.entries.length, fonts: binary.filter(path => path.endsWith("woff2")).length, images: binary.filter(path => path.endsWith("webp")).length };
      const writes = vi.fn(fatal);
      const realQA = new PlaywrightTemplateBrowserQA();
      const publisher = new TemplatePublisher({ findTemplateVersion: writes, createTemplateVersion: writes },
        { findCategoryByKey: async () => ({ id: "fixture-category", categoryKey: manifest.categoryKey, name: "Fixture", description: "", status: "active", sortOrder: 1, createdAt: new Date(), updatedAt: new Date() }) },
        { uploadObject: writes, objectExists: writes, deleteObject: writes } as never, { invalidateTemplateCatalogCache: writes },
        new TrustedInternalTemplateBuildRunner(), console, { run: async input => { const result = await realQA.run(input); await cp(input.previewDirectory, join(root, "publication-previews"), { recursive: true }); return result; } });
      report.dryRun = await publisher.publish({ directory, dryRun: true });
      expect(writes).not.toHaveBeenCalled();

      let patches: Patch[] = [];
      const calls: string[] = [];
      const provider = new MockAgentProvider({ customResponse: request => {
        calls.push(request.messages.map(message => message.content).join("\n"));
        return { id: "phase3c-offline", model: request.model, message: { role: "assistant", content: JSON.stringify({ patches }) }, toolCalls: [], usage: { inputTokens: 100, outputTokens: 100 }, latencyMs: 0, finishReason: "stop" };
      } });
      const registry = new AgentProviderRegistry(); registry.register(provider);
      const projects = new InMemorySiteProjectRepository(), versions = new CurrentPair();
      const committer: SiteVersionCommitter = { commit: async (project, draft) => {
        const current = versions.rows.get(project.id)?.at(-1);
        if (current?.id !== project.latestVersionId) throw new Error("Stale candidate");
        const saved = { ...draft, versionNumber: (current?.versionNumber ?? 0) + 1 };
        await versions.save(saved); await projects.save({ ...project, latestVersionId: saved.id, status: "ACTIVE", updatedAt: new Date() }); return saved;
      } };
      product = createLocalSitesProduct({ executionRoot: join(root, "execution"), artifactRoot: join(root, "artifacts"), keepWorkspace: true, projects, versions, versionCommitter: committer, agentRegistry: registry, orchestrationAgent: provider });
      const api = product;
      // Eligibility is mocked only; no catalog record/manifest is registered or activated.
      const record = { id: `fixture-${key}`, templateKey: key, version: manifest.version, name: manifest.name, description: manifest.description, categoryId: "fixture-category", tags: manifest.tags, routes: manifest.routes,
        status: "active", sourceObject: "memory://pilot.zip", sourceSha256: archive.sha256, previews: {}, createdAt: new Date(), updatedAt: new Date() } as SiteTemplate;
      const catalog = { findLatestActiveTemplate: async () => record, findTemplateVersion: async () => record };
      const service = new TemplateInstantiationService({ templates: catalog as never, source: { readObject: async () => archive.bytes }, execution: api.execution, artifacts: api.artifacts, projects, versions: committer, browserQA: api.browserQA, cleanupSite: fatal });
      const created = await service.instantiate({ ownerId: owner, templateKey: key }); environments.add(created.environmentId);
      const snapshots = new SiteSourceSnapshotService(api.artifacts);
      const baselineVersion = (await versions.getById(created.versionId))!;
      const baseline = await snapshots.verify(baselineVersion.sourceArtifactRef);
      for (const file of baseline.manifest.files) expect(file.sha256, file.path).toBe(original[file.path]);
      for (const file of binary) expect(snapshotHashes(baseline)[file], file).toBe(original[file]);
      expect([baseline.manifest.templateId, baseline.manifest.templateVersion]).toEqual([key, 1]);
      expect(await projects.getOwnedById(created.projectId, stranger)).toBeUndefined();
      expect((await projects.listByOwner(stranger)).items).toEqual([]);
      report.baselineBrowser = await browserAudit(created.preview.url, manifest.routes.map(route => route.path), binary, root, "baseline");
      const browser = await chromium.launch({ headless: true });
      try { const page = await browser.newPage(); await page.route("**/*", route => route.request().url().startsWith(new URL(created.preview.url).origin) ? route.continue() : route.abort()); await interactions(page, created.preview.url, key.startsWith("restaurant")); report.interactions = "PASS"; } finally { await browser.close(); }

      const restaurant = key.startsWith("restaurant");
      const existingImage = binary.find(path => path.includes(restaurant ? "dining-room-1600" : "treatment-room-1200"))!;
      const upload = await ingestUserImage(new ArtifactMediaStore(api.artifacts), { originalName: "licensed-pilot-hero.webp", mimeType: "image/webp", bytes: await readFile(join(directory, existingImage)) });
      const name = restaurant ? "Maison Sorrel" : "Brightside Dental";
      const home = "src/pages/HomePage.jsx";
      const renamed = restaurant ? "PhaseThree Dining" : "PhaseThree Dental";
      const renamePatches: Patch[] = baseline.manifest.files.filter(file => (file.path === "index.html" || /^src\/.+\.[jt]sx?$/.test(file.path)) && baseline.files[file.path]!.includes(name))
        .map(file => ({ path: file.path, find: name, replace: renamed, mode: "all" }));
      renamePatches.push(...(restaurant ? [
        { path: "src/components/SiteLayout.jsx", find: "<span>Maison</span> <em>Sorrel</em>", replace: "<span>PhaseThree</span> <em>Dining</em>", mode: "all" as const },
        { path: home, find: "Maison <em>Sorrel</em>", replace: "PhaseThree <em>Dining</em>", mode: "unique" as const },
      ] : [{ path: "src/components/Logo.jsx", find: "Brightside <span>Dental</span>", replace: "PhaseThree <span>Dental</span>", mode: "unique" as const }]));
      expect(renamePatches.length).toBeLessThanOrEqual(8);
      const heroImage = restaurant ? "/images/maison-hero-1920.webp" : "/images/hero-reception-1000.webp";
      const narrow = restaurant ? "/images/maison-hero-900.webp" : "/images/hero-reception-600.webp";
      const treatmentSource = baseline.files["src/data/treatments.js"];
      const friendlyTreatments = treatmentSource?.replace(/summary: "([^"]+)"/g, (_match, summary: string) => `summary: "Friendly visit information: ${summary}"`);
      if (!restaurant) expect(treatmentSource?.match(/summary: "/g)).toHaveLength(14);
      const caseData: { id: string; instruction: string; patches: Patch[]; route: string; text?: string; asset?: boolean }[] = [
        { id: "rename", instruction: `Rename "${name}" to "${renamed}" throughout the website. Update the header wordmark and homepage identity. Preserve the template typography, routes, layout and all contact details.`, route: "/", text: renamed, patches: renamePatches },
        { id: "palette", instruction: `Change only the ${restaurant ? "champagne" : "coral CTA"} accent color from ${restaurant ? "#c8a96a" : "#bf4526"} to ${restaurant ? "#d2b678" : "#a53b20"} in src/styles/tokens.css. Preserve typography and the existing design.`, route: "/", patches: [{ path: "src/styles/tokens.css", find: restaurant ? "#c8a96a" : "#bf4526", replace: restaurant ? "#d2b678" : "#a53b20", mode: "unique" }] },
        { id: "hero", instruction: `Replace the homepage hero image with the attached licensed local image at ${upload.managedPath}, including its responsive narrow image. Preserve all other images, fonts and components.`, route: "/", asset: true, patches: [
          { path: "src/data/images.js", find: heroImage, replace: upload.managedPath, mode: "unique" }, { path: "src/data/images.js", find: narrow, replace: upload.managedPath, mode: "unique" },
        ] },
        { id: "section", instruction: "Add a new homepage section named Phase3C community note with the text Locally rooted and thoughtfully designed. Insert it after the hero. Preserve all existing sections, routing, components, fonts and assets.", route: "/", text: "Phase3C community note", patches: [{ path: home, find: "</section>", replace: '</section>\n<section className="section" aria-labelledby="phase3c-note"><h2 id="phase3c-note">Phase3C community note</h2><p>Locally rooted and thoughtfully designed.</p></section>', mode: "unique" }] },
        { id: "content", instruction: restaurant ? "Change only the Oyster course description to A seasonal oyster prepared for the Phase3C tasting menu. Preserve all other menu items, prices, components and design." : "In src/data/treatments.js, change only the Check-up and exam summary to Phase3C preventive assessment. Preserve prices, other treatments and the original design.", route: restaurant ? "/menus" : "/treatments", text: restaurant ? "A seasonal oyster prepared for the Phase3C tasting menu." : "Phase3C preventive assessment.", patches: [{ path: restaurant ? "src/data/menu.js" : "src/data/treatments.js", find: restaurant ? "Opened to order and dressed with pressed cucumber, a sharp sorrel ice and a few drops of smoked oil." : "A full look at your teeth, gums and mouth, with X-rays when they are due.", replace: restaurant ? "A seasonal oyster prepared for the Phase3C tasting menu." : "Phase3C preventive assessment.", mode: "unique" }] },
      ];
      if (!restaurant) caseData[4] = { id: "content", instruction: "Update the treatment descriptions to sound more friendly. Preserve prices, routing, other content and the original design.", route: "/treatments", text: "Friendly visit information:", patches: [{ path: "src/data/treatments.js", find: treatmentSource!, replace: friendlyTreatments!, mode: "unique" }] };
      // Make a unique first-section anchor rather than matching every closing tag.
      const heroEnd = baseline.files[home]!.indexOf("</section>");
      const firstSection = baseline.files[home]!.slice(heroEnd - 100, heroEnd + 10);
      caseData[3]!.patches[0]!.find = firstSection;
      caseData[3]!.patches[0]!.replace = firstSection + caseData[3]!.patches[0]!.replace.slice(10);
      report.edits = [];
      for (const testCase of caseData) {
        const current = (await projects.getById(created.projectId))!;
        const beforeVersion = (await versions.getById(current.latestVersionId!))!;
        patches = testCase.patches;
        const beforeCalls = calls.length;
        // Exercise built-in edit QA on the rename; every edit also gets the
        // local browser checks below. Instantiation checks all six routes.
        const edited = await api.pipeline.edit({ userId: owner, siteId: created.projectId, instruction: testCase.instruction, agentProvider: provider.id, browserQAEnabled: testCase.id === "rename", retainPreview: true,
          ...(testCase.asset ? { assetManifest: userAssetsManifest([upload]) } : {}) });
        environments.add(edited.preview.environmentId);
        expect(calls.length - beforeCalls, testCase.id).toBe(1);
        const version = (await versions.getById(edited.newVersionId))!;
        const changed = await snapshots.verify(version.sourceArtifactRef);
        expect([version.templateId, version.templateVersion]).toEqual([key, 1]);
        const allowed = new Set(patches.map(patch => patch.path));
        for (const file of baseline.manifest.files) if (!allowed.has(file.path)) expect(snapshotHashes(changed)[file.path], `${testCase.id}: ${file.path}`).toBe(file.sha256);
        for (const file of binary) expect(snapshotHashes(changed)[file]).toBe(original[file]);
        for (const patch of patches) expect(changed.files[patch.path]).toContain(patch.replace);
        expect(Object.keys(changed.files)).toEqual(expect.arrayContaining(Object.keys(baseline.files)));
        if (testCase.asset) expect(snapshotHashes(changed)[`public${upload.managedPath}`]).toBe(sha(await readFile(join(directory, existingImage))));
        const browser = await chromium.launch({ headless: true });
        try {
          const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
          const errors: string[] = [];
          page.on("pageerror", error => errors.push(error.message));
          page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
          page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
          await page.route("**/*", route => route.request().url().startsWith(new URL(edited.preview.url!).origin) ? route.continue() : route.abort());
          await page.goto(edited.preview.url! + testCase.route, { waitUntil: "networkidle" });
          await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => { image.loading = "eager"; return image.decode(); })); });
          if (testCase.text) expect((await page.locator("body").textContent())?.replace(/\s+/g, " ")).toContain(testCase.text);
          if (testCase.asset) expect(await page.locator(`img[src="${upload.managedPath}"]`).count()).toBeGreaterThan(0);
          await page.screenshot({ path: join(root, `edit-${testCase.id}.png`), fullPage: true });
          expect(errors, testCase.id).toEqual([]);
        } finally { await browser.close(); }
        const count = (await api.jobs.listBySite(created.projectId)).items.length;
        const restored = await api.pipeline.rollbackToPreviousVersion({ siteId: created.projectId, ownerId: owner, expectedVersionId: edited.newVersionId });
        expect(restored.restoredFromVersionId).toBe(beforeVersion.id);
        expect(snapshotHashes(await snapshots.verify(restored.version.sourceArtifactRef))).toEqual(snapshotHashes(baseline));
        expect(restored.version.versionNumber).toBe(version.versionNumber + 1);
        expect((await api.jobs.listBySite(created.projectId)).items).toHaveLength(count);
        (report.edits as Evidence[]).push({ id: testCase.id, build: edited.build.success, editVersion: version.versionNumber, restoredVersion: restored.version.versionNumber, integrity: "PASS" });
        await api.execution.destroyEnvironment(edited.preview.environmentId); environments.delete(edited.preview.environmentId);
      }
      const current = (await projects.getById(created.projectId))!;
      const retained = await readPromptHistory(api.jobs.history, current, owner);
      expect(retained.history.filter(entry => entry.operation === "EDIT").map(entry => entry.prompt)).toEqual(caseData.map(row => row.instruction));
      await expect(api.pipeline.edit({ userId: stranger, siteId: created.projectId, instruction: "Rename this business", agentProvider: provider.id })).rejects.toMatchObject({ code: "VERSION_NOT_FOUND" });
      await expect(api.pipeline.rollbackToPreviousVersion({ ownerId: stranger, siteId: created.projectId, expectedVersionId: current.latestVersionId! })).rejects.toMatchObject({ code: "SITE_NOT_FOUND" });
      expect((await readPromptHistory(api.jobs.history, current, owner)).history.map(row => row.prompt)).toEqual(retained.history.map(row => row.prompt));
      patches = [{ path: "site-template.json", find: key, replace: "unauthorized", mode: "all" }];
      await expect(api.pipeline.edit({ userId: owner, siteId: created.projectId, instruction: "Overwrite the template provenance key in site-template.json", agentProvider: provider.id })).rejects.toBeDefined();
      expect((await projects.getById(created.projectId))?.latestVersionId).toBe(current.latestVersionId);
      const restored = await api.pipeline.restoreVersion(current.latestVersionId!); environments.add(restored.environmentId);
      const preview = await api.execution.startPreview(restored.environmentId, { port: 0 });
      report.restoredBrowser = await browserAudit(preview.url!, manifest.routes.map(route => route.path), binary, root, "restored");
      const after = await snapshots.capture(api.execution, restored.environmentId, `phase3c/${key}/restored.json`, { technicalProfileId: baseline.manifest.technicalProfileId, templateId: key, templateVersion: 1 });
      expect(snapshotHashes(after)).toEqual(snapshotHashes(baseline));
      const corrupt = new TemplateInstantiationService({ templates: catalog as never, source: { readObject: async () => strToU8("corrupt archive") }, execution: api.execution, artifacts: api.artifacts, projects, versions: committer, browserQA: api.browserQA, cleanupSite: fatal });
      await expect(corrupt.instantiate({ ownerId: owner, templateKey: key })).rejects.toMatchObject({ code: "TEMPLATE_SOURCE_INTEGRITY_FAILED" });
      for (const path of ["../escape.txt", "/absolute.txt", "public/../../escape.webp", "public/a:stream", "public/CON.webp"]) {
        expect(() => assertTemplatePath(path)).toThrow();
        await expect(extractTemplateZip(zipSync({ [path]: strToU8("escape") }), join(root, "malicious-zip"))).rejects.toBeDefined();
      }
      expect((await packageTemplateSource(await validateTemplateSource(directory))).sha256).toBe(archive.sha256);
      report.result = "PASS"; report.history = retained; report.security = "PASS";
    } catch (error) { report.result = "FAIL"; report.error = error instanceof Error ? error.stack : String(error); report.errorMetadata = (error as { metadata?: unknown }).metadata; throw error; }
    finally {
      for (const id of environments) await product?.execution.destroyEnvironment(id);
      const after = await identities(directory); report.originalUnchanged = JSON.stringify(after) === JSON.stringify(original);
      await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2));
      expect(after).toEqual(original);
      console.info(`Phase3C evidence: ${root}`);
    }
  }, 1_200_000);
});
