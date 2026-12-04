import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { chromium } from "playwright";
import { build } from "vite";
import { LocalArtifactStore } from "../src/persistence/local-artifact-store.js";
import { LocalExecutionProvider } from "../src/execution/local/local-execution.provider.js";
import { loadLocalExecutionConfig } from "../src/execution/local/local-execution.config.js";
import { SiteSourceSnapshotService } from "../src/sites/generation/source-snapshot.js";
import { extractTemplateZip } from "../src/templates/application/safe-template-zip.js";
import { packageTemplateSource } from "../src/templates/publishing/template-package.js";
import { StaticTemplatePreviewServer } from "../src/templates/publishing/template-preview-server.js";
import { validateTemplateSource } from "../src/templates/publishing/template-source.js";
import { TEMPLATE_ASSET_LIMITS, parseTemplateAssetManifest, templateAssetEditContext, validateTemplateAssetInventory, type TemplateAsset } from "../src/templates/domain/template-assets.js";
import { copyCleanTemplateSource } from "../src/templates/publishing/template-source.js";
import { applySiteEditPatchBundle, validateSiteEditPatchBundle } from "../src/cli/runtime/site-coder-file-bundle.js";
import { validateAssetReferences } from "../src/sites/assets/asset-reference-validator.js";
import { LocalHostingProvider } from "../src/hosting/local-hosting.provider.js";
import { TemplateInstantiationService } from "../src/templates/application/template-instantiation-service.js";
import { InMemorySiteProjectRepository, InMemorySiteVersionRepository } from "../src/persistence/in-memory-repositories.js";
import type { SiteTemplate } from "../src/templates/domain/site-template.js";
import type { SiteProject } from "../src/sites/domain/entities.js";
import type { UnnumberedSiteVersion } from "../src/persistence/version-committer.js";
import type { UserId, VersionId } from "../src/shared/types.js";

const fixture = resolve("tests/fixtures/template-publisher-valid");
// Deliberately synthetic transport fixtures, not third-party font/photo assets.
const fontBytes = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0xff, 0, 0x80]);
const avifBytes = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 97, 118, 105, 102, 255]);
const webpBytes = Buffer.from([82, 73, 70, 70, 255, 0, 0, 0, 87, 69, 66, 80]);
const licenseEntry = (path: string, type: TemplateAsset["type"] = "image", role?: TemplateAsset["role"]): TemplateAsset => ({
  path, type, source: "Original test fixture", author: "GetChatly test suite", license: "LicenseRef-Test-Only", redistributionAllowed: true,
  ...(role ? { role } : {}),
});
const assetManifest = () => ({ schemaVersion: 1, assets: [
  { ...licenseEntry("public/fonts/editorial.woff2", "font"), license: "public/licenses/test-font.txt", attributionRequired: true, attribution: "Synthetic font fixture by GetChatly test suite" },
  licenseEntry("public/images/hero.webp", "image", "HERO"),
  licenseEntry("public/images/hero.avif", "image", "HERO"),
] });
async function assetFixture() {
  const root = await temporaryRoot();
  const directory = join(root, "template");
  await cp(fixture, directory, { recursive: true });
  await mkdir(join(directory, "public/fonts"), { recursive: true });
  await mkdir(join(directory, "public/images"), { recursive: true });
  await mkdir(join(directory, "public/licenses"), { recursive: true });
  await writeFile(join(directory, "public/licenses/test-font.txt"), "Test-only synthetic bytes; no third-party font or photo is distributed.");
  await writeFile(join(directory, "public/fonts/editorial.woff2"), fontBytes);
  await writeFile(join(directory, "public/images/hero.webp"), webpBytes);
  await writeFile(join(directory, "public/images/hero.avif"), avifBytes);
  await writeFile(join(directory, "template-assets.json"), JSON.stringify(assetManifest()));
  return { root, directory };
}
function executionAt(root: string) {
  return new LocalExecutionProvider(loadLocalExecutionConfig({ LOCAL_EXECUTION_ROOT: join(root, "workspaces"), LOCAL_EXECUTION_KEEP_WORKSPACE: "true" }));
}

// Each test owns a fresh D: directory. Artifacts are retained for inspection.
async function temporaryRoot() {
  if (process.platform === "win32" && !/^D:/i.test(tmpdir())) throw new Error("Tests require D: temporary storage");
  return mkdtemp(join(tmpdir(), "template-assets-phase3a-"));
}

