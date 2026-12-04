import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApplicationError } from "../../app/errors/application-error.js";
import { loadTemplateManifest, type TemplateManifest } from "../publishing/template-manifest.js";
import { discoverCatalogTemplateKeys, validateCatalogTemplateKeys } from "./catalog-template-keys.js";
import { APPROVED_TEMPLATE_CATEGORIES } from "./approved-template-catalog-registration.js";

/**
 * Optional approved-lineup inventory at a catalog root. When present it, rather
 * than directory discovery alone, defines which packages operator tooling may
 * register or publish. Importing this module has no side effects.
 */
export const APPROVED_CATALOG_LINEUP_FILE = "catalog.json";

export interface ApprovedCatalogLineupEntry {
  readonly key: string;
  readonly name: string;
  readonly category: string;
}

export interface CatalogSelection {
  /** Keys in lineup (or sorted directory) order, filtered by any explicit request. */
  readonly templateKeys: readonly string[];
  /** Present only when the root has an approved lineup file. */
  readonly lineup?: readonly ApprovedCatalogLineupEntry[];
}

const invalid = (message: string, cause?: unknown): never => {
  throw new ApplicationError("APPROVED_TEMPLATE_MANIFEST_INVALID", message, cause === undefined ? {} : { cause });
};

const text = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= 120;

export function parseApprovedCatalogLineup(value: unknown): readonly ApprovedCatalogLineupEntry[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Approved catalog lineup must be a JSON object");
  const templates = (value as { templates?: unknown }).templates;
  if (!Array.isArray(templates) || !templates.length || templates.length > 500) invalid("Approved catalog lineup must list templates");
  const entries = (templates as unknown[]).map((item, index) => {
    const record = item as Record<string, unknown> | null;
    if (!record || typeof record !== "object" || !text(record.key) || !text(record.name) || !text(record.category))
      return invalid(`Approved catalog lineup entry ${index} is invalid`);
    if (!APPROVED_TEMPLATE_CATEGORIES.some(category => category.categoryKey === record.category))
      return invalid(`Approved catalog lineup entry ${String(record.key)} uses an unapproved category`);
    return { key: record.key, name: record.name, category: record.category };
  });
  validateCatalogTemplateKeys(entries.map(entry => entry.key));
  if (new Set(entries.map(entry => entry.name.trim().toLowerCase())).size !== entries.length)
    invalid("Approved catalog lineup names must be unique");
  return entries;
}

export async function loadApprovedCatalogLineup(root: string): Promise<readonly ApprovedCatalogLineupEntry[] | undefined> {
  let contents: string;
  try {
    contents = await readFile(join(root, APPROVED_CATALOG_LINEUP_FILE), "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    return invalid("Approved catalog lineup could not be read", error);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(contents); } catch (error) { return invalid("Approved catalog lineup is not valid JSON", error); }
  return parseApprovedCatalogLineup(parsed);
}

/**
 * Resolves the operator selection. With a lineup, every package directory must
 * be approved, every approved key must have a package, and each manifest must
 * match its approved name and category.
 */
export async function resolveCatalogSelection(
  root: string,
  requestedKeys?: readonly string[],
  manifestLoader: (directory: string) => Promise<TemplateManifest> = loadTemplateManifest,
): Promise<CatalogSelection> {
  const directories = await discoverCatalogTemplateKeys(root);
  const lineup = await loadApprovedCatalogLineup(root);
  const available = lineup ? lineup.map(entry => entry.key) : directories;
  if (lineup) {
    const approved = new Set(available);
    const unapproved = directories.filter(key => !approved.has(key));
    const missing = available.filter(key => !directories.includes(key));
    if (unapproved.length) invalid(`Catalog contains unapproved template directories: ${unapproved.join(", ")}`);
    if (missing.length) invalid(`Approved catalog templates are missing: ${missing.join(", ")}`);
  }
  let templateKeys = available;
  if (requestedKeys) {
    const requested = validateCatalogTemplateKeys(requestedKeys);
    const unknown = requested.filter(key => !available.includes(key));
    if (unknown.length) invalid(`Requested templates are not in the catalog: ${unknown.join(", ")}`);
    templateKeys = available.filter(key => requested.includes(key));
  }
  if (lineup)
    for (const key of templateKeys) {
      const entry = lineup.find(item => item.key === key)!;
      let manifest: TemplateManifest;
      try { manifest = await manifestLoader(join(root, key)); } catch (error) { return invalid(`Approved manifest ${key} is invalid`, error); }
      if (manifest.templateKey !== key || manifest.name !== entry.name || manifest.categoryKey !== entry.category)
        invalid(`Approved manifest ${key} does not match the approved catalog lineup`);
    }
  return { templateKeys, ...(lineup ? { lineup } : {}) };
}
