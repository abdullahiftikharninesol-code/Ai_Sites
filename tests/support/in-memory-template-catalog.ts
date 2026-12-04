/**
 * Test-only template catalog stores. `listActiveTemplates` executes the REAL
 * production aggregation from `templateCatalogPipeline` through a small
 * interpreter of the exact stages and operators that pipeline uses, so
 * discovery tests exercise production pipeline semantics without a database.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { templateMetadata } from "../../src/templates/domain/template-metadata.js";
import type { SiteCategory, SiteTemplate } from "../../src/templates/domain/site-template.js";
import { templateCatalogPipeline } from "../../src/templates/persistence/template-catalog-pipeline.js";
import type { TemplateCatalogRedis } from "../../src/templates/cache/template-catalog-cache.js";
import type { ComparableTemplateArtifactStorage, TemplateArtifactWrite } from "../../src/templates/publishing/template-artifact-storage.js";
import type {
  ActiveTemplateQuery, SiteCategoryRepository, SiteTemplateRepository, TemplateActivationRepository,
  TemplateCategoryRegistrationRepository, TemplatePage, TemplatePublicationRepository,
} from "../../src/templates/repositories.js";

type Doc = Record<string, unknown>;
type Stage = Record<string, unknown>;

const path = (doc: unknown, field: string): unknown =>
  field.split(".").reduce<unknown>((value, part) => (value && typeof value === "object" ? (value as Doc)[part] : undefined), doc);
const expression = (doc: Doc, value: unknown): unknown => {
  if (value === "$$ROOT") return doc;
  if (typeof value === "string" && value.startsWith("$")) return path(doc, value.slice(1));
  if (value && typeof value === "object" && "$ifNull" in (value as Doc)) {
    const [field, fallback] = (value as { $ifNull: [unknown, unknown] }).$ifNull;
    return expression(doc, field) ?? fallback;
  }
  return value;
};
const compare = (left: unknown, right: unknown): number => {
  if (left === right) return 0;
  if (left === undefined || left === null) return -1;
  if (right === undefined || right === null) return 1;
  return (left as number | string) < (right as number | string) ? -1 : 1;
};
function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    if (field === "$or") return (condition as Doc[]).some(item => matches(doc, item));
    const value = path(doc, field);
    const values = Array.isArray(value) ? value : [value];
    if (condition instanceof RegExp) return values.some(item => typeof item === "string" && condition.test(item));
    if (condition && typeof condition === "object") {
      const operators = condition as Doc;
      for (const name of Object.keys(operators)) if (!["$all", "$type"].includes(name)) throw new Error(`Unsupported operator ${name}`);
      if ("$all" in operators && !(operators.$all as unknown[]).every(item => values.includes(item))) return false;
      if ("$type" in operators && (operators.$type !== "string" || typeof value !== "string")) return false;
      return true;
    }
    return values.includes(condition);
  });
}
export function runPipeline(input: readonly Doc[], stages: readonly Stage[]): Doc[] {
  let docs = input.map(doc => structuredClone(doc));
  for (const stage of stages) {
    const [name, spec] = Object.entries(stage)[0]!;
    switch (name) {
      case "$match": docs = docs.filter(doc => matches(doc, spec as Doc)); break;
      case "$sort": {
        const keys = Object.entries(spec as Record<string, 1 | -1>);
        docs = [...docs].sort((a, b) => { for (const [field, direction] of keys) { const order = compare(path(a, field), path(b, field)) * direction; if (order) return order; } return 0; });
        break;
      }
      case "$group": {
        const { _id: key, ...accumulators } = spec as Doc;
        const groups = new Map<unknown, Doc>();
        for (const doc of docs) {
          const id = expression(doc, key);
          const group = groups.get(id) ?? { _id: id };
          for (const [field, accumulator] of Object.entries(accumulators)) {
            const [operator, argument] = Object.entries(accumulator as Doc)[0]!;
            const value = expression(doc, argument);
            if (operator === "$first") { if (!(field in group)) group[field] = value; }
            else if (operator === "$sum") group[field] = Number(group[field] ?? 0) + Number(value);
            else if (operator === "$min") group[field] = field in group && compare(group[field], value) <= 0 ? group[field] : value;
            else throw new Error(`Unsupported accumulator ${operator}`);
          }
          groups.set(id, group);
        }
        docs = [...groups.values()];
        break;
      }
      case "$replaceRoot": docs = docs.map(doc => expression(doc, (spec as Doc).newRoot) as Doc); break;
      case "$addFields": docs = docs.map(doc => ({ ...doc, ...Object.fromEntries(Object.entries(spec as Doc).map(([field, value]) => [field, expression(doc, value)])) })); break;
      case "$skip": docs = docs.slice(spec as number); break;
      case "$limit": docs = docs.slice(0, spec as number); break;
      case "$unset": docs = docs.map(doc => { const copy = { ...doc }; delete copy[spec as string]; return copy; }); break;
      case "$count": docs = docs.length ? [{ [spec as string]: docs.length }] : []; break;
      case "$facet": docs = [Object.fromEntries(Object.entries(spec as Record<string, Stage[]>).map(([field, pipeline]) => [field, runPipeline(docs, pipeline)]))]; break;
      default: throw new Error(`Unsupported stage ${name}`);
    }
  }
  return docs;
}

const toRecord = (template: SiteTemplate): Doc => ({ ...structuredClone(template), _id: template.id });
const fromRecord = (record: Doc): SiteTemplate => {
  const { _id, ...rest } = record;
  return { ...(rest as unknown as SiteTemplate), id: String(_id) };
};

export class InMemoryTemplateCatalog
  implements SiteTemplateRepository, TemplatePublicationRepository, TemplateActivationRepository
{
  readonly records = new Map<string, SiteTemplate>();
  readonly writes: string[] = [];
  #identity = (key: string, version: number) => `${key}:${version}`;

  async listActiveTemplates(query: ActiveTemplateQuery): Promise<TemplatePage> {
    const [result] = runPipeline([...this.records.values()].map(toRecord), templateCatalogPipeline(query) as unknown as Stage[]) as
      [{ items: Doc[]; totals: { total: number }[]; subcategories: { _id: string; name: string; count: number }[] }];
    return {
      items: result.items.map(fromRecord), total: result.totals[0]?.total ?? 0,
      subcategories: result.subcategories.map(item => ({ key: item._id, name: item.name, count: item.count })),
    };
  }
  async findTemplateVersion(templateKey: string, version: number) {
    const value = this.records.get(this.#identity(templateKey, version));
    return value && structuredClone(value);
  }
  async findLatestActiveTemplate(templateKey: string) {
    return [...this.records.values()].filter(item => item.templateKey === templateKey && item.status === "active")
      .sort((left, right) => right.version - left.version)[0];
  }
  async findById(id: string) { return [...this.records.values()].find(item => item.id === id); }
  async createTemplateVersion(template: SiteTemplate) {
    const identity = this.#identity(template.templateKey, template.version);
    if (this.records.has(identity)) throw Object.assign(new Error("duplicate"), { code: "TEMPLATE_VERSION_EXISTS" });
    this.writes.push(`create:${identity}`);
    this.records.set(identity, { ...structuredClone(template), ...templateMetadata(template) });
    return structuredClone(template);
  }
  async activateTemplateVersion(template: SiteTemplate) {
    const identity = this.#identity(template.templateKey, template.version);
    const current = this.records.get(identity);
    if (!current || current.status !== "draft" || current.sourceObject || Object.keys(current.previews).length)
      throw new Error(`Cannot activate ${identity}`);
    this.writes.push(`activate:${identity}`);
    const next = { ...current, status: "active" as const, sourceObject: template.sourceObject!, sourceSha256: template.sourceSha256!, previews: { ...template.previews } };
    this.records.set(identity, next);
    return structuredClone(next);
  }
  /** Seeds an already-published record (e.g. a pre-existing original template version). */
  seed(template: SiteTemplate) { this.records.set(this.#identity(template.templateKey, template.version), structuredClone(template)); }
  async listTemplateVersions(templateKey: string) {
    return [...this.records.values()].filter(item => item.templateKey === templateKey).sort((a, b) => a.version - b.version).map(item => structuredClone(item));
  }
  /** Mirrors the Mongo conditional update: only complete publications in `from` move. */
  async transitionTemplateStatus(templateKey: string, version: number, from: "active" | "archived", to: "active" | "archived", updatedAt: Date,
    expected?: { readonly id: string; readonly sourceSha256: string; readonly updatedAt: Date }) {
    const identity = this.#identity(templateKey, version);
    const current = this.records.get(identity);
    if (expected && (!current || current.id !== expected.id || current.sourceSha256 !== expected.sourceSha256 ||
      current.updatedAt.getTime() !== expected.updatedAt.getTime())) return undefined;
    if (!current || current.status !== from || !current.sourceObject || !current.sourceSha256 ||
      !current.previews.desktop || !current.previews.tablet || !current.previews.mobile) return undefined;
    this.writes.push(`${to}:${identity}`);
    const next = { ...current, status: to, updatedAt };
    this.records.set(identity, next);
    return structuredClone(next);
  }
}

export class InMemoryTemplateCategories implements SiteCategoryRepository, TemplateCategoryRegistrationRepository {
  readonly records = new Map<string, SiteCategory>();
  async listActiveCategories() { return [...this.records.values()].filter(item => item.status === "active").sort((a, b) => a.sortOrder - b.sortOrder || a.categoryKey.localeCompare(b.categoryKey)); }
  async findCategoryByKey(categoryKey: string) { return this.records.get(categoryKey); }
  async createCategory(category: SiteCategory) {
    if (this.records.has(category.categoryKey)) throw new Error("duplicate category");
    this.records.set(category.categoryKey, structuredClone(category));
    return structuredClone(category);
  }
}

export class MemoryCatalogRedis implements TemplateCatalogRedis {
  readonly values = new Map<string, string>();
  async getString(key: string) { return this.values.get(key); }
  async setString(key: string, value: string) { this.values.set(key, value); return true; }
  async increment(key: string) { const next = Number(this.values.get(key) ?? "0") + 1; this.values.set(key, String(next)); return next; }
}

/** Reloads the catalog state written by the publication rehearsal. */
export async function loadRehearsalCatalog(root: string) {
  const state = JSON.parse(await readFile(join(root, "catalog-state.json"), "utf8")) as { categories: SiteCategory[]; templates: SiteTemplate[]; bucket: string };
  const dates = <T extends { createdAt: Date; updatedAt: Date }>(value: T): T => ({ ...value, createdAt: new Date(value.createdAt), updatedAt: new Date(value.updatedAt) });
  const templates = new InMemoryTemplateCatalog(), categories = new InMemoryTemplateCategories();
  for (const category of state.categories) categories.records.set(category.categoryKey, dates(category));
  for (const template of state.templates) templates.seed(dates(template));
  return { templates, categories, bucket: state.bucket, storage: new LocalCreateOnlyArtifactStorage(join(root, "storage")) };
}

/** Create-only artifact store on local disk, mirroring the GCS create-only contract. */
export class LocalCreateOnlyArtifactStorage implements ComparableTemplateArtifactStorage {
  readonly bucketName = "local-phase4a-rehearsal";
  readonly created: string[] = [];
  constructor(readonly root: string) {}
  #file(object: string) {
    if (object.split("/").some(part => !part || part === "." || part === "..")) throw new Error(`unsafe object ${object}`);
    return join(this.root, ...object.split("/"));
  }
  async readObject(object: string) {
    try { return new Uint8Array(await readFile(this.#file(object))); } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return undefined;
      throw error;
    }
  }
  async putObject(write: TemplateArtifactWrite) {
    const file = this.#file(write.object);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, write.bytes, { flag: "wx" });
    this.created.push(write.object);
  }
  sha256(bytes: Uint8Array) { return createHash("sha256").update(bytes).digest("hex"); }
}
