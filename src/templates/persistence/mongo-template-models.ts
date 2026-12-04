import { templateMetadata, type TemplateMetadata, type TemplateSubcategory, type TemplateCapability, type TemplateDesignProfile } from "../domain/template-metadata.js";
import { randomUUID } from "node:crypto";
import { Schema, type Connection, type Model } from "mongoose";
import {
  SITE_TEMPLATE_STATUSES,
  validateSiteCategory,
  validateSiteTemplate,
  type SiteCategory,
  type SiteTemplate,
  type SiteTemplatePreviews,
  type SiteTemplateRoute,
  type SiteTemplateStatus,
} from "../domain/site-template.js";

export interface MongoSiteTemplateRecord extends TemplateMetadata {
  _id: string;
  templateKey: string;
  version: number;
  name: string;
  description: string;
  categoryId: string;
  tags: string[];
  status: SiteTemplateStatus;
  routes: SiteTemplateRoute[];
  sourceObject?: string;
  sourceSha256?: string;
  previews: SiteTemplatePreviews;
  createdAt: Date;
  updatedAt: Date;
}

export interface MongoSiteCategoryRecord {
  _id: string;
  categoryKey: string;
  name: string;
  description: string;
  status: SiteTemplateStatus;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MongoTemplateModels {
  readonly templates: Model<MongoSiteTemplateRecord>;
  readonly categories: Model<MongoSiteCategoryRecord>;
}

const routeSchema = new Schema<SiteTemplateRoute>(
  {
    path: { type: String, required: true, maxlength: 200 },
    label: { type: String, required: true, maxlength: 80 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const metadataOptions = { _id: false, versionKey: false, strict: "throw" } as const;
const subcategorySchema = new Schema<TemplateSubcategory>({ key: { type: String, required: true }, name: { type: String, required: true } }, metadataOptions);
const capabilitySchema = new Schema<TemplateCapability>({ key: { type: String, required: true }, mode: { type: String, required: true, enum: ["demo", "integration"] }, integration: String }, metadataOptions);
const designProfileSchema = new Schema<TemplateDesignProfile>({ typography: String, palette: { type: [String], default: undefined }, hero: String, navigation: String, imagery: String, sections: { type: [String], default: undefined } }, metadataOptions);
const templateSchema = new Schema<MongoSiteTemplateRecord>(
  {
    _id: { type: String, required: true, immutable: true, default: () => randomUUID() },
    templateKey: { type: String, required: true, immutable: true, maxlength: 120 },
    version: { type: Number, required: true, immutable: true, min: 1 },
    name: { type: String, required: true, maxlength: 120 },
    description: { type: String, required: true, maxlength: 2_000 },
    categoryId: { type: String, required: true, maxlength: 128 },
    subcategory: { type: subcategorySchema, default: undefined },
    displayOrder: { type: Number, min: 0, max: 1_000_000 },
    capabilities: { type: [capabilitySchema], default: undefined },
    designProfile: { type: designProfileSchema, default: undefined },
    tags: { type: [String], required: true, default: [] },
    status: { type: String, required: true, enum: SITE_TEMPLATE_STATUSES, default: "draft" },
    routes: { type: [routeSchema], required: true },
    sourceObject: { type: String, required: false, maxlength: 1_024 },
    sourceSha256: { type: String, required: false, maxlength: 64 },
    previews: {
      type: new Schema<SiteTemplatePreviews>(
        {
          desktop: { type: String, maxlength: 1_024 },
          tablet: { type: String, maxlength: 1_024 },
          mobile: { type: String, maxlength: 1_024 },
        },
        { _id: false, versionKey: false, strict: "throw" },
      ),
      required: true,
      default: {},
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { collection: "sites_templates", timestamps: true, versionKey: false, strict: "throw" },
);
templateSchema.index({ templateKey: 1, version: 1 }, { unique: true });
templateSchema.index({ status: 1 });
templateSchema.index({ status: 1, templateKey: 1, version: -1 });
templateSchema.index({ "subcategory.key": 1 });
templateSchema.index({ categoryId: 1 });
templateSchema.index({ updatedAt: -1 });
templateSchema.pre("validate", function validateTemplateDocument() {
  validateSiteTemplate(toTemplate(this.toObject<MongoSiteTemplateRecord>()));
});

const categorySchema = new Schema<MongoSiteCategoryRecord>(
  {
    _id: { type: String, required: true, immutable: true, default: () => randomUUID() },
    categoryKey: { type: String, required: true, immutable: true, maxlength: 120 },
    name: { type: String, required: true, maxlength: 120 },
    description: { type: String, required: true, maxlength: 2_000 },
    status: { type: String, required: true, enum: SITE_TEMPLATE_STATUSES, default: "draft" },
    sortOrder: { type: Number, required: true, default: 0 },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { collection: "sites_categories", timestamps: true, versionKey: false, strict: "throw" },
);
categorySchema.index({ categoryKey: 1 }, { unique: true });
categorySchema.index({ status: 1 });
categorySchema.index({ sortOrder: 1 });
categorySchema.pre("validate", function validateCategoryDocument() {
  validateSiteCategory(toCategory(this));
});

export function toTemplate(record: MongoSiteTemplateRecord): SiteTemplate {
  return {
    ...templateMetadata(record),
    id: String(record._id),
    templateKey: record.templateKey,
    version: record.version,
    name: record.name,
    description: record.description,
    categoryId: record.categoryId,
    tags: [...record.tags],
    status: record.status,
    routes: record.routes.map((route) => ({ path: route.path, label: route.label })),
    ...(record.sourceObject ? { sourceObject: record.sourceObject } : {}),
    ...(record.sourceSha256 ? { sourceSha256: record.sourceSha256 } : {}),
    previews: {
      ...(record.previews.desktop ? { desktop: record.previews.desktop } : {}),
      ...(record.previews.tablet ? { tablet: record.previews.tablet } : {}),
      ...(record.previews.mobile ? { mobile: record.previews.mobile } : {}),
    },
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
}

export function toCategory(record: MongoSiteCategoryRecord): SiteCategory {
  return {
    id: String(record._id),
    categoryKey: record.categoryKey,
    name: record.name,
    description: record.description,
    status: record.status,
    sortOrder: record.sortOrder,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
}

export function createMongoTemplateModels(connection: Connection, options: { readonly readOnly?: boolean } = {}): MongoTemplateModels {
  // Model initialization itself can create collections/indexes. Preflight uses
  // separate models on the same collections, with all automatic DDL disabled.
  // Keep ordinary registration/startup initialization unchanged.
  const suffix = options.readOnly ? "ReadOnly" : "";
  const schemaFor = <T>(schema: Schema<T>): Schema<T> => options.readOnly
    ? schema.clone().set("autoCreate", false).set("autoIndex", false).set("autoSearchIndex", false)
    : schema;
  return {
    templates:
      (connection.models[`SitesTemplate${suffix}`] as Model<MongoSiteTemplateRecord> | undefined) ??
      connection.model<MongoSiteTemplateRecord>(`SitesTemplate${suffix}`, schemaFor(templateSchema)),
    categories:
      (connection.models[`SitesCategory${suffix}`] as Model<MongoSiteCategoryRecord> | undefined) ??
      connection.model<MongoSiteCategoryRecord>(`SitesCategory${suffix}`, schemaFor(categorySchema)),
  };
}