describe("premium template asset regressions", () => {
  it("serves AVIF previews with the correct image MIME type", async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, "index.html"), "<!doctype html><p>Offline asset fixture</p>");
    const bytes = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 97, 118, 105, 102]);
    await writeFile(join(root, "photo.avif"), bytes);
    const preview = await new StaticTemplatePreviewServer().start(root);
    try {
      const response = await fetch(`${preview.baseUrl}/photo.avif`);
      expect(response.headers.get("content-type")).toBe("image/avif");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    } finally { await preview.close(); }
  });

  it("preserves the separate licensing sidecar through source snapshots", async () => {
    const root = await temporaryRoot();
    const execution = new LocalExecutionProvider(loadLocalExecutionConfig({ LOCAL_EXECUTION_ROOT: join(root, "workspaces"), LOCAL_EXECUTION_KEEP_WORKSPACE: "true" }));
    const environment = await execution.createEnvironment({});
    const contents = '{"schemaVersion":1,"assets":[]}';
    await execution.writeFile(environment.id, "template-assets.json", contents);
    const snapshots = new SiteSourceSnapshotService(new LocalArtifactStore(join(root, "artifacts")));
    const snapshot = await snapshots.capture(execution, environment.id, "source.json", { technicalProfileId: "react-vite-v1", templateId: "fixture", templateVersion: 1 });
    expect(snapshot.files["template-assets.json"]).toBe(contents);
  });

  it("rejects corrupted ZIP payloads before writing any extracted file", async () => {
    const root = await temporaryRoot();
    const archive = zipSync({ "public/images/photo.webp": Buffer.from("original asset bytes") }, { level: 0 });
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const dataStart = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    archive[dataStart] = archive[dataStart]! ^ 1;
    await expect(extractTemplateZip(archive, join(root, "extracted"))).rejects.toMatchObject({ code: "UNSAFE_TEMPLATE_SOURCE" });
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects a cross-platform traversal in an explicitly supplied package file list", async () => {
    const root = await temporaryRoot();
    const directory = join(root, "source");
    await mkdir(directory);
    await writeFile(join(root, "outside.txt"), "must not be packaged");
    await expect(packageTemplateSource({ directory, packageFiles: ["..\\outside.txt"] })).rejects.toMatchObject({ code: "UNSAFE_TEMPLATE_SOURCE" });
  });
});

