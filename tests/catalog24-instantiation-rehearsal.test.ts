/**
 * Opt-in end-to-end rehearsal for every approved template, using the artifacts
 * written by tests/catalog24-publication-rehearsal.test.ts:
 *   select -> instantiate (SHA-verified ZIP, real npm ci/build, real preview and QA)
 *   -> open the live website at 1440/768/390 -> targeted edit (mock AI patch through
 *   the real edit pipeline) -> verify unrelated design/assets intact -> restore.
 * No MongoDB, GCS, billing, deployment or AI provider is used.
 *
 * CATALOG24_REHEARSAL_ROOT=<publication rehearsal root> [CATALOG24_KEYS=a,b]
 *   vitest run tests/catalog24-instantiation-rehearsal.test.ts --maxWorkers=1
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { loadApprovedCatalogLineup } from "../src/templates/application/approved-catalog-lineup.js";
import { TemplateInstantiationService } from "../src/templates/application/template-instantiation-service.js";
import { createLocalSitesProduct } from "../src/sites/generation/create-local-sites-product.js";
import { SiteSourceSnapshotService, type SiteSourceSnapshot } from "../src/sites/generation/source-snapshot.js";
import { InMemorySiteProjectRepository } from "../src/persistence/in-memory-repositories.js";
import { MockAgentProvider } from "../src/agents/mock-agent-provider.js";
import { AgentProviderRegistry } from "../src/agents/registry/agent-provider-registry.js";
import { readPromptHistory } from "../src/sites/history/prompt-history.js";
import type { SiteVersionRepository } from "../src/persistence/repositories.js";
import type { SiteVersionCommitter } from "../src/persistence/version-committer.js";
import type { SiteVersion } from "../src/sites/domain/entities.js";
import type { SiteId, UserId, VersionId } from "../src/shared/types.js";
import { loadRehearsalCatalog } from "./support/in-memory-template-catalog.js";

const root = process.env.CATALOG24_REHEARSAL_ROOT;
const ready = !!root && existsSync(join(root, "catalog-state.json"));
const catalogRoot = resolve("template-drafts/catalog-24");
const lineup = (await loadApprovedCatalogLineup(catalogRoot))!;
const selected = process.env.CATALOG24_KEYS?.split(",").map(key => key.trim()).filter(Boolean);
const keys = lineup.map(entry => entry.key).filter(key => !selected || selected.includes(key));
const widths = [1440, 768, 390] as const;
const owner = "phase4a-owner" as UserId, stranger = "phase4a-stranger" as UserId;
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const BINARY = /\.(woff2?|ttf|otf|svg|webp|avif|png|jpe?g|gif|ico)$/i;
const hashes = (snapshot: SiteSourceSnapshot) => Object.fromEntries(snapshot.manifest.files.map(file => [file.path, file.sha256]));
type Patch = { path: string; find: string; replace: string; mode: "unique" | "all" };

/** Production retention contract: current + previous version only. */
class CurrentPair implements SiteVersionRepository {
  readonly rows = new Map<SiteId, SiteVersion[]>();
  getById(id: VersionId) { return Promise.resolve([...this.rows.values()].flat().find(row => row.id === id)); }
  save(row: SiteVersion) { this.rows.set(row.siteId, [...(this.rows.get(row.siteId) ?? []), row].slice(-2)); return Promise.resolve(); }
  listBySite(id: SiteId) { return Promise.resolve({ items: this.rows.get(id)?.slice(-1) ?? [] }); }
}

interface PageAudit {
  readonly route: string; readonly width: number; readonly overflow: boolean; readonly mains: number; readonly h1s: number;
  readonly brokenImages: number; readonly images: number; readonly fonts: readonly string[]; readonly fontsLoaded: number;
  readonly h1Style: Record<string, string> | undefined; readonly bodyStyle: Record<string, string>; readonly h1Text: string;
}

