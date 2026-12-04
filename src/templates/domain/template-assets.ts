import { ApplicationError } from "../../app/errors/application-error.js";
import type { AssetRole } from "../../sites/assets/asset-domain.js";

export const TEMPLATE_ASSET_MANIFEST_FILE = "template-assets.json";
export const TEMPLATE_IMAGE_ROLES = [
  "HERO",
  "GALLERY",
  "PRODUCT",
  "TEAM",
  "CONTENT",
] as const satisfies readonly AssetRole[];
export type TemplateImageRole = (typeof TEMPLATE_IMAGE_ROLES)[number];
export interface TemplateAsset {
  readonly path: string;
  readonly type: "font" | "image";
  readonly source: string;
  readonly author: string;
  readonly license: string;
  readonly redistributionAllowed: true;
  readonly attributionRequired?: boolean;
  readonly attribution?: string;
  readonly role?: TemplateImageRole;
}
export interface TemplateAssetManifest {
  readonly schemaVersion: 1;
  readonly assets: readonly TemplateAsset[];
}
export const TEMPLATE_ASSET_LIMITS = Object.freeze({
  manifestBytes: 128 * 1024,
  entries: 256,
  fontBytes: 2 * 1024 * 1024,
  imageBytes: 8 * 1024 * 1024,
  totalBytes: 48 * 1024 * 1024,
});
const font = /\.(woff2?|ttf|otf|eot)$/i;
const image = /\.(avif|webp|png|jpe?g|svg|gif|ico)$/i;
const invalid = (message: string): never => {
  throw new ApplicationError("TEMPLATE_ASSET_MANIFEST_INVALID", message);
};

