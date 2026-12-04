import { readdir } from "node:fs/promises";
import { ApplicationError } from "../../app/errors/application-error.js";
import { isSiteCatalogKey } from "../domain/site-template.js";

/** Used only by explicitly invoked catalog CLIs; importing it has no side effects. */
export async function discoverCatalogTemplateKeys(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink()))
    throw new ApplicationError("UNSAFE_TEMPLATE_SOURCE", "Catalog directories cannot contain symbolic links");
  return validateCatalogTemplateKeys(entries.filter(entry => entry.isDirectory() && !entry.name.startsWith(".")).map(entry => entry.name).sort());
}

export function validateCatalogTemplateKeys(keys: readonly string[]): readonly string[] {
  if (!keys.length || new Set(keys).size !== keys.length || keys.some(key => !isSiteCatalogKey(key)))
    throw new ApplicationError("APPROVED_TEMPLATE_MANIFEST_INVALID", "Catalog template keys must be nonempty, unique and URL-safe");
  return keys;
}