describe("template asset licensing and budgets", () => {
  it("validates an optional sidecar without changing site-template.json", async () => {
    const { directory } = await assetFixture();
    const before = await readFile(join(directory, "site-template.json"));
    const source = await validateTemplateSource(directory);
    expect(source.packageFiles).toContain("template-assets.json");
    expect(await readFile(join(directory, "site-template.json"))).toEqual(before);
  });

  it.each([
    ["schema version", { schemaVersion: 2 }],
    ["unknown root field", { instruction: "do something" }],
    ["asset list", { assets: {} }],
  ])("rejects invalid %s", (_label, overrides) => {
    expect(() => parseTemplateAssetManifest({ ...assetManifest(), ...overrides })).toThrow();
  });

  it.each([
    { redistributionAllowed: false }, { redistributionAllowed: undefined },
    { author: "" }, { source: "" }, { license: "" }, { license: "javascript:alert(1)" },
    { type: "font" }, { role: "REFERENCE" }, { attributionRequired: "yes" },
    { attributionRequired: true }, { unknown: true },
  ])("rejects incomplete or unsafe licensing metadata: %j", overrides => {
    expect(() => parseTemplateAssetManifest({ schemaVersion: 1, assets: [{ ...licenseEntry("public/images/hero.webp"), ...overrides }] })).toThrow();
  });

  it.each(["../outside.webp", "public/../outside.webp", "/public/images/hero.webp", "C:/photo.webp", "public\\images\\hero.webp", "public/images/%2e%2e/photo.webp", "public/images/hero.webp:stream", "public/images/CON.webp"])("rejects unsafe asset and ZIP paths: %s", path => {
    expect(() => parseTemplateAssetManifest({ schemaVersion: 1, assets: [licenseEntry(path)] })).toThrow();
  });

  it("requires existing declared files, license notices and full coverage when opted in", () => {
    const manifest = parseTemplateAssetManifest({ schemaVersion: 1, assets: [{ ...licenseEntry("public/images/hero.webp"), license: "public/licenses/photo.txt", attributionRequired: true, attribution: "Photo by GetChatly" }] });
    expect(() => validateTemplateAssetInventory(new Map(), manifest)).toThrow(/does not exist/);
    expect(() => validateTemplateAssetInventory(new Map([["public/images/hero.webp", 12]]), manifest)).toThrow(/License reference/);
    expect(() => validateTemplateAssetInventory(new Map([["public/images/hero.webp", 12], ["public/licenses/photo.txt", 100], ["public/images/unlicensed.avif", 12]]), manifest)).toThrow(/missing a licensing entry/);
    expect(() => validateTemplateAssetInventory(new Map([["public/images/hero.webp", 12], ["public/licenses/photo.txt", 100]]), manifest)).not.toThrow();
  });

  it("rejects duplicate paths without case ambiguity", () => {
    expect(() => parseTemplateAssetManifest({ schemaVersion: 1, assets: [licenseEntry("public/images/hero.webp"), licenseEntry("public/images/HERO.webp")] })).toThrow(/Duplicate/);
  });

  it("enforces font, image, manifest and aggregate budgets with clear errors", async () => {
    expect(() => validateTemplateAssetInventory(new Map([["public/fonts/big.woff2", TEMPLATE_ASSET_LIMITS.fontBytes + 1]]))).toThrow(/per-file limit/);
    expect(() => validateTemplateAssetInventory(new Map([["public/images/big.avif", TEMPLATE_ASSET_LIMITS.imageBytes + 1]]))).toThrow(/per-file limit/);
    expect(() => validateTemplateAssetInventory(new Map(Array.from({ length: 7 }, (_, index) => [`public/images/${index}.webp`, TEMPLATE_ASSET_LIMITS.imageBytes])))).toThrow(/Template assets total/);
    const { directory } = await assetFixture();
    await writeFile(join(directory, "template-assets.json"), " ".repeat(TEMPLATE_ASSET_LIMITS.manifestBytes + 1));
    await expect(validateTemplateSource(directory)).rejects.toMatchObject({ code: "TEMPLATE_ASSET_MANIFEST_INVALID" });
  });

  it("identifies all five image roles while excluding attribution prose from AI context", () => {
    const assets = (["HERO", "GALLERY", "PRODUCT", "TEAM", "CONTENT"] as const).map(role => ({ ...licenseEntry(`public/images/${role.toLowerCase()}.webp`, "image", role), source: "UNTRUSTED SOURCE TEXT", author: "UNTRUSTED AUTHOR" }));
    const manifest = parseTemplateAssetManifest({ schemaVersion: 1, assets });
    const context = templateAssetEditContext(manifest, new Set(assets.map(asset => asset.path)))!;
    for (const role of ["HERO", "GALLERY", "PRODUCT", "TEAM", "CONTENT"]) expect(context).toContain(`"role":"${role}"`);
    expect(context).not.toContain("UNTRUSTED");
    expect(templateAssetEditContext(manifest, new Set())).toBeUndefined();
  });

  it.each(["modern-saas", "restaurant", "healthcare-clinic", "corporate-business", "creative-agency", "real-estate", "personal-portfolio", "ecommerce-store"])("keeps existing %s source packages compatible", async key => {
    const source = await validateTemplateSource(resolve("templates", key));
    expect(source.packageFiles).toContain("site-template.json");
  });
});

