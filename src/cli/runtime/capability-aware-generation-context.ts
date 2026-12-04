import type { GeneratedAppProfile } from "./site-technical-profile.js";
import type { ResolvedCapabilities } from "../../sites/generation/capability-resolver.js";
import type { ResolvedDependencyManifest } from "../../sites/generation/resolved-dependency-manifest.js";
import type { SitesUiRegistryItem } from "../../sites/generation/sites-ui-registry.js";
import { isVisualReferenceAsset, type AssetManifest } from "../../sites/assets/asset-domain.js";
import { analyzeRequestProfile } from "../../sites/generation/request-profile.js";
import { functionalGenerationContract } from "../../sites/generation/functional-capabilities.js";

export interface CapabilityAwareGenerationContextInput {
  readonly profile: GeneratedAppProfile;
  readonly capabilities?: ResolvedCapabilities | undefined;
  readonly dependencyManifest?: ResolvedDependencyManifest | undefined;
  readonly uiRegistryItems?: readonly SitesUiRegistryItem[] | undefined;
  readonly assetManifest?: AssetManifest | undefined;
  readonly requestText?: string | undefined;
}

/**
 * Builds the small deterministic capability contract supplied to the coding
 * model. It contains identities and approved roots, never package-selection
 * authority or full managed-file contents.
 */
/** Website media the model may reference (design references are excluded: they are not files). */
function assetSummaries(manifest?: AssetManifest) {
  return (manifest?.assets ?? []).filter((asset) => !isVisualReferenceAsset(asset)).map((asset) => ({
    logicalAssetId: asset.logicalAssetId,
    role: asset.role,
    purpose: asset.purpose ?? asset.role,
    publicPath: asset.publicPath,
    ...(asset.width === undefined ? {} : { width: asset.width }),
    ...(asset.height === undefined ? {} : { height: asset.height }),
    ...(asset.altText === undefined ? {} : { altText: asset.altText }),
    decorative: asset.decorative,
  }));
}

/** Stock providers credited in the footer, in the order they are tried. */
const STOCK_SOURCES = [
  { id: "pixabay", name: "Pixabay", url: "https://pixabay.com" },
  { id: "pexels", name: "Pexels", url: "https://www.pexels.com" },
] as const;

function assetUsageLines(manifest?: AssetManifest): string[] {
  const userAssets = (manifest?.assets ?? []).filter((asset) => asset.sourceType === "USER_UPLOAD" && !isVisualReferenceAsset(asset));
  const stockSources = STOCK_SOURCES.filter((source) => (manifest?.assets ?? []).some((asset) => asset.sourceType === "STOCK" && asset.provenance.providerId === source.id));
  const credited = stockSources.map((source) => source.name).join(" and ");
  return [
    ...(userAssets.length ? [
      `USER PROVIDED ASSETS (required use): ${userAssets.map((asset) => `${asset.logicalAssetId} path: ${asset.publicPath} original: ${asset.provenance.userUploadName ?? "image"}`).join("; ")}`,
      "Every USER PROVIDED ASSET listed above MUST be rendered somewhere in the website, using its exact path. Do not replace a user-provided asset with a placeholder, and do not refer to it by its original filename.",
    ] : []),
    ...(stockSources.length ? [
      `Stock photos in the Asset manifest are real photographs licensed from ${credited}, not AI-generated: never describe them as generated. Keep one small footer credit, "Photos provided by ${credited}", linking to ${stockSources.map((source) => source.url).join(" and ")}.`,
    ] : []),
  ];
}

/**
 * The website's image files for a targeted edit: without them the edit model
 * cannot place a newly attached upload or a replacement photo.
 */
export function editAssetContext(manifest?: AssetManifest): string | undefined {
  const assets = assetSummaries(manifest);
  if (!assets.length) return undefined;
  return [
    "Managed website images (reference these by their exact paths; bundled template images may also exist):",
    `Asset manifest: ${JSON.stringify(assets)}`,
    ...assetUsageLines(manifest),
  ].join("\n");
}

