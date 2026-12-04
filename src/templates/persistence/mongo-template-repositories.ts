import { templateCatalogPipeline } from "./template-catalog-pipeline.js";
import { templateMetadata } from "../domain/template-metadata.js";
import { ApplicationError } from "../../app/errors/application-error.js";
import type {
  ActiveTemplateQuery,
  SiteCategoryRepository,
  SiteTemplateRepository,
  TemplateActivationRepository,
  TemplateCategoryRegistrationRepository,
  TemplatePublicationRepository,
  TemplatePage,
  TemplateVisibilityRepository,
} from "../repositories.js";
import type { SiteCategory, SiteTemplate } from "../domain/site-template.js";
import {
  toCategory,
  toTemplate,
  type MongoSiteCategoryRecord,
  type MongoSiteTemplateRecord,
  type MongoTemplateModels,
} from "./mongo-template-models.js";


const readFailure = (message: string, cause: unknown): never => {
  throw new ApplicationError("PERSISTENCE_READ_FAILED", message, { cause });
};

export class MongoSiteTemplateRepository
  implements SiteTemplateRepository, TemplatePublicationRepository, TemplateActivationRepository, TemplateVisibilityRepository
{
  constructor(private readonly models: MongoTemplateModels) {}

  async listActiveTemplates(query: ActiveTemplateQuery): Promise<TemplatePage> {
    try {
      const [result] = await this.models.templates.aggregate<{
        items: MongoSiteTemplateRecord[];
        totals: { total: number }[];
        subcategories?: { _id: string; name: string; count: number }[];
      }>(templateCatalogPipeline(query)).exec();
      return {
        items: (result?.items ?? []).map(toTemplate),
        total: result?.totals[0]?.total ?? 0,
        subcategories: (result?.subcategories ?? []).map(facet => ({ key: facet._id, name: facet.name, count: facet.count })),
      };
    } catch (error) {
      return readFailure("Unable to read the site template catalog", error);
    }
  }

  async findTemplateVersion(
    templateKey: string,
    version: number,
  ): Promise<SiteTemplate | undefined> {
    try {
      const record = await this.models.templates.findOne({ templateKey, version }).lean().exec();
      return record ? toTemplate(record) : undefined;
    } catch (error) {
      return readFailure("Unable to read the requested site template version", error);
    }
  }

  async findLatestActiveTemplate(templateKey: string): Promise<SiteTemplate | undefined> {
    try {
      const record = await this.models.templates
        .findOne({ templateKey, status: "active" })
        .sort({ version: -1 })
        .lean()
        .exec();
      return record ? toTemplate(record) : undefined;
    } catch (error) {
      return readFailure("Unable to resolve the latest active site template", error);
    }
  }

  async findById(id: string): Promise<SiteTemplate | undefined> {
    try {
      const record = await this.models.templates.findById(id).lean().exec();
      return record ? toTemplate(record) : undefined;
    } catch (error) {
      return readFailure("Unable to read the requested site template", error);
    }
  }

  async listTemplateVersions(templateKey: string): Promise<readonly SiteTemplate[]> {
    try {
      const records = await this.models.templates.find({ templateKey }).sort({ version: 1 }).lean().exec();
      return records.map(toTemplate);
    } catch (error) {
      return readFailure("Unable to read the site template versions", error);
    }
  }

  async transitionTemplateStatus(
    templateKey: string,
    version: number,
    from: "active" | "archived",
    to: "active" | "archived",
    updatedAt: Date,
    expected?: { readonly id: string; readonly sourceSha256: string; readonly updatedAt: Date },
  ): Promise<SiteTemplate | undefined> {
    try {
      // Only fully published versions move; drafts and partial records never do.
      const record = await this.models.templates
        .findOneAndUpdate(
          {
            templateKey,
            version,
            status: from,
            ...(expected ? { _id: expected.id, updatedAt: expected.updatedAt } : {}),
            sourceObject: { $exists: true },
            sourceSha256: expected?.sourceSha256 ?? { $exists: true },
            "previews.desktop": { $exists: true },
            "previews.tablet": { $exists: true },
            "previews.mobile": { $exists: true },
          },
          { $set: { status: to, updatedAt } },
          { returnDocument: "after", runValidators: true },
        )
        .lean()
        .exec();
      return record ? toTemplate(record) : undefined;
    } catch (error) {
      throw new ApplicationError("TEMPLATE_PERSIST_FAILED", "Unable to change site template visibility", { cause: error });
    }
  }

  async createTemplateVersion(template: SiteTemplate): Promise<SiteTemplate> {
    try {
      const record = await this.models.templates.create({
        ...templateMetadata(template),
        _id: template.id,
        templateKey: template.templateKey,
        version: template.version,
        name: template.name,
        description: template.description,
        categoryId: template.categoryId,
        tags: [...template.tags],
        status: template.status,
        routes: template.routes.map((route) => ({ ...route })),
        ...(template.sourceObject ? { sourceObject: template.sourceObject } : {}),
        ...(template.sourceSha256 ? { sourceSha256: template.sourceSha256 } : {}),
        previews: { ...template.previews },
        createdAt: template.createdAt,
        updatedAt: template.updatedAt,
      });
      return toTemplate(record.toObject<MongoSiteTemplateRecord>());
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000)
        throw new ApplicationError(
          "TEMPLATE_VERSION_EXISTS",
          `Template ${template.templateKey} v${template.version} already exists`,
          { cause: error },
        );
      throw new ApplicationError("TEMPLATE_PERSIST_FAILED", "Unable to publish site template", {
        cause: error,
      });
    }
  }

  async activateTemplateVersion(template: SiteTemplate): Promise<SiteTemplate> {
    try {
      const record = await this.models.templates
        .findOneAndUpdate(
          {
            templateKey: template.templateKey,
            version: template.version,
            status: "draft",
            sourceObject: { $exists: false },
            sourceSha256: { $exists: false },
            "previews.desktop": { $exists: false },
            "previews.tablet": { $exists: false },
            "previews.mobile": { $exists: false },
          },
          {
            $set: {
              sourceObject: template.sourceObject,
              sourceSha256: template.sourceSha256,
              previews: { ...template.previews },
              status: "active",
            },
          },
          { returnDocument: "after", runValidators: true },
        )
        .lean()
        .exec();
      if (record) return toTemplate(record);

      const existing = await this.models.templates
        .findOne({ templateKey: template.templateKey, version: template.version })
        .lean()
        .exec();
      if (
        existing?.status === "active" &&
        existing.sourceObject === template.sourceObject &&
        existing.sourceSha256 === template.sourceSha256 &&
        existing.previews.desktop === template.previews.desktop &&
        existing.previews.tablet === template.previews.tablet &&
        existing.previews.mobile === template.previews.mobile
      )
        return toTemplate(existing);
      throw new ApplicationError(
        "TEMPLATE_METADATA_CONFLICT",
        `Template ${template.templateKey} v${template.version} cannot be activated safely`,
      );
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError(
        "TEMPLATE_PERSIST_FAILED",
        "Unable to activate site template",
        { cause: error },
      );
    }
  }
}

