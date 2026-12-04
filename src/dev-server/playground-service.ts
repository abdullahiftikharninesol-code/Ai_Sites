import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createMongoPersistentSitesProduct } from "../sites/generation/create-mongo-persistent-sites-product.js";
import type { SiteId, UserId, VersionId } from "../shared/types.js";
import { readPromptHistory } from "../sites/history/prompt-history.js";
import { DevJobManager } from "./dev-job-manager.js";
import { claimGenerationRequest, recoveredGeneration } from "./generation-request.js";
import type { SiteJob } from "../sites/domain/entities.js";
import { DevelopmentPreviewManager } from "./development-preview-manager.js";
import { planStorageCleanup } from "../storage/storage-cleanup-planner.js";
import { MongoStorageReferenceSource, mongoPublishingReferenceReader } from "../storage/storage-references.js";
import { withLegacyStoreReferences } from "../storage/legacy-store-references.js";
import { createMongoModels } from "../persistence/mongodb/mongo-models.js";
import { reconcileExecutionWorkspaces, type ReconcileOptions, type ReconciliationReport } from "../execution/local/workspace-reconciliation.js";
import { createAgentProviderRegistry } from "../agents/registry/create-agent-provider-registry.js";
import { loadConfig } from "../app/config/environment.js";
import type { SiteSourceSnapshot } from "../sites/generation/source-snapshot.js";
import { loadPersistenceConfig } from "../persistence/persistence-config.js";
import type { MongoConnectionManager } from "../persistence/mongodb/mongo-connection.js";
import { ArtifactMediaStore } from "../sites/assets/media-store.js";
import { ingestUserImage, userAssetsManifest, type UserProvidedAsset } from "../sites/assets/user-asset-ingestion.js";
import { MongoIdentityRepository, type IdentityRepository } from "../auth/identity-repository.js";
import { resolveTerminalJobBillingFields } from "./job-billing-result.js";
import { normalizeSiteRename } from "../sites/application/site-rename.js";
import type { TemplateCatalogQuery } from "../templates/http/template-catalog-query.js";
import { reportTemplatePreviewFailure } from "../templates/application/template-instantiation-diagnostics.js";
import { parseTemplateReference, type TemplateReferenceSelection } from "../templates/application/template-design-context.js";
import type { SiteGenerationResult } from "../sites/generation/local-site-generation-pipeline.js";
import { createDevelopmentFailedCandidateEvidence, type LocalFailedCandidateEvidence } from "../sites/generation/failed-candidate-evidence.js";
import { createDevelopmentGenerationTelemetry } from "../sites/generation/generation-development-telemetry.js";
import { createStockImageProviders } from "../sites/assets/stock-image-providers.js";

export interface PlaygroundConfig {
  host: string;
  port: number;
  webOrigins: readonly string[];
  hostingHost: string;
  hostingPort: number;
  runtimeHost: string;
  runtimePort: number;
  previewIdleTtlMs: number;
  dataRoot: string;
  agentProvider: string;
  agentPlanningEnabled?: boolean;
  databaseUri?: string;
}
export const loadPlaygroundConfig = (env: NodeJS.ProcessEnv = process.env): PlaygroundConfig => {
  const persistence = loadPersistenceConfig(env);
  return {
    host: env.SITES_DEV_SERVER_HOST ?? "127.0.0.1",
    port: Number(env.SITES_DEV_SERVER_PORT ?? 4310),
    webOrigins: playgroundOrigins(env),
    hostingHost: "127.0.0.1",
    hostingPort: Number(env.SITES_DEV_HOSTING_PORT ?? 4311),
    runtimeHost: "127.0.0.1",
    runtimePort: Number(env.SITES_DEV_RUNTIME_PORT ?? 8090),
    previewIdleTtlMs: Number(env.SITES_DEV_PREVIEW_IDLE_TTL_MS ?? 3_600_000),
    dataRoot: resolve(env.SITES_DEV_DATA_ROOT ?? join(".sites-runtime", "playground")),
    agentProvider: env.SITES_DEV_AGENT_PROVIDER?.trim() || "mock",
    agentPlanningEnabled: env.SITES_DEV_AGENT_PLANNING === "true",
    ...(persistence.databaseUri ? { databaseUri: persistence.databaseUri } : {}),
  };
};

const DEVELOPMENT_PLAYGROUND_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:5173",
  "http://localhost:5173",
] as const;