export function buildCapabilityAwareGenerationContext(
  input: CapabilityAwareGenerationContextInput,
): string {
  const selected = new Set(input.capabilities?.capabilities.map(({ id }) => id));
  const packageRoots = [
    ...Object.keys(input.dependencyManifest?.dependencies ?? {}),
    ...Object.keys(input.dependencyManifest?.devDependencies ?? {}),
  ].sort((a, b) => a.localeCompare(b));
  // Advertise each item by its exact import specifier. The registry roots are
  // managed, so an item the model can only guess at is worse than no item: the
  // guess fails import validation and the whole paid response is discarded.
  // Grouped by directory to stay inside the context budget.
  const uiImportGroups = new Map<string, string[]>();
  for (const item of input.uiRegistryItems ?? []) {
    if (!item.requiredCapabilities.every((id) => selected.has(id))) continue;
    const separator = item.importPath.lastIndexOf("/");
    const directory = item.importPath.slice(0, separator);
    const name = item.importPath.slice(separator + 1);
    uiImportGroups.set(directory, [...(uiImportGroups.get(directory) ?? []), name]);
  }
  const uiItems = [...uiImportGroups]
    .map(([directory, names]) =>
      names.length > 1
        ? `${directory}/{${[...names].sort((a, b) => a.localeCompare(b)).join(",")}}`
        : `${directory}/${names[0]}`,
    )
    .sort((a, b) => a.localeCompare(b));
  const references = (input.assetManifest?.assets ?? []).filter(isVisualReferenceAsset);
  const assets = assetSummaries(input.assetManifest);
  const backgroundAssets = assets.filter((asset) => asset.role === "BACKGROUND");
  const imageAssets = assets.filter((asset) => asset.role !== "BACKGROUND");
  const explicitMotion = /\b(?:animat(?:e|ed|ion|ions)|motion|parallax|cinematic|moving\s+background)\b/i.test(input.requestText ?? "");
  const lines = [
    "Capability Context:",
    `Profile: ${input.profile.id}@${input.profile.version}`,
    `Capabilities: ${input.capabilities?.capabilities.map(({ id }) => id).join(", ") || "none"}`,
    `Allowed package roots: ${packageRoots.join(", ") || "none"}`,
    `Sites UI registry (named exports, import from): ${uiItems.join(", ") || "none"}`,
    `Asset manifest: ${assets.length ? JSON.stringify(assets) : "none"}`,
    functionalGenerationContract(analyzeRequestProfile(input.requestText ?? "").functional),
    "Dismiss/close controls must hide or remove the associated content, not just the icon/button. For notices use a labelled region with data-sites-dismissible (or aria-controls pointing to its id), and conditionally render the entire region from React state. Do not let CSS display rules override hidden content.",
    "Toggle controls, including task completion, must update meaningful content/state and expose aria-pressed or aria-checked as appropriate. Hover/focus styling alone is not an action.",
    ...(references.length ? [
      `Design references: ${references.map((asset) => asset.provenance.userUploadName ?? asset.assetId).join(", ")}. Their image content is attached separately for visual analysis, not as website media paths.`,
      "A design reference is not a file in this website: never reference it by filename or invent a local image path for it (for example /image.png). Only Asset manifest paths exist; a reference to any other local image file is rejected.",
      "Match the entire reference page: its dominant background, page frame, navigation, hero arrangement, content sequence, visual density, cards, controls, typography, and accent colours. Build nested interface previews as real HTML/CSS/React. Do not display or animate the reference image itself. Follow the user's requested content while preserving the reference composition.",
      "Reference interaction contract: reproduce the visible navigation and build each destination as a usable page or view, not just the screenshot's first screen. Every visible button, link, menu, tab, search field, and form must have a meaningful action. Use React state and local browser storage for demo data when no backend capability exists; do not claim a remote integration or persistence exists. Do not use dead links, alert-only handlers, empty callbacks, or static page labels as substitutes for behavior.",
    ] : []),
    ...assetUsageLines(input.assetManifest),
    ...(references.length ? ["Motion: keep the reference composition static unless the user explicitly requests animation; subtle interactive hover/focus feedback is fine."] : ["Motion: one-time staggered hero/CTA entrances plus restrained card/button hover/focus feedback. Use opacity/transform, finite durations, no layout shifts or loops."]),
    "At prefers-reduced-motion: reduce, disable decorative movement and keep all content visible.",
    ...(explicitMotion ? ["The user explicitly requested animation: make the motion design visible and purposeful across the hero and relevant content, within the CSS and accessibility rules above."] : []),
    ...((!references.length || explicitMotion) && backgroundAssets.length ? [
      `Background image motion: use the resolved BACKGROUND asset publicPath (${backgroundAssets.map((asset) => asset.publicPath).join(", ")}) in the requested section, not as a substitute for a missing image. Put it on a separate, clipped layer behind readable content and a contrast overlay; use a one-time opacity/scale reveal (for example scale 1.04 to 1 over 700–1200ms), then rest. Keep the image visible when motion is reduced.`,
    ] : []),
    ...((!references.length || explicitMotion) && imageAssets.length ? ["Content image motion: where appropriate, give resolved hero/gallery/content images a one-time subtle opacity/scale reveal without changing layout or hiding meaningful imagery in reduced-motion mode."] : []),
    "Use only Asset manifest public paths for media, including <img src> and CSS background-image declarations wherever requested imagery belongs. Do not invent remote URLs, silently omit resolved requested assets, or write Sites-managed asset binaries.",
    "Dependency and package-manager changes are controlled by Sites; use only the listed capabilities and package roots.",
  ];
  return lines.join("\n");
}
