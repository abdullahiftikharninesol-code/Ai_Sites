import { CustomDomainService } from "../../domains/custom-domain-service.js";
import { InMemoryCustomDomainRepository } from "../../domains/in-memory-custom-domain.repository.js";
import { ReservedHostnamePolicy } from "../../domains/custom-domain.js";
import { LocalNoopCertificateProvider } from "../../domains/domain-verification-provider.js";
import {
  LocalDnsRegistry,
  LocalDomainVerificationProvider,
} from "../../domains/local-domain-verification.provider.js";
import { DeploymentService } from "../../deployment/deployment-service.js";
import { LocalHostingProvider } from "../../hosting/local-hosting.provider.js";
import { LocalArtifactStore } from "../../persistence/local-artifact-store.js";
import type { ProjectArtifactStore } from "../../persistence/artifact-store.js";
import { deleteDurableProject } from "../../persistence/gcs-project-cleanup.js";
import { InMemorySiteDeploymentRepository } from "../../persistence/in-memory-repositories.js";
import {
  connectMongo,
  disconnectMongo,
  getMongoStatus,
  getSharedMongoConnection,
  type MongoConnectionManager,
} from "../../persistence/mongodb/mongo-connection.js";
import { createMongoModels } from "../../persistence/mongodb/mongo-models.js";
import { createSupersededVersionPruner, mongoSitePublishingRows } from "../../persistence/version-retention.js";
import { createMongoBillingModels } from "../../persistence/mongodb/mongo-billing-models.js";
import { MongoSiteBillingLedger } from "../../persistence/mongodb/mongo-billing-ledger.js";
import {
  MongoModelCreditRateRepository,
  MongoSubscriberQuotaRepository,
} from "../../persistence/mongodb/mongo-billing-repositories.js";
import { SiteCreditBillingService } from "../../billing/credit-billing.js";
import { cleanOrphanPrompts, mongoOrphanPromptStore } from "../../persistence/mongodb/orphan-prompt-retention.js";
import {
  GetChatlyQuotaNotificationService,
  readUserCreditQuotaPayload,
} from "../../billing/getchatly-quota-notification.js";
import { MongoGetChatlyQuotaUserRepository } from "../../auth/identity-repository.js";
import { loadConfig } from "../../app/config/environment.js";
import { SharedRedisConnection } from "../../redis/shared-redis.js";
import { TemplateCatalogService } from "../../templates/application/template-catalog-service.js";
import { TemplateInstantiationService } from "../../templates/application/template-instantiation-service.js";
import { CatalogTemplateDesignReferenceResolver } from "../../templates/application/template-design-context.js";
import { TemplateCatalogCache } from "../../templates/cache/template-catalog-cache.js";
import { createMongoTemplateModels } from "../../templates/persistence/mongo-template-models.js";
import {
  MongoSiteCategoryRepository,
  MongoSiteTemplateRepository,
} from "../../templates/persistence/mongo-template-repositories.js";
import { GoogleCloudTemplateArtifactStorage } from "../../templates/publishing/google-cloud-template-artifact-storage.js";
import { ApplicationError } from "../../app/errors/application-error.js";
import {
  deleteMongoSite,
  migrateMongoProjectFilesToLocalArtifacts,
  MongoRuntimeState,
  MongoSiteJobRepository,
  MongoSiteProjectRepository,
  MongoSiteVersionCommitter,
  MongoSiteVersionRepository,
} from "../../persistence/mongodb/mongo-repositories.js";
import { LocalSiteRuntimeProvider } from "../../site-runtime/local/local-site-runtime.provider.js";
import { LocalSitesRuntimeGateway } from "../../site-runtime/local/local-sites-runtime-gateway.js";
import { SiteRuntimeService } from "../../site-runtime/site-runtime-service.js";
import type { SiteId } from "../../shared/types.js";
import { SiteQueries } from "../application/site-queries.js";
import type { StockImageProvider } from "../assets/source-adapters.js";
import {
  InMemoryStockSearchCache,
  LayeredStockSearchCache,
  RedisStockSearchCache,
  type StockSearchCache,
} from "../assets/stock-search-cache.js";
import {
  createLocalSitesProduct,
  type LocalSitesProductOptions,
} from "./create-local-sites-product.js";

export interface MongoPersistentSitesProductOptions extends Omit<
  LocalSitesProductOptions,
  "artifacts" | "projects" | "versions" | "jobs" | "versionCommitter"
