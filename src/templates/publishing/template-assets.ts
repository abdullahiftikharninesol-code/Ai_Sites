import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { ApplicationError } from "../../app/errors/application-error.js";
import {
  TEMPLATE_ASSET_LIMITS,
  TEMPLATE_ASSET_MANIFEST_FILE,
  parseTemplateAssetManifest,
  validateTemplateAssetInventory,
} from "../domain/template-assets.js";

export async function validateTemplateAssets(
  directory: string,
  packageFiles: readonly string[],
): Promise<void> {
  const files = new Map<string, number>();
  for (const path of packageFiles)
    files.set(path, (await stat(join(directory, ...path.split("/")))).size);
  let manifest;
  if (files.has(TEMPLATE_ASSET_MANIFEST_FILE)) {
    if (files.get(TEMPLATE_ASSET_MANIFEST_FILE)! > TEMPLATE_ASSET_LIMITS.manifestBytes)
      throw new ApplicationError(
        "TEMPLATE_ASSET_MANIFEST_INVALID",
        `Asset manifest exceeds ${TEMPLATE_ASSET_LIMITS.manifestBytes} bytes`,
      );
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(join(directory, TEMPLATE_ASSET_MANIFEST_FILE), "utf8"));
    } catch (cause) {
      throw new ApplicationError(
        "TEMPLATE_ASSET_MANIFEST_INVALID",
        "Asset manifest must contain valid JSON",
        { cause },
      );
    }
    manifest = parseTemplateAssetManifest(raw);
  }
  validateTemplateAssetInventory(files, manifest);
}
