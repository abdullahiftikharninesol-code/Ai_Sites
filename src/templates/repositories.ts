import type { SiteCategory, SiteTemplate } from "./domain/site-template.js";

export interface ActiveTemplateQuery {
  readonly categoryId?: string;
  readonly subcategory?: string;
  readonly search?: string;
  readonly tags: readonly string[];
  readonly page: number;
  readonly limit: number;
}

export interface TemplateSubcategoryFacet {
  readonly key: string;
  readonly name: string;
  readonly count: number;
}

export interface TemplatePage {
  readonly items: readonly SiteTemplate[];
  readonly total: number;
  /** Subcategories in the result set before any subcategory filter; optional for older repositories. */
  readonly subcategories?: readonly TemplateSubcategoryFacet[];
}

export interface SiteTemplateRepository {
  listActiveTemplates(query: ActiveTemplateQuery): Promise<TemplatePage>;
  findTemplateVersion(templateKey: string, version: number): Promise<SiteTemplate | undefined>;
  findLatestActiveTemplate(templateKey: string): Promise<SiteTemplate | undefined>;
  findById(id: string): Promise<SiteTemplate | undefined>;
}

export interface TemplatePublicationRepository {
  findTemplateVersion(templateKey: string, version: number): Promise<SiteTemplate | undefined>;
  createTemplateVersion(template: SiteTemplate): Promise<SiteTemplate>;
}

export interface TemplateActivationRepository {
  findTemplateVersion(templateKey: string, version: number): Promise<SiteTemplate | undefined>;
  activateTemplateVersion(template: SiteTemplate): Promise<SiteTemplate>;
}

/** Operator-only catalog visibility: moves published versions between active and archived. */
export interface TemplateVisibilityRepository {
  listTemplateVersions(templateKey: string): Promise<readonly SiteTemplate[]>;
  findLatestActiveTemplate(templateKey: string): Promise<SiteTemplate | undefined>;
  /**
   * Conditional transition of one published version (artifact metadata must be
   * present). Returns the updated record, or undefined when the version is not
   * currently in `from` (nothing is written).
   * Exact-version rollback also pins the saved row identity, hash and timestamp.
   */
  transitionTemplateStatus(templateKey: string, version: number, from: "active" | "archived", to: "active" | "archived", updatedAt: Date,
    expected?: { readonly id: string; readonly sourceSha256: string; readonly updatedAt: Date }): Promise<SiteTemplate | undefined>;
}

export interface SiteCategoryRepository {
  listActiveCategories(): Promise<readonly SiteCategory[]>;
  findCategoryByKey(categoryKey: string): Promise<SiteCategory | undefined>;
}

export interface TemplateCategoryRegistrationRepository {
  findCategoryByKey(categoryKey: string): Promise<SiteCategory | undefined>;
  createCategory(category: SiteCategory): Promise<SiteCategory>;
}
