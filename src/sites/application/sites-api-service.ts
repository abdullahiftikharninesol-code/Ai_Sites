import type { createMongoPersistentSitesProduct } from "../generation/create-mongo-persistent-sites-product.js";
import type { JobId, SiteId, UserId, VersionId } from "../../shared/types.js";
import type { SiteJob } from "../domain/entities.js";
import type { ArtifactStore } from "../../persistence/artifact-store.js";
import type { InMemoryProgressBus } from "./progress.js";
import { parseTemplateReference } from "../../templates/application/template-design-context.js";
import { newSitesApiOperation, type SitesApiOperation, type SitesApiOperationStore } from "./sites-api-operations.js";
import { ArtifactMediaStore } from "../assets/media-store.js";
import { ingestUserImage, userAssetsManifest, type UserImageUpload, type UserProvidedAsset } from "../assets/user-asset-ingestion.js";

export type SitesApiProduct = Pick<ReturnType<typeof createMongoPersistentSitesProduct>,
  "projects" | "versions" | "jobs" | "orchestrator" | "pipeline" | "templateInstantiation" | "execution" | "readCanonicalQuota" | "recoverBilling"> & {
    readonly artifacts: ArtifactStore;
    readonly progress?: Pick<InMemoryProgressBus, "subscribe">;
  };
export interface SitesApiAssets {
  save(ownerId: string, asset: UserProvidedAsset): Promise<void>;
  get(ownerId: string, id: string): Promise<UserProvidedAsset | undefined>;
}
/** Trusted infrastructure probes, never HTTP claims or environment-only assertions of durability. */
export interface SitesApiSafety {
  storage(): Promise<boolean>;
  execution(): Promise<boolean>;
}
export interface SitesApiPreviews {
  start(ownerId: string, siteId: string, versionId: string): Promise<{ previewSessionId: string; previewUrl: string }>;
  get(ownerId: string, sessionId: string): Promise<unknown>;
  stop(ownerId: string, sessionId: string): Promise<unknown>;
  close(): Promise<void>;
}
const fail = (code: string) => Object.assign(new Error(code), { code });
const publicFailure = (error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && ["INSUFFICIENT_CREDITS", "CREDIT_LIMIT_REACHED", "MODEL_CREDIT_RATE_NOT_FOUND", "CREDIT_QUOTA_NOT_FOUND", "CREDIT_BILLING_NOT_ENABLED", "BILLING_USAGE_UNAVAILABLE", "BILLING_MODEL_MISMATCH", "BILLING_UNAVAILABLE", "VERSION_CONFLICT", "VERSION_NOT_FOUND"].includes(code) ? code : "OPERATION_FAILED";
};