async function audit(browser: Browser, origin: string, route: string, width: number, screenshot?: string): Promise<PageAudit & { errors: string[]; external: string[] }> {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
  const errors: string[] = [], external: string[] = [];
  await context.route("**/*", request => {
    const url = request.request().url();
    if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return request.continue();
    external.push(url); return request.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  try {
    await page.goto(origin + route, { waitUntil: "networkidle" });
    const result = await measure(page);
    if (screenshot) await page.screenshot({ path: screenshot, fullPage: false });
    return { route, width, ...result, errors, external };
  } finally { await context.close(); }
}

async function measure(page: Page): Promise<Omit<PageAudit, "route" | "width">> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const images = [...document.images];
    await Promise.all(images.map(image => { image.loading = "eager"; return image.decode().catch(() => undefined); }));
    const pick = (element: Element | null, names: string[]) => element ? Object.fromEntries(names.map(name => [name, getComputedStyle(element).getPropertyValue(name)])) : undefined;
    const h1 = document.querySelector("h1");
    const faces = [...document.fonts];
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      mains: document.querySelectorAll("main").length,
      h1s: document.querySelectorAll("h1").length,
      images: images.length,
      brokenImages: images.filter(image => image.complete && image.naturalWidth === 0 && !!image.currentSrc).length,
      fonts: [...new Set(faces.map(face => face.family.replace(/["']/g, "")))].sort(),
      fontsLoaded: faces.filter(face => face.status === "loaded").length,
      h1Style: pick(h1, ["font-family", "font-size", "font-weight", "color", "letter-spacing"]),
      bodyStyle: pick(document.body, ["font-family", "background-color", "color"])!,
      h1Text: (h1?.textContent ?? "").replace(/\s+/g, " ").trim(),
    };
  });
}

/** Text nodes inside the rendered H1, longest first, so the edit can target its source literal. */
async function headlineSegments(browser: Browser, origin: string, longestFirst = true): Promise<string[]> {
  const page = await browser.newPage();
  try {
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    const values = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector("h1")!, NodeFilter.SHOW_TEXT);
      const found: string[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent?.trim()) found.push(node.textContent.trim());
      return found;
    });
    return longestFirst ? values.filter(value => value.length >= 4).sort((left, right) => right.length - left.length) : values;
  } finally { await page.close(); }
}

