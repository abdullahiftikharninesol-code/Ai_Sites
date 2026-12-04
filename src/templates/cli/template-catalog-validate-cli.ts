import { mkdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { validateApprovedCatalog } from "../application/approved-catalog-validation.js";
import { ApplicationError } from "../../app/errors/application-error.js";
import { DEFAULT_CATALOG_ROOT, parseCatalogCliArguments } from "./catalog-cli-arguments.js";

/**
 * Offline catalog validation. Reads local packages only: no environment file,
 * database, Redis, storage client, build, browser or AI provider is used.
 */
async function main(): Promise<void> {
  const args = parseCatalogCliArguments(process.argv.slice(2), { allowOutput: true });
  const defaultBaseline = resolve(DEFAULT_CATALOG_ROOT);
  const baselineRoot = args.root !== defaultBaseline && (await stat(defaultBaseline).catch(() => undefined))?.isDirectory()
    ? defaultBaseline : undefined;
  if (args.output) await mkdir(args.output, { recursive: true });
  const result = await validateApprovedCatalog(args.root, {
    ...(args.templateKeys ? { templateKeys: args.templateKeys } : {}),
    ...(baselineRoot ? { baselineRoot } : {}),
    ...(args.output ? { onPackage: async (manifest, archive) => {
      await writeFile(join(args.output!, `${manifest.templateKey}-v${manifest.version}.zip`), archive.bytes);
    } } : {}),
  });
  console.info("Sites template catalog validation (offline):");
  console.info(`catalog root: ${result.root}`);
  console.info(`approved lineup: ${result.lineup ? "PRESENT" : "ABSENT (directory discovery)"}`);
  console.info(`templates validated: ${result.templates.length}`);
  console.info(`categories: ${result.categories.length}`);
  for (const template of result.templates)
    console.info(`${template.templateKey} | v${template.version} | ${template.categoryKey}/${template.subcategory?.key ?? "-"} | order=${template.displayOrder ?? "-"} | routes=${template.routes.length} | files=${template.packageFiles} | fonts=${template.fonts} | images=${template.images} | sha256=${template.sha256}`);
  if (result.baseline) {
    console.info(`baseline root: ${result.baseline.root}`);
    for (const item of result.baseline.superseded) console.info(`supersedes ${item.templateKey}: v${item.baselineVersion} -> v${item.catalogVersion}`);
  }
  for (const warning of result.warnings) console.warn(`warning: ${warning}`);
  for (const error of result.errors) console.error(`error: ${error}`);
  if (args.output) await writeFile(join(args.output, "catalog-validation.json"), JSON.stringify(result, null, 2));
  console.info(`result: ${result.errors.length ? "FAIL" : "PASS"}`);
  if (result.errors.length) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  const code = error instanceof ApplicationError ? error.code : "APPROVED_TEMPLATE_MANIFEST_INVALID";
  console.error(`[sites][templates] ${code}: ${error instanceof Error ? error.message : "Catalog validation failed"}`);
  process.exitCode = 1;
}
