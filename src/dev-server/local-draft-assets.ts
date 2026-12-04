import { createHash, randomUUID } from "node:crypto";
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { TrustedInternalTemplateBuildRunner, type TemplateBuildRunner } from "../templates/publishing/template-build.js";
import { PlaywrightTemplateBrowserQA, type TemplateBrowserQA } from "../templates/publishing/template-browser-qa.js";
import { copyCleanTemplateSource, type ValidatedTemplateSource } from "../templates/publishing/template-source.js";
import type { TemplateManifest } from "../templates/publishing/template-manifest.js";
import type { SiteTemplate } from "../templates/domain/site-template.js";

const sizes = ["desktop", "tablet", "mobile"] as const;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
interface Ready { sourceSha256: string; directory: string; files: { path: string; sha256: string }[] }
const within = (root: string, path: string) => { const target = resolve(root, path); if (!target.startsWith(resolve(root) + sep)) throw new Error("Unsafe local asset cache path"); return target; };

/** Stable, source-hash-keyed cache. Old QA artifacts are optional seed evidence, not a runtime dependency. */
export async function prepareLocalDraftAssets(options: {
  source: ValidatedTemplateSource; manifest: TemplateManifest; sourceSha256: string; cacheRoot: string;
  rehearsalRoot: string; buildIndex: string; builder?: TemplateBuildRunner; browserQA?: TemplateBrowserQA;
}) {
  const { source, manifest, sourceSha256 } = options;
  const root = join(options.cacheRoot, manifest.templateKey, String(manifest.version), sourceSha256), index = join(root, "ready.json");
  try {
    const ready = JSON.parse(await readFile(index, "utf8")) as Ready;
    if (ready.sourceSha256 !== sourceSha256 || !ready.files.length) throw new Error("Local asset cache metadata does not match its source");
    const directory = within(root, ready.directory);
    for (const file of ready.files) if (hash(await readFile(within(directory, file.path))) !== file.sha256) throw new Error(`Local asset cache integrity failed for ${manifest.templateKey}`);
    if (!ready.files.some(file => file.path === "dist/index.html") || !sizes.every(size => ready.files.some(file => file.path === `previews/${size}.webp`))) throw new Error("Local asset cache is incomplete");
    return directory;
  } catch (reason) { if ((reason as NodeJS.ErrnoException).code !== "ENOENT") throw reason; }
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, "prepared-"));
  await mkdir(join(directory, "previews"), { recursive: true });
  let seed: { record: SiteTemplate; build: string } | undefined;
  try {
    const old = JSON.parse(await readFile(join(options.rehearsalRoot, "catalog-state.json"), "utf8")) as { templates: SiteTemplate[] };
    const built = JSON.parse(await readFile(options.buildIndex, "utf8")) as { run: string; results: { key: string; build: boolean }[] };
    const record = old.templates.find(row => row.templateKey === manifest.templateKey && row.version === manifest.version && row.sourceSha256 === sourceSha256);
    if (record && built.results.some(row => row.key === manifest.templateKey && row.build)) {
      const build = join(built.run, manifest.templateKey, "dist");
      await readFile(join(build, "index.html"));
      for (const size of sizes) await readFile(within(join(options.rehearsalRoot, "storage"), record.previews[size]!));
      seed = { record, build };
    }
  } catch (reason) { if ((reason as NodeJS.ErrnoException).code !== "ENOENT") throw reason; }
  if (seed) {
    await cp(seed.build, join(directory, "dist"), { recursive: true, errorOnExist: true, force: false });
    for (const size of sizes) await copyFile(within(join(options.rehearsalRoot, "storage"), seed.record.previews[size]!), join(directory, "previews", `${size}.webp`));
  } else {
    await copyCleanTemplateSource(source, directory);
    await (options.builder ?? new TrustedInternalTemplateBuildRunner()).build(directory);
    await (options.browserQA ?? new PlaywrightTemplateBrowserQA()).run({ buildDirectory: directory, routes: manifest.routes.map(row => row.path), previewDirectory: join(directory, "previews") });
  }
  const files: Ready["files"] = [];
  async function inventory(folder: string) {
    for (const entry of await readdir(join(directory, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) await inventory(path);
      else if (entry.isFile()) files.push({ path, sha256: hash(await readFile(join(directory, path))) });
      else throw new Error("Unexpected link in local asset cache");
    }
  }
  await inventory("dist"); await inventory("previews");
  const ready: Ready = { sourceSha256, directory, files }, temporary = join(root, `ready-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(ready), { flag: "wx" });
  await rename(temporary, index);
  return directory;
}