> {
  readonly databaseUri?: string;
  readonly mongoConnection?: MongoConnectionManager;
  /** Explicit durable adapter; local development retains its existing filesystem store. */
  readonly artifacts?: ProjectArtifactStore;
  readonly retentionDryRun?: boolean;
  /**
   * Builds the stock photo providers with a 24-hour search cache shared by every
   * instance through Redis (per-process when Redis is unavailable).
   */
  readonly createStockImages?: (searchCache: StockSearchCache) => readonly StockImageProvider[];
  /**
   * Rolling two-version file retention: after each successful save, delete the
   * files of the version that is no longer current or previous (when no retained
   * version or publishing record references them). Off by default: existing
   * histories are left to the reference-aware storage cleanup until approved.
   */
  readonly pruneSupersededVersionArtifacts?: boolean;
}

export function createMongoPersistentSitesProduct(options: MongoPersistentSitesProductOptions) {
  if (process.env.NODE_ENV === "production" && !options.artifacts?.assertReady)
    throw new ApplicationError("PROVIDER_CONFIGURATION_ERROR", "Production project persistence requires a verified durable artifact adapter");
  const mongo = options.mongoConnection ?? getSharedMongoConnection(options.databaseUri);
  const models = createMongoModels(mongo.connection);
  const artifacts: ProjectArtifactStore = options.artifacts ?? new LocalArtifactStore(options.artifactRoot);
  const state = new MongoRuntimeState();
  const projects = new MongoSiteProjectRepository(models, state);
  const versions = new MongoSiteVersionRepository(models, artifacts, state);
  const jobs = new MongoSiteJobRepository(models);
  const billingModels = createMongoBillingModels(mongo.connection);
  const quotas = new MongoSubscriberQuotaRepository(billingModels);
  const appConfig = loadConfig();
  const sharedRedis = new SharedRedisConnection({
    ...(appConfig.redisUrl ? { url: appConfig.redisUrl } : {}),
  });
  const templateModels = createMongoTemplateModels(mongo.connection);
  const templateRepositories = {
    templates: new MongoSiteTemplateRepository(templateModels),
    categories: new MongoSiteCategoryRepository(templateModels),
  };
  const templateCatalogCache = new TemplateCatalogCache(
    sharedRedis,
    appConfig.redisCacheEnvironment ?? "development",
  );
  const templateCatalog = new TemplateCatalogService(
    templateRepositories.templates,
    templateRepositories.categories,
    templateCatalogCache,
    appConfig.templateGcsBucket ?? "",
  );
  const templateSource = appConfig.templateGcsBucket
    ? new GoogleCloudTemplateArtifactStorage(appConfig.templateGcsBucket, undefined, { sourceBucketName: appConfig.templateSourceGcsBucket })
    : {
        readObject: () =>
          Promise.reject(new ApplicationError(
            "PROVIDER_CONFIGURATION_ERROR",
            "SITES_TEMPLATE_GCS_BUCKET is required to instantiate templates",
          )),
      };
  const quotaUsers = new MongoGetChatlyQuotaUserRepository(mongo.connection);
  const quotaNotifications = new GetChatlyQuotaNotificationService(
    quotas,
    quotaUsers,
    sharedRedis,
    appConfig.redisCacheEnvironment ?? "development",
  );
  const billing = new SiteCreditBillingService(
    new MongoModelCreditRateRepository(billingModels),
    quotas,
    jobs,
    quotaNotifications,
    undefined,
    // Debit + job state commit in one transaction; PENDING jobs are retry-safe.
    new MongoSiteBillingLedger(mongo.connection, models, billingModels, quotas, jobs),
  );
  const deployments = new InMemorySiteDeploymentRepository();
  const customDomains = new InMemoryCustomDomainRepository();
  const versionCommitter = new MongoSiteVersionCommitter(models, artifacts, state,
    options.pruneSupersededVersionArtifacts
      ? createSupersededVersionPruner({
          artifacts,
          dryRun: options.retentionDryRun ?? !!options.artifacts,
          publishingRows: mongoSitePublishingRows(mongo.connection),
          log: (outcome) => { if (outcome.status !== "DELETED") console.warn("[sites][retention] superseded version files kept", { status: outcome.status, reason: outcome.reason }); },
        })
      : undefined);
  const siteRuntime = new LocalSiteRuntimeProvider(`mongo-product:${options.artifactRoot}`);
  const siteRuntimeService = new SiteRuntimeService(projects, siteRuntime);
  const localDns = new LocalDnsRegistry();
  const customDomainService = new CustomDomainService(
    projects,
    customDomains,
    new LocalDomainVerificationProvider(localDns),
    new LocalNoopCertificateProvider(),
    new ReservedHostnamePolicy(["localhost", "127.0.0.1"]),
  );
  const stockImages = options.createStockImages?.(new LayeredStockSearchCache(
    new InMemoryStockSearchCache(),
    new RedisStockSearchCache(sharedRedis, appConfig.redisCacheEnvironment ?? "development"),
  )) ?? options.stockImages;
  const product = createLocalSitesProduct({
    ...options,
    ...(stockImages ? { stockImages } : {}),
    artifacts,
    projects,
    versions,
    jobs,
    billing,
    versionCommitter,
    runtimeProvider: siteRuntime,
    templateDesignReferences: new CatalogTemplateDesignReferenceResolver(templateRepositories.templates, templateSource),
  });
  const templateInstantiation = new TemplateInstantiationService({
    templates: templateRepositories.templates,
    source: templateSource,
    execution: product.execution,
    artifacts,
    projects,
    versions: versionCommitter,
    browserQA: product.browserQA,
    cleanupSite: async (siteId, ownerId) => {
      await deleteMongoSite(models, siteId, ownerId);
      await artifacts.deletePrefix(`sites/${siteId}`);
    },
  });
  const queries = new SiteQueries(projects, versions);
  const deploymentService = new DeploymentService(
    product.pipeline,
    product.execution,
    artifacts,
    projects,
    versions,
    deployments,
  );
  let closed = false;
  let stopBillingRecovery: (() => void) | undefined;

  return {
    ...product,
    // Concrete type so user-facing callers can use the owner-scoped lookup.
    projects,
    database: mongo,
    deployments,
    deploymentService,
    siteRuntime,
    siteRuntimeService,
    createRuntimeGateway: (allowedOrigins: readonly string[], host = "127.0.0.1", port = 0) =>
      new LocalSitesRuntimeGateway(siteRuntimeService, {
        host,
        port,
        allowedOrigins,
        maxRequestBytes: 64_000,
      }),
    createHostingGateway: (host = "127.0.0.1", port = 8088) =>
      new LocalHostingProvider(projects, deployments, artifacts, host, port, customDomains),
    customDomains,
    customDomainService,
    localDns,
    queries,
    artifacts,
    templateCatalog,
    templateCatalogCache,
    templateRepositories,
    templateInstantiation,
    readCanonicalQuota: (userId: string) => readUserCreditQuotaPayload(quotas, quotaUsers, userId),
    connectPersistence: async () => {
      await connectMongo(mongo);
      if (Number(mongo.connection.readyState) === 1) {
        await artifacts.assertReady?.();
        if (!options.artifacts) await migrateMongoProjectFilesToLocalArtifacts(models, artifacts);
        // Settle charges interrupted by a crash, restart or lost acknowledgement: one
        // bounded pass now, then periodically. Never blocks or fails startup; safe on
        // every worker (lease per job, transactional exactly-once settlement).
        stopBillingRecovery ??= billing.startRecoveryLoop({
          onReport: (report) => { if (report.examined) console.info("[sites][billing] interrupted charge recovery", report); },
          onError: () => { console.warn("[sites][billing] interrupted charge recovery pass failed; retrying next interval"); },
        });
      }
    },
    recoverBilling: (options?: Parameters<SiteCreditBillingService["recoverPendingJobs"]>[0]) => billing.recoverPendingJobs(options),
    cleanOrphanPromptHistory: (options: Parameters<typeof cleanOrphanPrompts>[1]) => cleanOrphanPrompts(mongoOrphanPromptStore(mongo.connection), options),
    databaseStatus: () => getMongoStatus(mongo),
    deleteSite: async (siteId: SiteId, ownerId: string) => {
      if (options.artifacts?.assertReady) return deleteDurableProject(mongo.connection, artifacts, siteId, ownerId, () => deleteMongoSite(models, siteId, ownerId));
      if (!await projects.getOwnedById(siteId, ownerId)) throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
      await deleteMongoSite(models, siteId, ownerId);
      await artifacts.deletePrefix(`sites/${siteId}`);
    },
    close: async () => {
      if (closed) return;
      if (product.execution.getActiveEnvironmentCount() !== 0)
        throw new Error("Cannot close persistent Sites product with active resources");
      siteRuntime.close();
      stopBillingRecovery?.();
      stopBillingRecovery = undefined;
      await sharedRedis.close();
      await disconnectMongo(mongo);
      closed = true;
    },
  };
}