const explicitPlaygroundOrigins = (env: NodeJS.ProcessEnv): readonly string[] | undefined => {
  const configured = env.SITES_PLAYGROUND_ORIGINS?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const origins = configured?.length
    ? [...new Set(configured)]
    : env.SITES_PLAYGROUND_ORIGIN?.trim()
      ? [env.SITES_PLAYGROUND_ORIGIN.trim()]
      : undefined;
  if (origins?.includes("*"))
    throw new Error("Sites playground CORS requires explicit origins; wildcard is not allowed");
  return origins;
};

const playgroundOrigins = (env: NodeJS.ProcessEnv): readonly string[] => {
  const configured = explicitPlaygroundOrigins(env);
  if (configured) return configured;
  return env.NODE_ENV === "production" ? [] : DEVELOPMENT_PLAYGROUND_ORIGINS;
};
/**
 * Every user-facing method takes the authenticated `ownerId` first and scopes
 * its project, job, asset and preview lookups to it. Nothing here falls back to
 * a default owner.
 */
export class PlaygroundService {
  readonly #failedCandidateEvidence: LocalFailedCandidateEvidence | undefined;
  /**
   * Development identity used only by the unauthenticated loopback Socket.IO
   * playground until the GetChatly socket integration phase. Authenticated HTTP
   * routes never use it.
   */
  readonly userId = "local-playground-user" as UserId;
  readonly agentProviderId: string;
  readonly agentModel: string;
  readonly product;
  readonly jobs;
  readonly previews;
  readonly hosting;
  readonly runtimeGateway;
  /** GetChatly users/adminusers, read through the Sites DATABASE connection. */
  readonly identities: IdentityRepository;
  readonly #mediaStore: ArtifactMediaStore;
  readonly #uploadedAssets = new Map<string, { readonly ownerId: string; readonly asset: UserProvidedAsset }>();
  readonly #referenceGenerations = new Map<string, { signature: string; siteId: SiteId; jobId?: string; result?: SiteGenerationResult }>();
  #started = false;
  constructor(
    readonly config: PlaygroundConfig = loadPlaygroundConfig(),
    mongoConnection?: MongoConnectionManager,
  ) {
    const providerId = config.agentProvider === "mock-agent" ? "mock" : config.agentProvider;
    this.agentProviderId = providerId;
    const realAgentComposition = (() => {
      if (providerId === "mock") return undefined;
      const providerEnv = { ...process.env, DEFAULT_AGENT_PROVIDER: providerId };
      const agentRegistry = createAgentProviderRegistry(loadConfig(providerEnv), providerEnv);
      return { agentRegistry, orchestrationAgent: agentRegistry.get(providerId) };
    })();
    this.agentModel =
      realAgentComposition?.orchestrationAgent.getCapabilities().models[0] ?? "mock-sites-v1";
    this.#failedCandidateEvidence = createDevelopmentFailedCandidateEvidence(config.dataRoot);
    const developmentTelemetry = createDevelopmentGenerationTelemetry();
    this.product = createMongoPersistentSitesProduct({
      // Pixabay first, then Pexels; each is off unless its SITES_*_ENABLED flag and API key are set.
      createStockImages: (searchCache) => createStockImageProviders(process.env, { searchCache }),
      ...(config.databaseUri ? { databaseUri: config.databaseUri } : {}),
      ...(mongoConnection ? { mongoConnection } : {}),
      artifactRoot: join(config.dataRoot, "artifacts"),
      executionRoot: join(config.dataRoot, "execution"),
      ...(realAgentComposition ?? {}),
      ...(this.#failedCandidateEvidence ? { failedCandidateEvidence: this.#failedCandidateEvidence } : {}),
      ...(developmentTelemetry ? { developmentTelemetry } : {}),
    });
    this.identities = new MongoIdentityRepository(this.product.database.connection);
    this.#mediaStore = new ArtifactMediaStore(this.product.artifacts);
    this.jobs = new DevJobManager(this.product.progress);
    this.previews = new DevelopmentPreviewManager(
      this.product.pipeline,
      this.product.execution,
      config.previewIdleTtlMs,
    );
    this.hosting = this.product.createHostingGateway(config.hostingHost, config.hostingPort);
    this.runtimeGateway = this.product.createRuntimeGateway(
      [...config.webOrigins, `http://${config.hostingHost}:${config.hostingPort}`],
      config.runtimeHost,
      config.runtimePort,
    );
  }
  async start() {
    if (this.#started) return;
    await mkdir(this.config.dataRoot, { recursive: true });
    await this.#failedCandidateEvidence?.prune().catch(() => console.warn("[sites] Local diagnostic cleanup unavailable"));
    try {
      await this.product.connectPersistence();
      await this.hosting.start();
      await this.runtimeGateway.start();
      this.#started = true;
      // Crash/restart reconciliation runs in the background with its own deadline,
      // so it can never block or fail normal startup.
      void this.reconcileWorkspaces().catch(() => console.warn("[sites] workspace reconciliation unavailable"));
    } catch (error) {
      // Both close operations are idempotent and prevent a partial startup from
      // leaving one of the local ports occupied.
      await Promise.allSettled([this.runtimeGateway.close(), this.hosting.close()]);
      await this.product.close();
      throw error;
    }
  }
  /** Classifies leftover execution workspaces; records orphan candidates, never deletes. */
  async reconcileWorkspaces(options: Partial<Pick<ReconcileOptions, "listProcesses" | "isProcessAlive" | "stopProcess" | "timeoutMs">> = {}) {
    const report = await reconcileExecutionWorkspaces({
      root: join(this.config.dataRoot, "execution"),
      isVersionRecoverable: async (siteId, versionId) => (await this.product.versions.getById(versionId as VersionId))?.siteId === siteId,
      ...options,
    });
    this.lastReconciliation = report;
    const { ACTIVE, RECOVERABLE, ORPHANED, UNKNOWN, stoppedProcesses, untrackedPreviewProcesses } = report.counts;
    console.info(`[sites] workspace reconciliation active=${ACTIVE} recoverable=${RECOVERABLE} orphaned=${ORPHANED} unknown=${UNKNOWN} stoppedOrphanPreviews=${stoppedProcesses} untrackedPreviews=${untrackedPreviewProcesses} processScan=${report.processScan} truncated=${report.truncated} durationMs=${report.durationMs}`);
    return report;
  }
  lastReconciliation?: ReconciliationReport;
  /** Dry-run storage plan with this server's live workspaces and pending uploads protected. Deletes nothing. */
  planStorageCleanup() {
    return planStorageCleanup({
      dataRoot: this.config.dataRoot,
      references: withLegacyStoreReferences(new MongoStorageReferenceSource(createMongoModels(this.product.database.connection), () => this.product.databaseStatus().connected, mongoPublishingReferenceReader(this.product.database.connection)), this.config.dataRoot),
      activeEnvironmentIds: new Set([...this.product.execution.activeEnvironmentIds(), ...this.previews.list().map((session) => session.environmentId)]),
      protectedAssetKeys: new Set([...this.#uploadedAssets.values()].map(({ asset }) => asset.asset.storageKey)),
    });
  }
  databaseStatus() {
    return this.product.databaseStatus();
  }
  listActiveTemplates(query: TemplateCatalogQuery) {
    return this.product.templateCatalog.listActiveTemplates(query);
  }
  getActiveTemplate(templateKey: string, version?: number) {
    return this.product.templateCatalog.getActiveTemplate(templateKey, version);
  }
  async instantiateTemplate(
    ownerId: string,
    templateKey: string,
    version?: number,
    projectName?: string,
  ) {
    const owner = this.#owner(ownerId) as UserId;
    const result = await this.product.templateInstantiation.instantiate({
      ownerId: owner,
      templateKey,
      ...(version === undefined ? {} : { version }),
      ...(projectName === undefined ? {} : { projectName }),
    });
    try {
      const preview = await this.previews.adopt(
        result.projectId,
        result.versionId,
        result.environmentId,
        result.preview,
      );
      return {
        projectId: result.projectId,
        versionId: result.versionId,
        preview: { sessionId: preview.id, url: preview.url },
      };
    } catch (cause) {
      reportTemplatePreviewFailure(templateKey, cause);
      await Promise.allSettled([
        this.product.execution.destroyEnvironment(result.environmentId),
        this.product.deleteSite(result.projectId, owner),
      ]);
      throw cause;
    }
  }
  listActiveTemplateCategories() {
    return this.product.templateCatalog.listActiveCategories();
  }
  async ingestImage(
    ownerId: string,
    upload: { readonly originalName: string; readonly mimeType: string; readonly bytes: Uint8Array },
  ) {
    const owner = this.#owner(ownerId);
    const asset = await ingestUserImage(this.#mediaStore, upload);
    this.#uploadedAssets.set(asset.id, { ownerId: owner, asset });
    return { id: asset.id, originalName: asset.originalName, mimeType: asset.mimeType, managedPath: asset.managedPath };
  }
  #assets(ownerId: string, ids: readonly string[] | undefined, referenceIds: readonly string[] = []) {
    // Another owner's upload resolves exactly like a missing one.
    const assets = (ids ?? []).map((id) => {
      const entry = this.#uploadedAssets.get(id);
      return entry?.ownerId === ownerId ? entry.asset : undefined;
    });
    if (assets.some((asset) => !asset)) throw this.#error("USER_ASSET_NOT_FOUND", "One or more selected images are no longer available");
    if (!assets.length && referenceIds.length) throw this.#error("INVALID_REQUEST", "Design references must be selected attachments");
    return assets.length ? userAssetsManifest(assets as UserProvidedAsset[], referenceIds) : undefined;
  }
  getJob(ownerId: string, jobId: string) {
    return this.jobs.getOwned(jobId, this.#owner(ownerId));
  }
  async generateRequest(ownerId: string, prompt: string, attachmentIds?: readonly string[], referenceIds: readonly string[] = [], templateReference?: TemplateReferenceSelection, generationRequestId?: string) {
    if (templateReference) return this.generate(ownerId, prompt, attachmentIds, referenceIds, templateReference, generationRequestId);
    const owner = this.#owner(ownerId);
    this.#assets(owner, attachmentIds, referenceIds);
    const claim = await claimGenerationRequest(this.product.jobs, owner, this.agentProviderId, { prompt,
      ...(generationRequestId ? { requestId: generationRequestId } : {}), attachments: attachmentIds, references: referenceIds });
    return claim.created ? this.generate(owner, prompt, attachmentIds, referenceIds, undefined, generationRequestId, claim.job) : { id: claim.job.id };
  }
  async getGenerationJob(ownerId: string, jobId: string) {
    const owner = this.#owner(ownerId), live = this.getJob(owner, jobId);
    const saved = await this.product.jobs.getById(jobId as SiteJob["id"]);
    if (!saved || saved.userId !== owner || saved.operation !== "GENERATE") return live;
    const project = await this.product.projects.getById(saved.siteId);
    const fields = await resolveTerminalJobBillingFields({ jobId: saved.id, ownerId: owner, jobs: this.product.jobs, readCanonicalQuota: this.product.readCanonicalQuota });
    return { ...(live ?? recoveredGeneration(saved, project?.latestVersionId)), generationRequestId: saved.generationRequestId, ...fields };
  }
  generate(ownerId: string, prompt: string, attachmentIds?: readonly string[], referenceIds: readonly string[] = [], templateReference?: TemplateReferenceSelection, generationRequestId?: string, generationJob?: SiteJob) {
    const owner = this.#owner(ownerId);
    const assetManifest = this.#assets(owner, attachmentIds, referenceIds);
    const selection = parseTemplateReference(templateReference);
    let attempt: { signature: string; siteId: SiteId; jobId?: string; result?: SiteGenerationResult } | undefined;
    if (selection) {
      if (!generationRequestId || !/^[a-zA-Z0-9_-]{16,80}$/.test(generationRequestId))
        throw this.#error("INVALID_REQUEST", "A valid generationRequestId is required for template reference generation");
      const key = `${owner}:${generationRequestId}`;
      const signature = createHash("sha256").update(JSON.stringify([prompt, selection, attachmentIds, referenceIds])).digest("hex");
      attempt = this.#referenceGenerations.get(key);
      if (attempt && attempt.signature !== signature)
        throw this.#error("INVALID_REQUEST", "This generation request identity belongs to a different brief or reference");
      if (attempt?.jobId) {
        const existing = this.jobs.getOwned(attempt.jobId, owner);
        if (existing && existing.status !== "FAILED") return existing;
      }
      if (!attempt) {
        if (this.#referenceGenerations.size >= 500)
          throw this.#error("DEV_JOB_BUSY", "Reference generation session capacity reached");
        attempt = { signature, siteId: randomUUID() as SiteId };
        this.#referenceGenerations.set(key, attempt);
      }
    }
    const job = this.jobs.start("GENERATE", async (onIntelligence, outerRequestId) => {
      const result = attempt?.result ?? await this.product.orchestrator.generateWebsite({
        ...(generationJob ? { generationJob } : {}),
        outerRequestId,
        userId: owner as UserId,
        prompt,
        // Planning is deterministic by default so one click spends provider
        // capacity on coding rather than on an extra planning request.
        planningMode: this.config.agentPlanningEnabled ? "agent-with-fallback" : "deterministic",
        agentProvider: this.agentProviderId,
        browserQAEnabled: true,
        retainPreview: true,
        ...(assetManifest ? { assetManifest } : {}),
        ...(selection && attempt ? { templateReference: selection, referenceGenerationSiteId: attempt.siteId } : {}),
        onIntelligence,
      });
      // Recover preview/workspace delivery without another generation or charge.
      if (attempt) attempt.result = result;
      const preview = await this.previews.adopt(result.siteId, result.versionId, result.preview.environmentId, {
        url: result.preview.url!,
        port: result.preview.port,
      });
      const billing = await resolveTerminalJobBillingFields({
        jobId: result.jobId,
        ownerId: owner,
        jobs: this.product.jobs,
        readCanonicalQuota: this.product.readCanonicalQuota,
      });
      return {
        projectId: result.siteId,
        versionId: result.versionId,
        preview: { sessionId: preview.id, url: preview.url },
        ...(billing ?? {}),
        ...(result.intelligence ? { intelligence: result.intelligence } : {}),
      };
    }, owner, generationJob?.id);
    if (attempt) attempt.jobId = job.id;
    return job;
  }
  async edit(ownerId: string, siteId: string, prompt: string, baseVersionId?: string, attachmentIds?: readonly string[], referenceIds: readonly string[] = []) {
    const owner = this.#owner(ownerId);
    const project = await this.#project(owner, siteId);
    const versionId = (baseVersionId ?? project.latestVersionId) as VersionId | undefined;
    if (!versionId) throw this.#error("VERSION_NOT_FOUND", "No base version exists");
    if (versionId !== project.latestVersionId)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    // A client-chosen base version must belong to this project, otherwise an
    // edit could restore another owner's source into this site.
    if (baseVersionId !== undefined) {
      const base = await this.product.versions.getById(versionId);
      if (!base || base.siteId !== project.id)
        throw this.#error("VERSION_NOT_FOUND", "Version not found");
    }
    const assetManifest = this.#assets(owner, attachmentIds, referenceIds);
    return this.jobs.start("EDIT", async (onIntelligence, outerRequestId) => {
      const result = await this.product.orchestrator.editWebsite({
        outerRequestId,
        userId: owner as UserId,
        siteId: siteId as SiteId,
        versionId,
        instruction: prompt,
        agentProvider: this.agentProviderId,
        agentPlanningEnabled: this.config.agentPlanningEnabled === true,
        browserQAEnabled: true,
        retainPreview: true,
        ...(assetManifest ? { assetManifest } : {}),
        onIntelligence,
      });
      const preview = await this.previews.adopt(result.siteId, result.newVersionId, result.preview.environmentId, {
        url: result.preview.url!,
        port: result.preview.port,
      });
      const billing = await resolveTerminalJobBillingFields({
        jobId: result.jobId,
        ownerId: owner,
        jobs: this.product.jobs,
        readCanonicalQuota: this.product.readCanonicalQuota,
      });
      return {
        projectId: result.siteId,
        versionId: result.newVersionId,
        ...(result.editOutcome ? { editOutcome: result.editOutcome } : {}),
        preview: { sessionId: preview.id, url: preview.url },
        ...(billing ?? {}),
        ...(result.intelligence ? { intelligence: result.intelligence } : {}),
      };
    }, owner);
  }
  async listSites(ownerId: string) {
    const projects = (await this.product.queries.listProjects(this.#owner(ownerId) as UserId)).items;
    return Promise.all(
      projects.map(async (project) => {
        const latest = project.latestVersionId
          ? await this.product.versions.getById(project.latestVersionId)
          : undefined;
        return {
          projectId: project.id,
          name: project.name,
          slug: project.slug,
          latestVersion: latest?.versionNumber,
          publishedVersionId: project.publishedVersionId,
          createdAt: project.createdAt.toISOString(),
          updatedAt: project.updatedAt.toISOString(),
          hostedUrl: project.publishedDeploymentId ? this.hosting.url(project.slug) : undefined,
        };
      }),
    );
  }
  /** Same ownership rule as every site route; another owner's site is "not owned". */
  async ownsSite(ownerId: string, siteId: string): Promise<boolean> {
    try {
      await this.#project(ownerId, siteId);
      return true;
    } catch (error) {
      if ((error as { code?: unknown }).code === "SITE_NOT_FOUND") return false;
      throw error;
    }
  }
  async siteDetail(ownerId: string, siteId: string, cursor?: string, pageSize?: string) {
    const project = await this.#project(ownerId, siteId);
    const current = project.latestVersionId
      ? await this.product.versions.getById(project.latestVersionId)
      : undefined;
    const versions = current ? [current] : [];
    const deployments = (await this.product.deployments.listBySite(project.id)).items;
    const domains = await this.product.customDomains.listForSite(project.id);
    const runtime = await this.product.siteRuntime.getRuntime(project.id);
    // Only a live preview is advertised; opening the site also refreshes its idle timer.
    const activePreview = await this.previews.active(project.id);
    const latest =
      versions.find((version) => version.id === project.latestVersionId) ?? versions.at(-1);
    return {
      project: {
        projectId: project.id,
        name: project.name,
        slug: project.slug,
        status: project.status,
        latestVersionId: project.latestVersionId,
        publishedVersionId: project.publishedVersionId,
        publishedDeploymentId: project.publishedDeploymentId,
        createdAt: project.createdAt.toISOString(),
        updatedAt: project.updatedAt.toISOString(),
      },
      capabilities: {
        runtime: runtime?.status === "ACTIVE",
        collections: runtime?.spec.collections.map(({ name }) => name) ?? [],
        auth: latest?.siteSpec?.requirements.features.includes("site authentication") ?? false,
        actions:
          latest?.siteSpec?.requirements.features
            .filter((feature) => feature.startsWith("named action:"))
            .map((feature) => feature.replace("named action: ", "")) ?? [],
      },
      plans: latest?.siteSpec
        ? {
            requirements: latest.siteSpec.requirements,
            design: latest.siteSpec.design,
            runtime: latest.siteSpec.runtime ?? { enabled: false, collections: [] },
            auth: latest.siteSpec.auth,
            integrations: latest.siteSpec.integrations,
            content: latest.siteSpec.content,
          }
        : undefined,
      versions: versions.map((version) =>
        this.#version(version, project.publishedVersionId === version.id),
      ),
      deployments: deployments.map((deployment) => ({
        deploymentId: deployment.id,
        versionId: deployment.versionId,
        status: deployment.status,
        published: project.publishedDeploymentId === deployment.id,
        createdAt: deployment.createdAt.toISOString(),
      })),
      domains: domains.map((domain) => ({
        id: domain.id,
        hostname: domain.hostname,
        status: domain.status,
      })),
      activePreview: activePreview
        ? {
            previewSessionId: activePreview.id,
            versionId: activePreview.versionId,
            previewUrl: activePreview.url,
          }
        : undefined,
      hostedUrl: project.publishedDeploymentId ? this.hosting.url(project.slug) : undefined,
      ...(await readPromptHistory(this.product.jobs.history, project, this.#owner(ownerId), cursor, pageSize)),
    };
  }
  async sourceFiles(ownerId: string, siteId: string, versionId: string, requestedPath?: string) {
    const project = await this.#project(ownerId, siteId);
    if (versionId !== project.latestVersionId)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    const version = await this.product.versions.getById(versionId as VersionId);
    if (!version || version.siteId !== siteId)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    const artifact = await this.product.artifacts.get(version.sourceArtifactRef);
    if (!artifact) throw this.#error("SOURCE_NOT_FOUND", "Source snapshot not found");
    let snapshot: SiteSourceSnapshot;
    try {
      snapshot = JSON.parse(Buffer.from(artifact).toString("utf8")) as SiteSourceSnapshot;
    } catch {
      throw this.#error("SOURCE_NOT_FOUND", "Source snapshot is unavailable");
    }
    const files = snapshot.manifest?.files?.filter((file) => safeSourcePath(file.path)) ?? [];
    if (requestedPath === undefined) {
      return {
        siteId,
        versionId,
        files: files.map((file) => ({
          path: file.path,
          sizeBytes: file.sizeBytes,
          ...(file.encoding ? { encoding: file.encoding } : {}),
        })),
      };
    }
    if (!safeSourcePath(requestedPath)) throw this.#error("INVALID_REQUEST", "Unsafe source path");
    const file = files.find((candidate) => candidate.path === requestedPath);
    if (!file) throw this.#error("SOURCE_FILE_NOT_FOUND", "Source file not found");
    const content = snapshot.files?.[requestedPath];
    if (typeof content !== "string") throw this.#error("SOURCE_FILE_NOT_FOUND", "Source file not found");
    return {
      siteId,
      versionId,
      path: requestedPath,
      sizeBytes: file.sizeBytes,
      content,
      ...(file.encoding ? { encoding: file.encoding } : {}),
    };
  }
  async renameSite(ownerId: string, siteId: string, name: string) {
    const trimmed = normalizeSiteRename(name);
    const project = await this.#project(ownerId, siteId);
    // Only the name changes; ownerId is carried over from the owner-scoped read.
    await this.product.projects.save({ ...project, name: trimmed, updatedAt: new Date() });
    return { projectId: project.id, name: trimmed };
  }
  async createPersistenceTestSite(ownerId: string, name: string) {
    const owner = this.#owner(ownerId);
    const trimmed = name.trim().slice(0, 60);
    if (!trimmed) throw this.#error("INVALID_REQUEST", "A site name is required");
    const now = new Date();
    const id = randomUUID() as SiteId;
    await this.product.projects.save({
      id,
      ownerId: owner as UserId,
      name: trimmed,
      slug: `site-${id.slice(0, 8)}`,
      status: "DRAFT",
      createdAt: now,
      updatedAt: now,
    });
    return { projectId: id, name: trimmed };
  }
  async deleteSite(ownerId: string, siteId: string) {
    const project = await this.#project(ownerId, siteId);
    if (this.jobs.hasActiveProject(project.id))
      throw this.#error("DEV_JOB_BUSY", "Wait for the active generation to finish before deleting");
    const activePreview = this.previews.list().find((session) => session.siteId === project.id);
    if (activePreview) await this.previews.stop(activePreview.id);
    await this.product.siteRuntime.deleteRuntime(project.id);
    await this.product.deleteSite(project.id, project.ownerId);
    return { deleted: true };
  }
  async startPreview(ownerId: string, siteId: string, versionId: string) {
    const project = await this.#project(ownerId, siteId);
    if (versionId !== project.latestVersionId)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    const version = await this.product.versions.getById(versionId as VersionId);
    if (!version || version.siteId !== project.id)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    let session;
    try {
      session = await this.previews.start(project.id, version.id);
    } catch (error) {
      throw this.#previewRestoreError(error);
    }
    // The URL is returned only after the preview answered readiness; internal
    // workspace paths are never exposed.
    return {
      previewSessionId: session.id,
      previewUrl: session.url,
      environmentId: session.environmentId,
    };
  }
  /** Restores the previous verified version as the new current one (saved source only; no AI, no charge). */
  async rollback(ownerId: string, siteId: string, expectedVersionId: string) {
    const project = await this.#project(ownerId, siteId);
    // A running generation/edit could commit next; its commit would then fail the
    // version check anyway, but refusing up front gives a clear answer.
    if (this.jobs.mutationRunning)
      throw this.#error("DEV_JOB_BUSY", "Another generation or edit is already running");
    const result = await this.product.pipeline.rollbackToPreviousVersion({
      siteId: project.id, ownerId: project.ownerId, expectedVersionId: expectedVersionId as VersionId,
    });
    // An open preview shows the replaced version; it is rebuilt on next open.
    const active = this.previews.list().find((session) => session.siteId === project.id);
    if (active) await this.previews.stop(active.id);
    return {
      projectId: project.id,
      versionId: result.version.id,
      versionNumber: result.version.versionNumber,
      restoredFromVersionId: result.restoredFromVersionId,
    };
  }
  async previewInspector(ownerId: string, id: string) {
    const session = await this.#ownedPreview(ownerId, id);
    // Sessions are in-memory and end on idle, process exit or server restart; the
    // saved project is unaffected and can be previewed again from its snapshot.
    if (!session) throw this.#error("PREVIEW_EXPIRED", "This preview session has ended. Start the preview again to restore the saved version.");
    const logs = await this.product.execution.readLogs(session.environmentId);
    return {
      previewSessionId: session.id,
      siteId: session.siteId,
      versionId: session.versionId,
      environmentId: session.environmentId,
      previewUrl: session.url,
      status: "RUNNING" as const,
      processCount: this.product.execution.ownedProcessCount(session.environmentId),
      createdAt: session.createdAt,
      lastAccessedAt: session.lastAccessedAt,
      logs: logs.slice(-100),
    };
  }
  async stopPreview(ownerId: string, id: string) {
    // Another owner's preview behaves exactly like a missing one.
    return (await this.#ownedPreview(ownerId, id)) ? this.previews.stop(id) : false;
  }
  async publish(ownerId: string, siteId: string, versionId: string) {
    const project = await this.#project(ownerId, siteId);
    if (versionId !== project.latestVersionId)
      throw this.#error("VERSION_NOT_FOUND", "Version not found");
    const deployment = await this.product.deploymentService.deploy({
      siteId: project.id,
      versionId: versionId as VersionId,
    });
    await this.product.deploymentService.publish(deployment);
    return {
      deploymentId: deployment.id,
      versionId: deployment.versionId,
      hostedUrl: this.hosting.url(project.slug),
    };
  }
  async unpublish(ownerId: string, siteId: string) {
    const project = await this.#project(ownerId, siteId);
    await this.product.deploymentService.unpublish(project.id);
    return { unpublished: true };
  }
  async runtimeInspector(ownerId: string, siteId: string) {
    const project = await this.#project(ownerId, siteId);
    const runtime = await this.product.siteRuntime.getRuntime(project.id);
    if (!runtime) return { enabled: false, collections: [] };
    return {
      enabled: true,
      schemaVersion: runtime.schemaVersion,
      collections: await Promise.all(
        runtime.spec.collections.map(async (collection) => ({
          name: collection.name,
          fields: collection.fields.map(({ name, type, required }) => ({
            name,
            type,
            required: Boolean(required),
          })),
          access: collection.access ?? {},
          recordCount: (
            await this.product.siteRuntime.listRecords(project.id, collection.name, { limit: 1 })
          ).total,
        })),
      ),
    };
  }
  async close() {
    if (!this.#started) {
      await this.previews.close();
      await this.product.close();
      return;
    }
    await this.previews.close();
    await this.runtimeGateway.close();
    await this.hosting.close();
    await this.product.close();
    this.#started = false;
  }
  async resetForTests() {
    await this.close();
    await rm(this.config.dataRoot, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 100,
    });
  }
  /** Cross-owner access is indistinguishable from a missing site (404). */
  async #project(ownerId: string, siteId: string) {
    const project = await this.product.projects.getOwnedById(siteId as SiteId, this.#owner(ownerId));
    if (!project) throw this.#error("SITE_NOT_FOUND", "Site not found");
    return project;
  }
  async #ownedPreview(ownerId: string, id: string) {
    const session = this.previews.list().find((candidate) => candidate.id === id);
    if (!session) return undefined;
    try {
      await this.#project(ownerId, session.siteId);
    } catch (error) {
      if ((error as { code?: unknown }).code === "SITE_NOT_FOUND") return undefined;
      throw error;
    }
    return this.previews.resolve(id);
  }
  /** Saved-source problems and restore failures are distinct, user-safe codes; details stay in server logs. */
  #previewRestoreError(error: unknown) {
    const code = (error as { code?: unknown }).code;
    if (code === "SITE_NOT_FOUND" || code === "VERSION_NOT_FOUND") return error;
    console.warn("[sites] preview restore failed", { code: typeof code === "string" ? code : "UNKNOWN" });
    return code === "ARTIFACT_NOT_FOUND" || code === "ARTIFACT_INTEGRITY_FAILED"
      ? this.#error("PREVIEW_SOURCE_UNAVAILABLE", "The saved source for this version is missing or failed integrity verification, so it cannot be previewed.")
      : this.#error("PREVIEW_RESTORE_FAILED", "The saved version could not be started for preview. Please try again.");
  }
  #owner(ownerId: string) {
    if (typeof ownerId !== "string" || !ownerId)
      throw this.#error("AUTHENTICATION_REQUIRED", "An authenticated owner is required");
    return ownerId;
  }
  #version(
    version: Awaited<ReturnType<typeof this.product.versions.getById>> extends infer T
      ? Exclude<T, undefined>
      : never,
    published: boolean,
  ) {
    return {
      versionId: version.id,
      versionNumber: version.versionNumber,
      createdAt: version.createdAt.toISOString(),
      buildStatus: version.buildStatus,
      browserQAStatus: version.browserQAStatus,
      runtimeSchemaVersion: version.runtimeSchemaVersion,
      published,
    };
  }
  #error(code: string, message: string) {
    return Object.assign(new Error(message), { code });
  }
}

function safeSourcePath(value: string): boolean {
  return Boolean(
    value &&
      !value.includes("\\") &&
      !value.startsWith("/") &&
      !value.split("/").includes("..") &&
      !value.split("/").some((part) => /^\.env(?:\.|$)/i.test(part)) &&
      !/^(?:node_modules|dist)(?:\/|$)/i.test(value),
  );
}
