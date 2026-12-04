import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../app/config/environment.js";
import { ApplicationError } from "../../app/errors/application-error.js";
import { loadPersistenceConfig } from "../../persistence/persistence-config.js";
import { connectMongo, disconnectMongo, getSharedMongoConnection } from "../../persistence/mongodb/mongo-connection.js";
import { SharedRedisConnection } from "../../redis/shared-redis.js";
import { isSiteCatalogKey } from "../domain/site-template.js";
import { loadApprovedCatalogLineup } from "../application/approved-catalog-lineup.js";
import { TemplateCatalogService } from "../application/template-catalog-service.js";
import { TemplateCatalogVisibilityService, type VisibilityPlan, type VisibilityRequest } from "../application/template-catalog-visibility.js";
import { TemplateCatalogCache } from "../cache/template-catalog-cache.js";
import { createMongoTemplateModels } from "../persistence/mongo-template-models.js";
import { MongoSiteCategoryRepository, MongoSiteTemplateRepository } from "../persistence/mongo-template-repositories.js";

export const APPROVED_CATALOG_ROOT = "template-drafts/catalog-24";

export interface VisibilityCliArguments {
  readonly action: "archive" | "restore" | "rollback";
  readonly templateKey: string;
  readonly versions?: readonly number[];
  readonly sourceSha256?: string;
  readonly catalogRoot: string;
  readonly apply: boolean;
}

/** Archive legacy listings, restore explicit versions, or rollback one version with --expect-sha256. Default is read-only. */
export function parseVisibilityCliArguments(argv: readonly string[]): VisibilityCliArguments {
  const values = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!;
    const separator = argument.indexOf("=");
    const name = separator === -1 ? argument : argument.slice(0, separator);
    if (!["--archive", "--restore", "--rollback", "--expect-sha256", "--versions", "--catalog", "--apply"].includes(name)) throw new Error(`Unsupported argument: ${name}`);
    if (values.has(name)) throw new Error(`Duplicate argument: ${name}`);
    if (name === "--apply") { if (separator !== -1) throw new Error("--apply takes no value"); values.set(name, true); continue; }
    const value = separator === -1 ? argv[++index] : argument.slice(separator + 1);
    if (value === undefined || !value.trim() || value.startsWith("--")) throw new Error(`${name} requires a value`);
    values.set(name, value.trim());
  }
  const archive = values.get("--archive"), restore = values.get("--restore"), rollback = values.get("--rollback");
  if ([archive, restore, rollback].filter(value => value !== undefined).length !== 1)
    throw new Error("Specify exactly one of --archive <key>, --restore <key> or --rollback <key>");
  const templateKey = String(archive ?? restore ?? rollback);
  if (!isSiteCatalogKey(templateKey)) throw new Error("Template key must be lowercase and URL-safe");
  const versionsText = values.get("--versions");
  if (archive !== undefined && versionsText !== undefined) throw new Error("--versions is only valid with --restore or --rollback");
  if (restore !== undefined && versionsText === undefined) throw new Error("--restore requires --versions <n,...> (printed by the archive run)");
  const versions = typeof versionsText === "string" ? versionsText.split(",").map(item => item.trim()) : undefined;
  if (versions?.some(item => !/^[1-9]\d*$/.test(item))) throw new Error("--versions must be positive integers");
  const hash = values.get("--expect-sha256");
  if (rollback !== undefined && (versions?.length !== 1 || !Number.isSafeInteger(Number(versions[0])) ||
    typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)))
    throw new Error("--rollback requires exactly one --versions value and --expect-sha256 <lowercase SHA-256>");
  if (rollback === undefined && hash !== undefined) throw new Error("--expect-sha256 is only valid with --rollback");
  return {
    action: archive !== undefined ? "archive" : rollback !== undefined ? "rollback" : "restore", templateKey,
    ...(versions ? { versions: versions.map(Number) } : {}),
    ...(typeof hash === "string" ? { sourceSha256: hash } : {}),
    catalogRoot: resolve(String(values.get("--catalog") ?? APPROVED_CATALOG_ROOT)),
    apply: values.get("--apply") === true,
  };
}

function printPlan(plan: VisibilityPlan, apply: boolean): void {
  console.info(`Sites template catalog visibility (${apply ? "APPLY" : "DRY RUN - no writes"}):`);
  console.info(`action: ${plan.action}`);
  console.info(`template: ${plan.templateKey}`);
  for (const version of plan.versions) console.info(`  v${version.version}: ${version.status}`);
  for (const change of plan.changes) console.info(`change: v${change.version} ${change.from} -> ${change.to}`);
  if (plan.rollback) console.info(`reverse with: npm run template:catalog:visibility -- ${plan.rollback} --apply`);
}

async function main(): Promise<void> {
  const args = parseVisibilityCliArguments(process.argv.slice(2));
  const lineup = await loadApprovedCatalogLineup(args.catalogRoot);
  if (args.action === "archive" && !lineup) throw new Error(`No approved lineup (catalog.json) found at ${args.catalogRoot}`);
  const request: VisibilityRequest = args.action === "archive"
    ? { action: "archive", templateKey: args.templateKey, lineup: lineup! }
    : args.action === "rollback"
      ? { action: "rollback", templateKey: args.templateKey, version: args.versions![0]!, sourceSha256: args.sourceSha256! }
      : { action: "restore", templateKey: args.templateKey, versions: args.versions! };
  const persistence = loadPersistenceConfig();
  const config = loadConfig();
  const mongo = getSharedMongoConnection(persistence.databaseUri);
  const redis = args.apply ? new SharedRedisConnection({ ...(config.redisUrl ? { url: config.redisUrl } : {}) }) : undefined;
  try {
    await connectMongo(mongo);
    const models = createMongoTemplateModels(mongo.connection, { readOnly: !args.apply });
    const templates = new MongoSiteTemplateRepository(models);
    const cache = redis ? new TemplateCatalogCache(redis, config.redisCacheEnvironment ?? "development") : undefined;
    const service = new TemplateCatalogVisibilityService(templates, {
      invalidateTemplateCatalogCache: () => cache ? cache.requireTemplateCatalogCacheInvalidation() : Promise.reject(new Error("Cache invalidation requires --apply")),
    });
    if (!args.apply) { printPlan(await service.plan(request), false); return; }
    const result = await service.apply(request);
    printPlan(result, true);
    console.info(`applied: ${result.applied.map(item => `v${item.version}=${item.status}`).join(", ")}`);
    console.info("template catalog cache invalidated: YES");
    const catalog = new TemplateCatalogService(templates, new MongoSiteCategoryRepository(models), cache!, config.templateGcsBucket ?? "");
    console.info(`public active templates: ${(await catalog.listActiveTemplates({ tags: [], page: 1, limit: 100 })).pagination.total}`);
  } finally {
    await redis?.close();
    await disconnectMongo(mongo);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    const code = error instanceof ApplicationError ? error.code : "TEMPLATE_VISIBILITY_FAILED";
    console.error(`[sites][templates] ${code}: ${error instanceof Error ? error.message : "Template visibility change failed"}`);
    process.exitCode = 1;
  }
}