/** Authenticated HTTP orchestration only. Billing, caching, source commits and rollback remain in the existing product. */
export class SitesApiService {
  readonly #active = new Map<string, Promise<void>>();
  #closing = false;
  #recoveryTimer: ReturnType<typeof setInterval> | undefined;
  #recovery: Promise<unknown> | undefined;
  constructor(readonly product: SitesApiProduct, readonly operations: SitesApiOperationStore, readonly options: {
    readonly providerId: string;
    readonly safety: SitesApiSafety;
    readonly assets: SitesApiAssets;
    readonly previews?: SitesApiPreviews;
  }) {}
  async start() {
    if (this.#closing || this.#recoveryTimer) return;
    const recover = () => {
      if (this.#closing || this.#recovery) return;
      this.#recovery = this.ready("storage").then(() => this.product.recoverBilling())
        .catch(() => undefined).finally(() => { this.#recovery = undefined; });
    };
    recover();
    await this.#recovery;
    this.#recoveryTimer = setInterval(recover, 60_000);
    this.#recoveryTimer.unref();
  }
  async ready(kind: "storage" | "execution" = "execution") {
    if (this.#closing || !await this.options.safety.storage()) throw fail("PROJECT_STORAGE_UNAVAILABLE");
    if (kind === "execution" && !await this.options.safety.execution()) throw fail("PROJECT_EXECUTION_UNAVAILABLE");
  }
  async owned(ownerId: string, siteId: string) {
    const project = await this.product.projects.getOwnedById(siteId as SiteId, ownerId);
    if (!project || project.ownerId !== ownerId) throw fail("SITE_NOT_FOUND");
    return project;
  }
  async #manifest(ownerId: string, attachments: readonly string[], references: readonly string[]) {
    const assets = await Promise.all(attachments.map(id => this.options.assets.get(ownerId, id)));
    if (assets.some(asset => !asset)) throw fail("USER_ASSET_NOT_FOUND");
    if (references.some(id => !attachments.includes(id))) throw fail("INVALID_REQUEST");
    return assets.length ? userAssetsManifest(assets as UserProvidedAsset[], references) : undefined;
  }
  async upload(ownerId: string, upload: UserImageUpload) {
    await this.ready("storage");
    const asset = await ingestUserImage(new ArtifactMediaStore(this.product.artifacts), upload);
    await this.options.assets.save(ownerId, asset);
    return { id: asset.id, originalName: asset.originalName, mimeType: asset.mimeType, managedPath: asset.managedPath };
  }
  async submit(ownerId: string, kind: SitesApiOperation["kind"], input: {
    prompt: string; requestId?: string; baseVersionId?: string; attachments: readonly string[]; references: readonly string[]; templateReference?: unknown;
  }, siteId?: string) {
    await this.ready();
    const selection = parseTemplateReference(input.templateReference);
    const assetManifest = await this.#manifest(ownerId, input.attachments, input.references);
    const project = siteId ? await this.owned(ownerId, siteId) : undefined;
    const operation = newSitesApiOperation(ownerId, kind, { ...input, templateReference: selection }, siteId);
    const existing = await this.operations.get(operation._id, ownerId);
    if (existing) {
      if (existing.fingerprint !== operation.fingerprint) throw fail("REQUEST_ID_CONFLICT");
      return { jobId: existing._id, ...(siteId ? { projectId: siteId } : {}) };
    }
    if (kind === "EDIT" && (!project?.latestVersionId || input.baseVersionId && input.baseVersionId !== project.latestVersionId)) throw fail("VERSION_NOT_FOUND");
    if (this.#active.size >= 4) throw fail("PROJECT_OPERATION_BUSY");
    if (!await this.operations.claim(operation)) {
      const winner = await this.operations.get(operation._id, ownerId);
      if (!winner || winner.fingerprint !== operation.fingerprint) throw fail("REQUEST_ID_CONFLICT");
      return { jobId: operation._id, ...(siteId ? { projectId: siteId } : {}) };
    }
    let generationJob: SiteJob | undefined;
    if (kind === "GENERATE") {
      const now = new Date();
      generationJob = { id: operation._id as JobId, siteId: operation._id as SiteId, userId: ownerId as UserId,
        operation: "GENERATE", provider: this.options.providerId, prompt: input.prompt, generationRequestId: operation.requestId,
        generationFingerprint: operation.fingerprint, status: "QUEUED", stage: "QUEUED", billingStatus: "NOT_CHARGED",
        logicalCalls: 0, physicalRequests: 0, retries: 0, modelOutputReceived: false, websiteGenerated: false, createdAt: now, updatedAt: now };
      try {
        if (!this.product.jobs.claimGeneration || !await this.product.jobs.claimGeneration(generationJob)) throw fail("SERVICE_UNAVAILABLE");
      } catch (error) {
        await this.operations.finish(operation._id, ownerId, { status: "FAILED", errorCode: "SERVICE_UNAVAILABLE" });
        throw error;
      }
    }
    const run = async () => {
      try {
        if (kind === "GENERATE") {
          const result = await this.product.orchestrator.generateWebsite({ userId: ownerId as UserId, prompt: input.prompt,
            agentProvider: this.options.providerId, planningMode: "deterministic", retainPreview: false, browserQAEnabled: true,
            generationJob: generationJob!, outerRequestId: operation._id, ...(assetManifest ? { assetManifest } : {}),
            ...(selection ? { templateReference: selection, referenceGenerationSiteId: generationJob!.siteId } : {}) });
          await this.operations.finish(operation._id, ownerId, { status: "SUCCEEDED", siteId: result.siteId, versionId: result.versionId });
        } else {
          const result = await this.product.orchestrator.editWebsite({ userId: ownerId as UserId, siteId: project!.id,
            versionId: project!.latestVersionId!, instruction: input.prompt, agentProvider: this.options.providerId,
            jobId: operation._id as JobId, outerRequestId: operation._id, retainPreview: false, browserQAEnabled: true,
            ...(assetManifest ? { assetManifest } : {}) });
          await this.operations.finish(operation._id, ownerId, { status: "SUCCEEDED", siteId: result.siteId,
            versionId: result.newVersionId, ...(result.editOutcome ? { editOutcome: result.editOutcome } : {}) });
        }
      } catch (error) {
        // A source/ledger commit may already have succeeded. Status reads prefer durable job state.
        await this.operations.finish(operation._id, ownerId, { status: "FAILED", errorCode: publicFailure(error) });
      }
    };
    const heartbeat = setInterval(() => { void this.operations.heartbeat(operation._id, ownerId, new Date(Date.now() + 90_000)).catch(() => undefined); }, 30_000);
    heartbeat.unref();
    const unsubscribe = this.product.progress?.subscribe(event => {
      if (event.jobId === operation._id) void this.operations.heartbeat(operation._id, ownerId, new Date(Date.now() + 90_000),
        { stage: event.state, progress: event.progress }).catch(() => undefined);
    });
    const task = Promise.resolve().then(run).catch(() => undefined).finally(() => { unsubscribe?.(); clearInterval(heartbeat); this.#active.delete(operation._id); });
    this.#active.set(operation._id, task);
    return { jobId: operation._id, ...(siteId ? { projectId: siteId } : {}) };
  }
  async job(ownerId: string, id: string) {
    const operation = await this.operations.get(id, ownerId);
    if (!operation) throw fail("JOB_NOT_FOUND");
    const job = await this.product.jobs.getById(id as JobId);
    if (job && job.userId !== ownerId) throw fail("JOB_NOT_FOUND");
    const running = this.#active.has(id) || operation.status === "QUEUED" && operation.leaseUntil.getTime() > Date.now();
    const success = operation.status === "SUCCEEDED" || job?.status === "SUCCEEDED" && !running;
    const status = success ? "SUCCEEDED" : running ? job?.status === "RUNNING" ? "RUNNING" : "QUEUED" : "FAILED";
    const siteId = job?.siteId ?? operation.siteId;
    const subscriberQuota = job?.billingStatus === "CHARGED" ? await this.product.readCanonicalQuota(ownerId).catch(() => undefined) : undefined;
    return { id, historyJobId: job?.id, operation: operation.kind, status, currentStage: running ? operation.stage ?? job?.stage ?? status : job?.stage ?? status,
      ...(siteId ? { projectId: siteId } : {}), versionId: operation.versionId ?? (success && operation.kind === "GENERATE" && siteId ? `${siteId}:v1` : undefined),
      ...(operation.kind === "GENERATE" ? { generationRequestId: operation.requestId } : { editRequestId: operation.requestId }),
      ...(job ? { billingStatus: job.billingStatus, creditsCharged: job.creditsCharged } : {}),
      ...(subscriberQuota ? { subscriberQuota } : {}), ...(operation.editOutcome ? { editOutcome: operation.editOutcome } : {}),
      ...(status === "FAILED" ? { error: { code: operation.errorCode ?? (job?.status === "FAILED" ? publicFailure({ code: job.errorCode }) : "PROCESS_INTERRUPTED"), message: "The operation did not complete. This request will not invoke AI again." } } : {}),
      createdAt: operation.createdAt.toISOString(), updatedAt: (job?.updatedAt ?? operation.createdAt).toISOString(),
      events: running && operation.stage ? [{ type: `WORKFLOW_${operation.stage}`, stage: operation.stage, progress: operation.progress,
        message: "Website operation in progress", timestamp: (job?.updatedAt ?? operation.createdAt).toISOString() }] : [],
    };
  }
  async instantiate(ownerId: string, templateKey: string, version?: number, projectName?: string) {
    await this.ready();
    const result = await this.product.templateInstantiation.instantiate({ ownerId: ownerId as UserId, templateKey,
      ...(version === undefined ? {} : { version }), ...(projectName === undefined ? {} : { projectName }) });
    // The existing instantiator returns an internal preview; never advertise it through production HTTP.
    await this.product.execution.destroyEnvironment(result.environmentId);
    return { projectId: result.projectId, versionId: result.versionId };
  }
  async rollback(ownerId: string, siteId: string, expectedVersionId: string) {
    await this.ready("storage");
    const project = await this.owned(ownerId, siteId);
    const result = await this.product.pipeline.rollbackToPreviousVersion({ siteId: project.id, ownerId: project.ownerId, expectedVersionId: expectedVersionId as VersionId });
    return { projectId: project.id, versionId: result.version.id, versionNumber: result.version.versionNumber, restoredFromVersionId: result.restoredFromVersionId };
  }
  async startPreview(ownerId: string, siteId: string, versionId: string) {
    await this.ready();
    const project = await this.owned(ownerId, siteId);
    const version = await this.product.versions.getById(versionId as VersionId);
    if (!version || version.siteId !== project.id || version.id !== project.latestVersionId) throw fail("VERSION_NOT_FOUND");
    if (!this.options.previews) throw fail("PROJECT_EXECUTION_UNAVAILABLE");
    const result = await this.options.previews.start(ownerId, siteId, versionId);
    const url = new URL(result.previewUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.hostname === "localhost" || url.hostname === "127.0.0.1") throw fail("PROJECT_EXECUTION_UNAVAILABLE");
    return result;
  }
  async close() {
    this.#closing = true;
    if (this.#recoveryTimer) clearInterval(this.#recoveryTimer);
    await Promise.allSettled([...this.#active.values(), ...(this.#recovery ? [this.#recovery] : [])]);
    await this.options.previews?.close();
  }
}