export class MongoSiteCategoryRepository
  implements SiteCategoryRepository, TemplateCategoryRegistrationRepository
{
  constructor(private readonly models: MongoTemplateModels) {}

  async listActiveCategories(): Promise<readonly SiteCategory[]> {
    try {
      const records = await this.models.categories
        .find({ status: "active" })
        .sort({ sortOrder: 1, categoryKey: 1 })
        .lean()
        .exec();
      return records.map(toCategory);
    } catch (error) {
      return readFailure("Unable to read the site category catalog", error);
    }
  }

  async findCategoryByKey(categoryKey: string): Promise<SiteCategory | undefined> {
    try {
      const record = await this.models.categories.findOne({ categoryKey }).lean().exec();
      return record ? toCategory(record) : undefined;
    } catch (error) {
      return readFailure("Unable to read the requested site category", error);
    }
  }


  async createCategory(category: SiteCategory): Promise<SiteCategory> {
    try {
      const record = await this.models.categories.create({
        _id: category.id,
        categoryKey: category.categoryKey,
        name: category.name,
        description: category.description,
        status: category.status,
        sortOrder: category.sortOrder,
        createdAt: category.createdAt,
        updatedAt: category.updatedAt,
      });
      return toCategory(record.toObject<MongoSiteCategoryRecord>());
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000)
        throw new ApplicationError(
          "CATEGORY_CONFLICT",
          `Category ${category.categoryKey} already exists`,
          { cause: error },
        );
      throw new ApplicationError(
        "PERSISTENCE_WRITE_FAILED",
        "Unable to create site template category",
        { cause: error },
      );
    }
  }
}
