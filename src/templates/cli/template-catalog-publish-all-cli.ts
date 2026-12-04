import { verifyPublicCatalog } from "../application/verify-public-catalog.js";
import { resolveCatalogSelection } from "../application/approved-catalog-lineup.js";
import { parseCatalogCliArguments } from "./catalog-cli-arguments.js";
import { loadConfig } from "../../app/config/environment.js";
import { ApplicationError } from "../../app/errors/application-error.js";
import { loadPersistenceConfig } from "../../persistence/persistence-config.js";
import {
  connectMongo,
  disconnectMongo,
  getSharedMongoConnection,
} from "../../persistence/mongodb/mongo-connection.js";
import { SharedRedisConnection } from "../../redis/shared-redis.js";
import {
  ApprovedTemplateCatalogPublicationService,
  type ApprovedCatalogPublicationResult,
} from "../application/approved-template-catalog-publication.js";
import { TemplateCatalogService } from "../application/template-catalog-service.js";
import { TemplateCatalogCache } from "../cache/template-catalog-cache.js";
import { createMongoTemplateModels } from "../persistence/mongo-template-models.js";
import {
  MongoSiteCategoryRepository,
  MongoSiteTemplateRepository,
} from "../persistence/mongo-template-repositories.js";
import { GoogleCloudTemplateArtifactStorage } from "../publishing/google-cloud-template-artifact-storage.js";
import { TrustedInternalTemplateBuildRunner } from "../publishing/template-build.js";

const REQUIRED_BUCKET = "bucket-chatbot-ni";


function printResult(
  result: ApprovedCatalogPublicationResult,
  generationBefore: string,
  generationAfter: string,
  publicCounts: { readonly templates: number; readonly categories: number },
): void {
  console.info("Sites approved template publication:");
  console.info(`uploads created: ${result.uploadsCreated}`);
  console.info(`matching existing objects: ${result.matchingExistingObjects}`);
  console.info(`conflicts: ${result.conflicts}`);
  console.info(`template catalog cache invalidated: ${result.cacheInvalidated ? "YES" : "NO"}`);
  console.info(`generation before: ${generationBefore}`);
  console.info(`generation after: ${generationAfter}`);
  console.info(`public active categories: ${publicCounts.categories}`);
  console.info(`public active templates: ${publicCounts.templates}`);
  console.info("source metadata public: NO");
  console.info("category filtering: PASS");
  console.info("GCS deletes attempted: 0");
  console.info("GCS overwrites: 0");
  console.info("\nTemplates:");
  for (const template of result.templates)
    console.info(
      `${template.templateKey} | build=${template.build} | qa=${template.qa} | source=${template.source} | desktop=${template.desktop} | tablet=${template.tablet} | mobile=${template.mobile} | mongo=${template.mongo} | status=${template.status}`,
    );
}

async function main(): Promise<void> {
  const args = parseCatalogCliArguments(process.argv.slice(2), { allowDryRun: true });
  // Validate the local selection before any database, Redis or GCS client is created.
  const selection = await resolveCatalogSelection(args.root, args.templateKeys);
  console.info(`catalog root: ${args.root}`);
  console.info(`approved lineup: ${selection.lineup ? `${selection.lineup.length} templates` : "ABSENT (directory discovery)"}`);
  console.info(`selected templates: ${selection.templateKeys.length}`);
  const config = loadConfig();
  if (config.templateGcsBucket !== REQUIRED_BUCKET)
    throw new Error(`SITES_TEMPLATE_GCS_BUCKET must be ${REQUIRED_BUCKET}`);
  const persistence = loadPersistenceConfig();
  const mongo = getSharedMongoConnection(persistence.databaseUri);
  if (args.dryRun) {
    // Preflight: registered drafts, metadata and active categories only. No build,
    // GCS client, upload, activation or cache invalidation.
    const forbidden = () => Promise.reject(new Error("dry run must not write"));
    try {
      await connectMongo(mongo);
      const models = createMongoTemplateModels(mongo.connection, { readOnly: true });
      const publication = new ApprovedTemplateCatalogPublicationService(new MongoSiteTemplateRepository(models), new MongoSiteCategoryRepository(models),
        { bucketName: REQUIRED_BUCKET, readObject: forbidden, putObject: forbidden }, { invalidateTemplateCatalogCache: forbidden },
        { build: forbidden });
      const ready = await publication.preflight(args.root, selection.templateKeys);
      console.info("DRY RUN: no build, upload, activation or cache invalidation was performed");
      console.info("Source storage privacy and cloud IAM: NOT VERIFIED by this metadata-only dry run");
      for (const item of ready) console.info(`template ${item.templateKey} v${item.version}: ${item.status === "active" ? "already active (would verify artifacts and source policy)" : "registered clean draft; source policy and IAM still require verification"}`);
    } finally {
      await disconnectMongo(mongo);
    }
    return;
  }
  const redis = new SharedRedisConnection({ ...(config.redisUrl ? { url: config.redisUrl } : {}) });
  try {
    await connectMongo(mongo);
    const models = createMongoTemplateModels(mongo.connection);
    const templates = new MongoSiteTemplateRepository(models);
    const categories = new MongoSiteCategoryRepository(models);
    const cache = new TemplateCatalogCache(redis, config.redisCacheEnvironment ?? "development");
    const generationBefore = await cache.generation();
    const publication = new ApprovedTemplateCatalogPublicationService(
      templates,
      categories,
      new GoogleCloudTemplateArtifactStorage(config.templateGcsBucket, undefined, { sourceBucketName: config.templateSourceGcsBucket }),
      {
        invalidateTemplateCatalogCache: () => cache.requireTemplateCatalogCacheInvalidation(),
      },
      new TrustedInternalTemplateBuildRunner(),
    );
    const result = await publication.publishAll(args.root, selection.templateKeys);
    const generationAfter = await cache.generation();
    if (Number(generationAfter) <= Number(generationBefore))
      throw new Error("Template catalog generation did not increase");
    const catalog = new TemplateCatalogService(
      templates,
      categories,
      cache,
      config.templateGcsBucket,
    );
    const publicCounts = await verifyPublicCatalog(catalog, result.templates.map(template => template.templateKey), config.templateGcsBucket);
    printResult(result, generationBefore, generationAfter, publicCounts);
  } finally {
    await redis.close();
    await disconnectMongo(mongo);
  }
}

try {
  await main();
} catch (error) {
  const code = error instanceof ApplicationError ? error.code : "TEMPLATE_PUBLISH_FAILED";
  const message = error instanceof Error ? error.message : "Approved template publication failed";
  console.error(`[sites][templates] ${code}: ${message}`);
  process.exitCode = 1;
}