describe("binary assets through packaging, edits and previews", () => {
  it("packages and extracts WOFF2, WebP and AVIF losslessly with reproducible SHA-256", async () => {
    const { root, directory } = await assetFixture();
    const source = await validateTemplateSource(directory);
    const archive = await packageTemplateSource(source);
    expect(archive.sha256).toBe(createHash("sha256").update(archive.bytes).digest("hex"));
    expect((await packageTemplateSource(source)).bytes).toEqual(archive.bytes);
    const extracted = join(root, "extracted");
    await extractTemplateZip(archive.bytes, extracted);
    const clean = join(root, "clean");
    await copyCleanTemplateSource(source, clean);
    for (const [path, bytes] of [["public/fonts/editorial.woff2", fontBytes], ["public/images/hero.webp", webpBytes], ["public/images/hero.avif", avifBytes]] as const) {
      expect(archive.entries).toContain(path);
      expect(await readFile(join(extracted, path))).toEqual(bytes);
      expect(await readFile(join(clean, path))).toEqual(bytes);
    }
  });

  it("does not parse binary asset metadata as application source", async () => {
    const root = await temporaryRoot();
    const execution = executionAt(root);
    const env = await execution.createEnvironment({});
    await execution.writeFile(env.id, "public/fonts/editorial.woff2", 'src="https://binary-metadata.invalid/font"');
    await execution.writeFile(env.id, "src/styles.css", '@font-face{font-family:Editorial;src:url("/fonts/editorial.woff2") format("woff2");font-display:swap}');
    await expect(validateAssetReferences(execution, env.id)).resolves.toEqual([]);
  });

  it("validates responsive image candidates and local font references", async () => {
    const root = await temporaryRoot();
    const execution = executionAt(root);
    const env = await execution.createEnvironment({});
    await execution.writeFile(env.id, "src/Hero.tsx", '<img srcSet="/images/small.webp 390w, /images/large.avif 1440w" src="/images/small.webp"/>');
    await execution.writeFileBytes(env.id, "public/images/small.webp", webpBytes);
    await expect(validateAssetReferences(execution, env.id)).rejects.toMatchObject({ code: "ASSET_REFERENCE_INVALID" });
    await execution.writeFileBytes(env.id, "public/images/large.avif", avifBytes);
    await execution.writeFile(env.id, "src/styles.css", '@font-face{font-family:Editorial;src:url("/fonts/editorial.woff2")}');
    await expect(validateAssetReferences(execution, env.id)).rejects.toMatchObject({ code: "ASSET_REFERENCE_INVALID" });
    await execution.writeFileBytes(env.id, "public/fonts/editorial.woff2", fontBytes);
    await expect(validateAssetReferences(execution, env.id)).resolves.toEqual([]);
  });

  it("serves runtime WOFF2 with the proper MIME type", async () => {
    const root = await temporaryRoot();
    const artifacts = new LocalArtifactStore(join(root, "artifacts"));
    await artifacts.put("deployment.json", Buffer.from(JSON.stringify({ files: [{ path: "fonts/editorial.woff2", contentBase64: fontBytes.toString("base64"), sha256: createHash("sha256").update(fontBytes).digest("hex") }] })), { kind: "SOURCE_ARCHIVE", contentType: "application/json" });
    const hosting = new LocalHostingProvider({ getBySlug: async () => ({ publishedDeploymentId: "mock-deployment" }) } as never, { getById: async () => ({ deploymentArtifactRef: "deployment.json" }) } as never, artifacts, "127.0.0.1", 0);
    await hosting.start();
    try {
      const response = await fetch(`${hosting.url("fixture")}fonts/editorial.woff2`);
      expect(response.headers.get("content-type")).toBe("font/woff2");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(fontBytes);
    } finally { await hosting.close(); }
  });

  it("instantiates into an owned project and preserves assets and credits across an unrelated targeted edit", async () => {
    const { root, directory } = await assetFixture();
    const archive = await packageTemplateSource(await validateTemplateSource(directory));
    const execution = executionAt(root);
    const artifacts = new LocalArtifactStore(join(root, "artifacts"));
    const projects = new InMemorySiteProjectRepository();
    const versions = new InMemorySiteVersionRepository();
    const now = new Date();
    const record: SiteTemplate = { id: "fixture", templateKey: "fixture", version: 1, categoryId: "restaurant", name: "Fixture", description: "Offline fixture", tags: [], status: "active", routes: [{ path: "/", label: "Home" }], sourceObject: "fixture.zip", sourceSha256: archive.sha256, previews: { desktop: "desktop.webp", tablet: "tablet.webp", mobile: "mobile.webp" }, createdAt: now, updatedAt: now };
    vi.spyOn(execution, "executeCommand").mockResolvedValue({ exitCode: 0, stdout: "mock build", stderr: "", timedOut: false, durationMs: 1, startedAt: now, finishedAt: now });
    vi.spyOn(execution, "startPreview").mockResolvedValue({ mode: "PROVIDER_URL", url: "http://127.0.0.1:1", port: 1 });
    const commit = async (project: SiteProject, draft: UnnumberedSiteVersion) => {
      const version = { ...draft, id: "fixture-version" as VersionId, versionNumber: 1 };
      await versions.save(version);
      await projects.save({ ...project, latestVersionId: version.id });
      return version;
    };
    const service = new TemplateInstantiationService({ templates: { findLatestActiveTemplate: async () => record } as never, source: { readObject: async () => archive.bytes }, execution, artifacts, projects, versions: { commit }, browserQA: { run: async () => ({ status: "PASS", checks: [], screenshots: [], artifactRefs: [], summary: { passed: 0, failed: 0, warnings: 0, skipped: 0 } }) } as never, cleanupSite: async () => undefined });
    const result = await service.instantiate({ ownerId: "owner" as UserId, templateKey: "fixture" });
    expect((await projects.getById(result.projectId))!.ownerId).toBe("owner");
    const version = (await versions.getById(result.versionId))!;
    const snapshots = new SiteSourceSnapshotService(artifacts);
    const edited = await execution.createEnvironment({});
    const before = await snapshots.restore(execution, edited.id, version.sourceArtifactRef);
    await execution.writeFile(edited.id, "src/AssetEdit.tsx", '<h1>Original heading</h1>');
    await applySiteEditPatchBundle(execution, edited.id, validateSiteEditPatchBundle({ patches: [{ path: "src/AssetEdit.tsx", find: "Original heading", replace: "Updated heading", mode: "unique" }] }));
    const after = await snapshots.capture(execution, edited.id, "edited/source.json", { technicalProfileId: "react-vite-v1", templateId: "fixture", templateVersion: 1 });
    for (const path of ["public/fonts/editorial.woff2", "public/images/hero.webp", "public/images/hero.avif", "public/licenses/test-font.txt", "template-assets.json"]) {
      expect(after.files[path]).toEqual(before.files[path]);
      expect(after.manifest.files.find(file => file.path === path)!.sha256).toBe(before.manifest.files.find(file => file.path === path)!.sha256);
    }
    expect(after.files["src/AssetEdit.tsx"]).toContain("Updated heading");
    const restored = await execution.createEnvironment({});
    await snapshots.restore(execution, restored.id, "edited/source.json");
    expect(await execution.readFileBytes(restored.id, "public/fonts/editorial.woff2")).toEqual(fontBytes);
    expect(validateSiteEditPatchBundle.bind(null, { patches: [{ path: "template-assets.json", find: "a", replace: "b" }] })).toThrow(/disallowed/);
    const tampered = new TemplateInstantiationService({ templates: { findLatestActiveTemplate: async () => ({ ...record, sourceSha256: "0".repeat(64) }) } as never, source: { readObject: async () => archive.bytes } } as never);
    await expect(tampered.instantiate({ ownerId: "owner" as UserId, templateKey: "fixture" })).rejects.toMatchObject({ code: "TEMPLATE_SOURCE_INTEGRITY_FAILED" });
  });

  it("builds bundled assets and loads responsive WebP in an offline browser preview", async () => {
    const { root, directory } = await assetFixture();
    const browser = await chromium.launch({ headless: true });
    let preview: Awaited<ReturnType<StaticTemplatePreviewServer["start"]>> | undefined;
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 600 } });
      await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
      const webp = await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 2; canvas.height = 2; canvas.getContext("2d")!.fillRect(0, 0, 2, 2); return canvas.toDataURL("image/webp").split(",")[1]!; });
      await writeFile(join(directory, "public/images/hero.webp"), Buffer.from(webp, "base64"));
      await writeFile(join(directory, "public/images/hero-small.webp"), Buffer.from(webp, "base64"));
      await writeFile(join(directory, "template-assets.json"), JSON.stringify({ schemaVersion: 1, assets: [...assetManifest().assets, licenseEntry("public/images/hero-small.webp", "image", "HERO")] }));
      await writeFile(join(directory, "index.html"), '<!doctype html><html><head><link rel="stylesheet" href="/src/assets.css"></head><body><picture><source type="image/webp" srcset="/images/hero-small.webp 390w, /images/hero.webp 1440w" sizes="100vw"><img id="hero" src="/images/hero.webp" alt="Original test canvas"></picture></body></html>');
      await writeFile(join(directory, "src/assets.css"), '@font-face{font-family:Editorial;src:url("/fonts/editorial.woff2") format("woff2");font-display:swap}body{margin:0;font-family:system-ui}img{max-width:100%}');
      await validateTemplateSource(directory);
      await build({ root: directory, configFile: false, cacheDir: join(root, "vite-cache"), logLevel: "silent", build: { outDir: join(root, "dist"), emptyOutDir: false } });
      expect(await readFile(join(root, "dist/fonts/editorial.woff2"))).toEqual(fontBytes);
      expect(await readFile(join(root, "dist/images/hero.avif"))).toEqual(avifBytes);
      preview = await new StaticTemplatePreviewServer().start(join(root, "dist"));
      await page.goto(preview.baseUrl, { waitUntil: "networkidle" });
      const image = await page.locator("#hero").evaluate((element: HTMLImageElement) => ({ loaded: element.complete && element.naturalWidth > 0, source: element.currentSrc }));
      expect(image.loaded).toBe(true);
      expect(image.source).toContain("hero-small.webp");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.reload({ waitUntil: "networkidle" });
      expect(await page.locator("#hero").evaluate((element: HTMLImageElement) => element.currentSrc)).toContain("/images/hero.webp");
    } finally { await preview?.close(); await browser.close(); }
  }, 30_000);
});