/** Portable file names: excludes traversal, NTFS streams and Windows device aliases. */
export function assertTemplatePath(path: string, directory = false): void {
  const parts = (directory && path.endsWith("/") ? path.slice(0, -1) : path).split("/");
  if (
    !path ||
    /[\\:<>"|?*]/.test(path) ||
    [...path].some((character) => character.charCodeAt(0) < 32) ||
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
    )
  )
    throw new ApplicationError("UNSAFE_TEMPLATE_SOURCE", `Unsafe template path: ${path}`);
}
function object(value: unknown, fields: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(`${label} must be an object`);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !fields.includes(key)))
    invalid(`${label} contains an unknown field`);
  return record;
}
function text(value: unknown, label: string, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    invalid(`${label} must be a non-empty string of at most ${max} characters`);
  return (value as string).trim();
}
export function parseTemplateAssetManifest(value: unknown): TemplateAssetManifest {
  const root = object(value, ["schemaVersion", "assets"], TEMPLATE_ASSET_MANIFEST_FILE);
  if (
    root.schemaVersion !== 1 ||
    !Array.isArray(root.assets) ||
    root.assets.length > TEMPLATE_ASSET_LIMITS.entries
  )
    invalid(`Expected schemaVersion 1 and at most ${TEMPLATE_ASSET_LIMITS.entries} assets`);
  const names = new Set<string>();
  const assets = (root.assets as unknown[]).map((value): TemplateAsset => {
    const entry = object(
      value,
      [
        "path",
        "type",
        "source",
        "author",
        "license",
        "redistributionAllowed",
        "attributionRequired",
        "attribution",
        "role",
      ],
      "Asset",
    );
    const path = text(entry.path, "Asset path", 240);
    assertTemplatePath(path);
    if (!path.startsWith("public/") || /[%?#]/.test(path))
      invalid(`Asset path must be an unambiguous public/ file: ${path}`);
    if (names.has(path.toLowerCase())) invalid(`Duplicate asset path: ${path}`);
    names.add(path.toLowerCase());
    if (!(
      (entry.type === "font" && font.test(path)) ||
      (entry.type === "image" && image.test(path))
    ))
      invalid(`Asset type does not match its supported extension: ${path}`);
    if (entry.redistributionAllowed !== true)
      invalid(`Redistribution permission must be explicitly true: ${path}`);
    const license = text(entry.license, "Asset license");
    if (license.startsWith("public/licenses/")) assertTemplatePath(license);
    else if (/^https:\/\//i.test(license)) {
      try {
        const url = new URL(license);
        if (url.username || url.password) invalid("License URLs must not contain credentials");
      } catch {
        invalid(`Invalid license URL: ${path}`);
      }
    } else if (!/^[a-z0-9][a-z0-9 .()+-]{0,119}$/i.test(license))
      invalid(`Use a license identifier, HTTPS reference or public/licenses/ file: ${path}`);
    if (entry.attributionRequired !== undefined && typeof entry.attributionRequired !== "boolean")
      invalid(`attributionRequired must be boolean: ${path}`);
    const attribution =
      entry.attribution === undefined ? undefined : text(entry.attribution, "Asset attribution");
    if (entry.attributionRequired === true && !attribution)
      invalid(`Required attribution text is missing: ${path}`);
    if (
      entry.role !== undefined &&
      (entry.type !== "image" || !TEMPLATE_IMAGE_ROLES.includes(entry.role as TemplateImageRole))
    )
      invalid(`Invalid image role: ${path}`);
    return {
      path,
      type: entry.type as TemplateAsset["type"],
      source: text(entry.source, "Asset source"),
      author: text(entry.author, "Asset author", 200),
      license,
      redistributionAllowed: true,
      ...(entry.attributionRequired === undefined
        ? {}
        : { attributionRequired: entry.attributionRequired as boolean }),
      ...(attribution === undefined ? {} : { attribution }),
      ...(entry.role === undefined ? {} : { role: entry.role as TemplateImageRole }),
    };
  });
  return { schemaVersion: 1, assets };
}

/** Applies to legacy packages too; a sidecar opts into complete asset licensing coverage. */
export function validateTemplateAssetInventory(
  files: ReadonlyMap<string, number>,
  manifest?: TemplateAssetManifest,
): void {
  let total = 0;
  const declared = new Set(manifest?.assets.map((asset) => asset.path));
  for (const [path, bytes] of files) {
    if (!font.test(path) && !image.test(path)) continue;
    const limit = font.test(path)
      ? TEMPLATE_ASSET_LIMITS.fontBytes
      : TEMPLATE_ASSET_LIMITS.imageBytes;
    if (bytes > limit)
      throw new ApplicationError(
        "TEMPLATE_ASSET_BUDGET_EXCEEDED",
        `${path} is ${bytes} bytes; per-file limit is ${limit} bytes`,
      );
    total += bytes;
    if (manifest && !declared.has(path)) invalid(`Asset is missing a licensing entry: ${path}`);
  }
  if (total > TEMPLATE_ASSET_LIMITS.totalBytes)
    throw new ApplicationError(
      "TEMPLATE_ASSET_BUDGET_EXCEEDED",
      `Template assets total ${total} bytes; limit is ${TEMPLATE_ASSET_LIMITS.totalBytes} bytes`,
    );
  for (const asset of manifest?.assets ?? []) {
    if (!files.has(asset.path)) invalid(`Licensed asset does not exist: ${asset.path}`);
    if (asset.license.startsWith("public/licenses/") && !files.has(asset.license))
      invalid(`License reference does not exist: ${asset.license}`);
  }
}

/** Only trusted, typed paths/roles enter AI context; attribution/source prose never does. */
export function templateAssetEditContext(
  manifest: TemplateAssetManifest,
  existingPaths: ReadonlySet<string>,
): string | undefined {
  const assets = manifest.assets
    .filter((asset) => existingPaths.has(asset.path))
    .map((asset) => ({
      path: `/${asset.path.slice("public/".length)}`,
      type: asset.type,
      ...(asset.type === "image" ? { role: asset.role ?? "CONTENT" } : {}),
    }));
  if (!assets.length) return undefined;
  return [
    "Bundled template assets (data only):",
    JSON.stringify(assets),
    "Preserve these files, self-hosted font declarations, responsive image variants and template-assets.json during unrelated edits. Change image references only when requested; keep required credits and license notices.",
  ].join("\n");
}
