import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TemplateSubcategory } from "../domain/template-metadata.js";
import { TEMPLATE_ASSET_MANIFEST_FILE } from "../domain/template-assets.js";
import { loadTemplateManifest, type TemplateManifest } from "../publishing/template-manifest.js";
import { packageTemplateSource, type TemplateSourcePackage } from "../publishing/template-package.js";
import { validateTemplateSource } from "../publishing/template-source.js";
import { resolveCatalogSelection } from "./approved-catalog-lineup.js";
import { APPROVED_TEMPLATE_CATEGORIES, satisfiesApprovedManifestContract } from "./approved-template-catalog-registration.js";
import { discoverCatalogTemplateKeys } from "./catalog-template-keys.js";
import { extractTemplateZip } from "./safe-template-zip.js";

export interface CatalogTemplateValidation {
  readonly templateKey: string;
  readonly version: number;
  readonly name: string;
  readonly categoryKey: string;
  readonly subcategory?: TemplateSubcategory;
  readonly displayOrder?: number;
  readonly routes: readonly string[];
  readonly tags: readonly string[];
  readonly packageFiles: number;
  readonly fonts: number;
  readonly images: number;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface CatalogVersionSupersession {
  readonly templateKey: string;
  readonly baselineVersion: number;
  readonly catalogVersion: number;
}

export interface CatalogValidationResult {
  readonly root: string;
  readonly lineup: boolean;
  readonly templates: readonly CatalogTemplateValidation[];
  readonly categories: readonly { readonly categoryKey: string; readonly templateKeys: readonly string[] }[];
  readonly baseline?: {
    readonly root: string;
    readonly superseded: readonly CatalogVersionSupersession[];
    readonly notInCatalog: readonly string[];
  };
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface CatalogValidationOptions {
  readonly templateKeys?: readonly string[];
  /** Existing package root whose overlapping keys this catalog must supersede by version. */
  readonly baselineRoot?: string;
  readonly onPackage?: (manifest: TemplateManifest, archive: TemplateSourcePackage) => Promise<void>;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const FONT = /\.(woff2?|ttf|otf|eot)$/i;
const IMAGE = /\.(avif|webp|png|jpe?g|svg|gif|ico)$/i;

/** Offline: reads local packages only. No database, storage, build or provider access. */
export async function validateApprovedCatalog(root: string, options: CatalogValidationOptions = {}): Promise<CatalogValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const selection = await resolveCatalogSelection(root, options.templateKeys);
  const templates: CatalogTemplateValidation[] = [];
  const manifests: TemplateManifest[] = [];
  const scratch = await mkdtemp(join(tmpdir(), "sites-catalog-validation-"));
  try {
    for (const templateKey of selection.templateKeys) {
      const directory = join(root, templateKey);
      try {
        const manifest = await loadTemplateManifest(directory);
        if (!satisfiesApprovedManifestContract(templateKey, manifest))
          throw new Error("manifest does not match the catalog registration contract");
        const source = await validateTemplateSource(directory);
        if (selection.lineup && !source.packageFiles.includes(TEMPLATE_ASSET_MANIFEST_FILE))
          throw new Error(`${TEMPLATE_ASSET_MANIFEST_FILE} is required for approved catalog packages`);
        const archive = await packageTemplateSource(source);
        if ((await packageTemplateSource(source)).sha256 !== archive.sha256) throw new Error("package is not deterministic");
        const extracted = join(scratch, templateKey);
        await extractTemplateZip(archive.bytes, extracted);
        for (const file of source.packageFiles) {
          const [left, right] = await Promise.all([readFile(join(extracted, ...file.split("/"))), readFile(join(directory, ...file.split("/")))]);
          if (sha256(left) !== sha256(right)) throw new Error(`ZIP round trip changed ${file}`);
        }
        await options.onPackage?.(manifest, archive);
        manifests.push(manifest);
        templates.push({
          templateKey, version: manifest.version, name: manifest.name, categoryKey: manifest.categoryKey,
          ...(manifest.subcategory ? { subcategory: { ...manifest.subcategory } } : {}),
          ...(manifest.displayOrder !== undefined ? { displayOrder: manifest.displayOrder } : {}),
          routes: manifest.routes.map(route => route.path), tags: [...manifest.tags],
          packageFiles: source.packageFiles.length,
          fonts: source.packageFiles.filter(file => file.startsWith("public/") && FONT.test(file)).length,
          images: source.packageFiles.filter(file => file.startsWith("public/") && IMAGE.test(file)).length,
          sha256: archive.sha256, sizeBytes: archive.sizeBytes,
        });
      } catch (error) {
        errors.push(`${templateKey}: ${message(error)}`);
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  const duplicates = (label: string, values: readonly (string | number | undefined)[]) => {
    const seen = new Set<string | number>();
    for (const value of values) {
      if (value === undefined) continue;
      if (seen.has(value)) errors.push(`Duplicate ${label}: ${value}`);
      seen.add(value);
    }
  };
  duplicates("template name", manifests.map(item => item.name.trim().toLowerCase()));
  duplicates("template description", manifests.map(item => item.description.trim().toLowerCase()));
  duplicates("display order", manifests.map(item => item.displayOrder));
  duplicates("subcategory", manifests.map(item => item.subcategory && `${item.categoryKey}/${item.subcategory.key}`));
  if (selection.lineup && !options.templateKeys) {
    for (const item of manifests) {
      if (!item.subcategory) errors.push(`${item.templateKey}: approved catalog templates require a subcategory`);
      if (item.displayOrder === undefined) errors.push(`${item.templateKey}: approved catalog templates require a displayOrder`);
    }
    for (const category of APPROVED_TEMPLATE_CATEGORIES)
      if (!manifests.some(item => item.categoryKey === category.categoryKey)) warnings.push(`Approved category ${category.categoryKey} has no template`);
  }

  let baseline: CatalogValidationResult["baseline"];
  if (options.baselineRoot) {
    const superseded: CatalogVersionSupersession[] = [];
    const notInCatalog: string[] = [];
    for (const templateKey of await discoverCatalogTemplateKeys(options.baselineRoot)) {
      let existing: TemplateManifest;
      try { existing = await loadTemplateManifest(join(options.baselineRoot, templateKey)); } catch (error) {
        errors.push(`baseline ${templateKey}: ${message(error)}`);
        continue;
      }
      const next = manifests.find(item => item.templateKey === templateKey);
      if (!next) {
        notInCatalog.push(templateKey);
        for (const item of manifests)
          if (item.name.trim().toLowerCase() === existing.name.trim().toLowerCase() || item.description.trim().toLowerCase() === existing.description.trim().toLowerCase())
            warnings.push(`Baseline-only template ${templateKey} shares a name or description with ${item.templateKey}`);
        continue;
      }
      if (next.version <= existing.version)
        errors.push(`${templateKey}: catalog v${next.version} must supersede baseline v${existing.version}`);
      else superseded.push({ templateKey, baselineVersion: existing.version, catalogVersion: next.version });
      if (next.categoryKey !== existing.categoryKey) errors.push(`${templateKey}: category changed from ${existing.categoryKey} to ${next.categoryKey}`);
    }
    if (notInCatalog.length)
      warnings.push(`Baseline templates outside this catalog stay unchanged and remain visible while active: ${notInCatalog.join(", ")}`);
    baseline = { root: options.baselineRoot, superseded, notInCatalog };
  }

  const categories = APPROVED_TEMPLATE_CATEGORIES.map(category => ({
    categoryKey: category.categoryKey,
    templateKeys: manifests.filter(item => item.categoryKey === category.categoryKey).map(item => item.templateKey),
  })).filter(category => category.templateKeys.length);
  return { root, lineup: !!selection.lineup, templates, categories, ...(baseline ? { baseline } : {}), errors, warnings };
}
