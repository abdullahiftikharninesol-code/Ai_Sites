import { isDeepStrictEqual } from "node:util";
import { ApplicationError } from "../../app/errors/application-error.js";

export interface TemplateSubcategory { readonly key: string; readonly name: string }
/** Integration denotes a dependency, never a claim that a user's account is connected. */
export interface TemplateCapability {
  readonly key: string;
  readonly mode: "demo" | "integration";
  readonly integration?: string;
}
export interface TemplateDesignProfile {
  readonly typography?: string;
  readonly palette?: readonly string[];
  readonly hero?: string;
  readonly navigation?: string;
  readonly imagery?: string;
  readonly sections?: readonly string[];
}
export interface TemplateMetadata {
  readonly subcategory?: TemplateSubcategory;
  readonly displayOrder?: number;
  readonly capabilities?: readonly TemplateCapability[];
  readonly designProfile?: TemplateDesignProfile;
}

const invalid = (field: string): never => { throw new ApplicationError("VALIDATION_FAILED", `Invalid template metadata: ${field}`); };
const key = (value: unknown): value is string => typeof value === "string" && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= 300;
const record = (value: unknown, fields: readonly string[], field: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(name => !fields.includes(name))) invalid(field);
  return value as Record<string, unknown>;
};

export function validateTemplateMetadata(metadata: TemplateMetadata): void {
  if (metadata.subcategory !== undefined) {
    const value = record(metadata.subcategory, ["key", "name"], "subcategory");
    if (!key(value.key) || !text(value.name)) invalid("subcategory");
  }
  if (metadata.displayOrder !== undefined && (!Number.isSafeInteger(metadata.displayOrder) || metadata.displayOrder < 0 || metadata.displayOrder > 1_000_000)) invalid("displayOrder");
  if (metadata.capabilities !== undefined) {
    if (!Array.isArray(metadata.capabilities) || metadata.capabilities.length > 30) invalid("capabilities");
    const seen = new Set<string>();
    for (const item of metadata.capabilities) {
      const value = record(item, ["key", "mode", "integration"], "capabilities");
      if (!key(value.key) || seen.has(value.key) || (value.mode !== "demo" && value.mode !== "integration")) invalid("capabilities");
      if (value.integration !== undefined && !key(value.integration)) invalid("capabilities.integration");
      if (value.mode === "integration" && !value.integration) invalid("capabilities.integration");
      seen.add(String(value.key));
    }
  }
  if (metadata.designProfile !== undefined) {
    const profile = record(metadata.designProfile, ["typography", "palette", "hero", "navigation", "imagery", "sections"], "designProfile");
    for (const [name, value] of Object.entries(profile)) {
      if (name === "palette" || name === "sections") {
        if (!Array.isArray(value) || value.length > 24 || value.some(item => !text(item))) invalid(`designProfile.${name}`);
      } else if (!text(value)) invalid(`designProfile.${name}`);
    }
  }
}

/** Copy only the optional public metadata; never leak artifact or provider settings. */
export function templateMetadata(value: TemplateMetadata): TemplateMetadata {
  return {
    ...(value.subcategory !== undefined ? { subcategory: { ...value.subcategory } } : {}),
    ...(value.displayOrder !== undefined ? { displayOrder: value.displayOrder } : {}),
    ...(value.capabilities !== undefined ? { capabilities: value.capabilities.map(item => ({ ...item })) } : {}),
    ...(value.designProfile !== undefined ? { designProfile: {
      ...value.designProfile,
      ...(value.designProfile.palette ? { palette: [...value.designProfile.palette] } : {}),
      ...(value.designProfile.sections ? { sections: [...value.designProfile.sections] } : {}),
    } } : {}),
  };
}

export const templateMetadataMatches = (left: TemplateMetadata, right: TemplateMetadata): boolean =>
  isDeepStrictEqual(templateMetadata(left), templateMetadata(right));