describe.skipIf(!ready)("catalog24 instantiation, editing and restoration rehearsal", () => {
  let browser: Browser;
  const summary: Record<string, unknown>[] = [];
  beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
  afterAll(async () => {
    await browser?.close();
    if (root) await writeFile(join(process.env.CATALOG24_EVIDENCE_ROOT ?? root, `instantiation-summary${selected ? "-" + keys.join("_").slice(0, 80) : ""}.json`), JSON.stringify(summary, null, 2));
  });

  for (const key of keys) it(`${key}: select, instantiate, build, preview, edit and restore`, async () => {
    const evidence = join(resolve(process.env.CATALOG24_EVIDENCE_ROOT ?? join(root!, "instantiation")), key);
    await mkdir(evidence, { recursive: true });
    const report: Record<string, unknown> = { key, evidence, mocked: ["MongoDB/GCS (rehearsal storage)", "AI patch content"], live: ["npm ci/build", "vite preview", "Chromium", "edit pipeline", "snapshots"] };
    const catalog = await loadRehearsalCatalog(resolve(root!));
    const record = (await catalog.templates.findLatestActiveTemplate(key))!;
    const environments = new Set<string>();
    let product: ReturnType<typeof createLocalSitesProduct> | undefined;
    try {
      const manifest = JSON.parse(await readFile(join(catalogRoot, key, "site-template.json"), "utf8")) as { version: number; routes: { path: string }[] };
      expect(record).toMatchObject({ status: "active", version: manifest.version });
      const archive = (await catalog.storage.readObject(record.sourceObject!))!;
      expect(sha(archive)).toBe(record.sourceSha256);

      let patches: Patch[] = [];
      const provider = new MockAgentProvider({ customResponse: request => ({ id: "phase4a-offline", model: request.model, message: { role: "assistant", content: JSON.stringify({ patches }) }, toolCalls: [], usage: { inputTokens: 100, outputTokens: 100 }, latencyMs: 0, finishReason: "stop" }) });
      const registry = new AgentProviderRegistry(); registry.register(provider);
      const projects = new InMemorySiteProjectRepository(), versions = new CurrentPair();
      const committer: SiteVersionCommitter = { commit: async (project, draft) => {
        const current = versions.rows.get(project.id)?.at(-1);
        if (current?.id !== project.latestVersionId) throw new Error("Stale candidate");
        const saved = { ...draft, versionNumber: (current?.versionNumber ?? 0) + 1 };
        await versions.save(saved); await projects.save({ ...project, latestVersionId: saved.id, status: "ACTIVE", updatedAt: new Date() }); return saved;
      } };
      product = createLocalSitesProduct({ executionRoot: join(evidence, "execution"), artifactRoot: join(evidence, "artifacts"), keepWorkspace: true, projects, versions, versionCommitter: committer, agentRegistry: registry, orchestrationAgent: provider });
      const api = product;
      const service = new TemplateInstantiationService({ templates: catalog.templates, source: catalog.storage, execution: api.execution, artifacts: api.artifacts, projects, versions: committer, browserQA: api.browserQA, cleanupSite: async () => { throw new Error("cleanup must not run on success"); } });

      // 1-5: select (unversioned = newest active), instantiate, extract/validate, build, open preview.
      let started = Date.now();
      const created = await service.instantiate({ ownerId: owner, templateKey: key });
      environments.add(created.environmentId);
      report.instantiateMs = Date.now() - started;
      const snapshots = new SiteSourceSnapshotService(api.artifacts);
      const baselineVersion = (await versions.getById(created.versionId))!;
      const baseline = await snapshots.verify(baselineVersion.sourceArtifactRef);
      expect([baseline.manifest.templateId, baseline.manifest.templateVersion]).toEqual([key, manifest.version]);
      const packageHashes = Object.fromEntries(await Promise.all(baseline.manifest.files.map(async file => [file.path, sha(await readFile(join(catalogRoot, key, ...file.path.split("/"))))] as const)));
      expect(hashes(baseline)).toEqual(packageHashes);
      const binary = Object.keys(packageHashes).filter(path => BINARY.test(path));
      expect(Object.keys(packageHashes)).toEqual(expect.arrayContaining(["template-assets.json"]));
      expect(binary.some(path => path.endsWith(".woff2"))).toBe(true);
      expect(await projects.getOwnedById(created.projectId, stranger)).toBeUndefined();

      const origin = created.preview.url.replace(/\/$/, "");
      const before: PageAudit[] = [];
      for (const width of widths) for (const route of manifest.routes.map(item => item.path)) {
        const result = await audit(browser, origin, route, width, route === "/" ? join(evidence, `baseline-${width}.png`) : undefined);
        expect(result.errors, `${route}@${width}`).toEqual([]);
        expect(result.external, `${route}@${width}`).toEqual([]);
        expect(result.overflow, `${route}@${width} overflow`).toBe(false);
        expect([result.mains, result.h1s], `${route}@${width} landmarks`).toEqual([1, 1]);
        expect(result.brokenImages, `${route}@${width} images`).toBe(0);
        expect(result.fontsLoaded, `${route}@${width} fonts`).toBeGreaterThan(0);
        before.push(result);
      }
      const home = before.find(item => item.route === "/" && item.width === 1440)!;

      // 6: targeted edit of the homepage headline only, through the real edit pipeline.
      const segments = await headlineSegments(browser, origin);
      const editable = Object.entries(baseline.files).filter(([path]) => path === "index.html" || /^src\/.+\.(jsx?|tsx?)$/.test(path));
      let target: { path: string; find: string } | undefined;
      for (const segment of segments) {
        const holders = editable.filter(([, content]) => content.split(segment).length === 2);
        const total = editable.reduce((count, [, content]) => count + content.split(segment).length - 1, 0);
        if (holders.length === 1 && total === 1) { target = { path: holders[0]![0], find: segment }; break; }
      }
      if (!target) {
        // Headline split across inline markup (e.g. a wordmark "Maison <em>Sorrel</em>"): match the
        // whole balanced fragment, in DOM order, including its closing inline tags.
        const ordered = await headlineSegments(browser, origin, false);
        const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(ordered.map(escape).join("(?:\\s|<[^>]*>|\\{[^}]*\\})*") + "(?:\\s*</[a-z]+>)*", "g");
        const all = editable.flatMap(([path, content]) => [...content.matchAll(pattern)].map(match => ({ path, find: match[0] })));
        // A shared wordmark can repeat the same words in the header; the H1 lives in the home page.
        const found = all.length > 1 ? all.filter(item => /(^|\/)home[^/]*$/i.test(item.path)) : all;
        if (found.length === 1 && editable.find(([path]) => path === found[0]!.path)![1].split(found[0]!.find).length === 2) target = found[0];
      }
      expect(target, `unique source literal for headline ${JSON.stringify(segments)}`).toBeDefined();
      const replacement = "Phase 4A headline check";
      patches = [{ path: target!.path, find: target!.find, replace: replacement, mode: "unique" }];
      if (process.env.CATALOG24_NATURAL_EDIT === "1") {
        // A complete answer to "change the homepage headline to X" makes the home view's <h1> read X,
        // which is what the editor's completion check requires (data-driven multi-part titles included).
        // The home view is a Home/Index file or a Home/HomePage component defined in another module.
        const component = /\bfunction Home(?:Page)?\s*\(|\b(?:const|let) Home(?:Page)?\s*=/;
        const home = editable.find(([path]) => /(?:^|\/)(?:Home|Index)(?:Page)?\.[jt]sx$/i.test(path)) ?? editable.find(([, content]) => component.test(content));
        const scope = (content: string) => {
          const start = Math.max(0, content.search(component));
          const next = content.slice(start + 1).search(/\bfunction (?!Home)[A-Z]|\b(?:const|let) (?!Home)[A-Z]\w*\s*=\s*\(/);
          return content.slice(start, next < 0 ? undefined : start + 1 + next);
        };
        const headings = home ? [...scope(home[1]).matchAll(/(<h1\b[^>]*>)([\s\S]*?)(<\/h1>)/g)] : [];
        if (home && headings.length === 1 && home[1].split(headings[0]![0]).length === 2) {
          const [whole, open, , close] = headings[0]!;
          patches = [{ path: home[0], find: whole, replace: `${open}${replacement}${close}`, mode: "unique" }];
          target = { path: home[0], find: whole };
        }
      }
      // CATALOG24_NATURAL_EDIT=1 sends an ordinary request that names no source file.
      const instruction = process.env.CATALOG24_NATURAL_EDIT === "1"
        ? `Change the homepage headline to "${replacement}". Keep everything else the same.`
        : `In ${target!.path}, change only the homepage headline "${segments.join(" ")}" to "${replacement}". Preserve fonts, colors, layout, images, routes and every other section.`;
      started = Date.now();
      const edited = await api.pipeline.edit({ userId: owner, siteId: created.projectId, instruction, agentProvider: provider.id, browserQAEnabled: true, retainPreview: true });
      environments.add(edited.preview.environmentId);
      report.editMs = Date.now() - started;
      const editedVersion = (await versions.getById(edited.newVersionId))!;
      const changed = await snapshots.verify(editedVersion.sourceArtifactRef);
      expect([editedVersion.templateId, editedVersion.templateVersion]).toEqual([key, manifest.version]);
      // 7: every unrelated file, including fonts, images, licenses and the asset sidecar, is byte-identical.
      for (const [path, hash] of Object.entries(hashes(baseline))) if (path !== target!.path) expect(hashes(changed)[path], path).toBe(hash);
      expect(changed.files[target!.path]).toContain(replacement);
      const editedOrigin = edited.preview.url!.replace(/\/$/, "");
      for (const width of widths) {
        const after = await audit(browser, editedOrigin, "/", width, join(evidence, `edited-${width}.png`));
        const original = before.find(item => item.route === "/" && item.width === width)!;
        expect(after.errors).toEqual([]); expect(after.external).toEqual([]);
        expect(after.h1Text).toContain(replacement);
        expect(after.h1Style, `h1 style @${width}`).toEqual(original.h1Style);
        expect(after.bodyStyle, `body style @${width}`).toEqual(original.bodyStyle);
        expect([after.fonts, after.images, after.brokenImages, after.overflow]).toEqual([original.fonts, original.images, 0, false]);
      }

      // 8-9: restore the original snapshot; fonts, images and every file return byte-for-byte.
      const restored = await api.pipeline.rollbackToPreviousVersion({ siteId: created.projectId, ownerId: owner, expectedVersionId: edited.newVersionId });
      expect(restored.restoredFromVersionId).toBe(created.versionId);
      expect(hashes(await snapshots.verify(restored.version.sourceArtifactRef))).toEqual(hashes(baseline));
      const reopened = await api.pipeline.restoreVersion(restored.version.id);
      environments.add(reopened.environmentId);
      const preview = await api.execution.startPreview(reopened.environmentId, { port: 0 });
      const restoredOrigin = preview.url!.replace(/\/$/, "");
      for (const width of widths) {
        const after = await audit(browser, restoredOrigin, "/", width, join(evidence, `restored-${width}.png`));
        const original = before.find(item => item.route === "/" && item.width === width)!;
        expect(after.errors).toEqual([]);
        expect(after.h1Text).toBe(original.h1Text);
        expect([after.h1Style, after.bodyStyle, after.fonts, after.images, after.brokenImages]).toEqual([original.h1Style, original.bodyStyle, original.fonts, original.images, 0]);
      }
      const captured = await snapshots.capture(api.execution, reopened.environmentId, `phase4a/${key}/restored.json`, { technicalProfileId: baseline.manifest.technicalProfileId, templateId: key, templateVersion: manifest.version });
      expect(hashes(captured)).toEqual(hashes(baseline));
      for (const path of binary) expect(hashes(captured)[path], path).toBe(packageHashes[path]);
      const history = await readPromptHistory(api.jobs.history, (await projects.getById(created.projectId))!, owner);
      expect(history.history.map(row => row.prompt)).toContain(instruction);

      Object.assign(report, { result: "PASS", version: manifest.version, sourceSha256: record.sourceSha256, routes: manifest.routes.length, pageChecks: before.length,
        binaryAssets: binary.length, fonts: home.fonts, edit: { path: target!.path, find: target!.find }, restored: "byte-identical" });
    } catch (error) {
      Object.assign(report, { result: "FAIL", error: error instanceof Error ? error.stack : String(error), metadata: (error as { metadata?: unknown }).metadata });
      throw error;
    } finally {
      for (const id of environments) await product?.execution.destroyEnvironment(id).catch(() => undefined);
      await writeFile(join(evidence, "result.json"), JSON.stringify(report, null, 2));
      summary.push(Object.fromEntries(Object.entries(report).filter(([name]) => name !== "error")));
    }
  }, 30 * 60_000);
});
