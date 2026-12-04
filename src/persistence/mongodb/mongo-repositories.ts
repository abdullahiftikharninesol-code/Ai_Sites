import { createHash } from "node:crypto";
import { CACHE_NUMBER_FIELDS, CACHE_STRING_FIELDS, reportedCacheUsage } from "../../agents/cache-usage.js";
import type { ClientSession } from "mongoose";
import { ApplicationError } from "../../app/errors/application-error.js";
import type { ArtifactStore } from "../artifact-store.js";
import type {
  SiteSourceManifest,
  SiteSourceSnapshot,
} from "../../sites/generation/source-snapshot.js";
import type { SiteJob, SiteProject, SiteVersion } from "../../sites/domain/entities.js";
import type { DeploymentId, JobId, SiteId, UserId, VersionId } from "../../shared/types.js";
import type {
  SiteJobChargeIntent,
  SiteJobRepository,
  SiteProjectRepository,
  SiteVersionRepository,
} from "../repositories.js";
import type { SiteVersionCommitOptions, SiteVersionCommitter, UnnumberedSiteVersion } from "../version-committer.js";
import type { VersionArtifactPruner } from "../version-retention.js";
import type { MongoModels, MongoSiteJobRecord, MongoSiteProjectRecord } from "./mongo-models.js";
import { mongoPromptHistory } from "./mongo-prompt-history.js";
import { SiteSourceSnapshotService } from "../../sites/generation/source-snapshot.js";

interface LegacyMongoCurrentFile {
  readonly path: string;
  readonly content: string;
  readonly encoding?: "base64";
}

interface LegacyMongoSiteProjectRecord extends MongoSiteProjectRecord {
  readonly currentFiles?: readonly LegacyMongoCurrentFile[];
}

interface PublicationState {
  readonly versionId: VersionId;
  readonly deploymentId: DeploymentId;
}

/** Runtime-only state that deliberately does not expand the MongoDB schema. */
export class MongoRuntimeState {
  readonly publications = new Map<SiteId, PublicationState>();
  readonly versions = new Map<SiteId, SiteVersion>();
}

const writeError = (message: string, cause: unknown): never => {
  throw new ApplicationError("PERSISTENCE_WRITE_FAILED", message, { cause });
};

const slugFor = (siteId: string): string => `site-${siteId.slice(0, 8)}`;
const versionIdFor = (siteId: string, versionNumber: number): VersionId =>
  `${siteId}:v${versionNumber}` as VersionId;
const sourceRefFor = (siteId: string): string => `sites/${siteId}/current/source.json`;
const manifestRefFor = (siteId: string): string => `sites/${siteId}/current/manifest.json`;

export const projectFrom = (record: MongoSiteProjectRecord, state: MongoRuntimeState): SiteProject => {
  const publication = state.publications.get(record._id as SiteId);
  return {
    id: record._id as SiteId,
    ownerId: record.ownerId as UserId,
    name: record.name,
    originalPrompt: record.originalPrompt,
    versionNumber: record.versionNumber,
    ...(record.lastOperation ? { lastOperation: record.lastOperation } : {}),
    ...(record.lastEditPrompt ? { lastEditPrompt: record.lastEditPrompt } : {}),
    slug: slugFor(record._id),
    status: record.status as SiteProject["status"],
    ...(record.versionNumber > 0
      ? { latestVersionId: versionIdFor(record._id, record.versionNumber) }
      : {}),
    ...(publication
      ? {
          publishedVersionId: publication.versionId,
          publishedDeploymentId: publication.deploymentId,
        }
      : {}),
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
};

export class MongoSiteProjectRepository implements SiteProjectRepository {
  constructor(
    private readonly models: MongoModels,
    private readonly state = new MongoRuntimeState(),
  ) {}

  async getById(id: SiteId) {
    const record = await this.models.projects.findById(id).lean().exec();
    return record ? projectFrom(record, this.state) : undefined;
  }

  /** User-facing lookup: the project only resolves for its owner. */
  async getOwnedById(id: SiteId, ownerId: string) {
    const record = await this.models.projects.findOne({ _id: id, ownerId }).lean().exec();
    return record ? projectFrom(record, this.state) : undefined;
  }

  async getBySlug(slug: string) {
    const records = await this.models.projects.find({}).lean().exec();
    const record = records.find((item) => slugFor(item._id) === slug);
    return record ? projectFrom(record, this.state) : undefined;
  }

  async save(project: SiteProject) {
    try {
      await this.models.projects
        .updateOne(
          { _id: project.id },
          {
            $set: {
              ownerId: project.ownerId,
              name: project.name,
              originalPrompt: project.originalPrompt ?? "",
              status: project.status,
              updatedAt: project.updatedAt,
            },
            $setOnInsert: {
              _id: project.id,
              versionNumber: 0,
              createdAt: project.createdAt,
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (cause) {
      writeError("Unable to save site project", cause);
    }
  }

  async listByOwner(ownerId: string) {
    try {
      const records = await this.models.projects
        .find({ ownerId })
        .sort({ updatedAt: -1 })
        .lean()
        .exec();
      return { items: records.map((record) => projectFrom(record, this.state)) };
    } catch (cause) {
      throw new ApplicationError("PERSISTENCE_READ_FAILED", "Unable to list site projects", {
        cause,
      });
    }
  }

  async setPublication(
    siteId: SiteId,
    publication?: { readonly versionId: VersionId; readonly deploymentId: DeploymentId },
  ) {
    if (!(await this.models.projects.exists({ _id: siteId })))
      throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
    if (publication) this.state.publications.set(siteId, publication);
    else this.state.publications.delete(siteId);
  }
}

/** Adapts version-shaped internal contracts to the one current project snapshot. */
export class MongoSiteVersionRepository implements SiteVersionRepository {
  constructor(
    private readonly models: MongoModels,
    private readonly artifacts: ArtifactStore,
    private readonly state = new MongoRuntimeState(),
  ) {}

  async getById(id: VersionId) {
    const parsed = parseVersionId(id);
    if (!parsed) return undefined;
    const record = await this.models.projects.findById(parsed.siteId).lean().exec();
    if (!record || record.versionNumber < 1) return undefined;
    if (record.versionNumber === parsed.versionNumber) return this.#current(record);
    // The one retained previous verified version (one-step recovery); older
    // versions are intentionally not addressable in the current-state model.
    const previous = record.previousVersion;
    if (previous?.versionNumber !== parsed.versionNumber) return undefined;
    const version: SiteVersion = {
      id: versionIdFor(record._id, previous.versionNumber),
      siteId: record._id as SiteId,
      versionNumber: previous.versionNumber,
      sourceArtifactRef: previous.sourceArtifactRef,
      ...(previous.sourceStorage ? { sourceSha256: previous.sourceStorage.sha256 } : {}),
      ...(previous.sourceManifestRef ? { sourceManifestRef: previous.sourceManifestRef } : {}),
      buildStatus: "SUCCEEDED",
      browserQAStatus: "PASSED",
      createdAt: new Date(previous.updatedAt),
    };
    return version;
  }

  async save(version: SiteVersion) {
    const project = await new MongoSiteProjectRepository(this.models).getById(version.siteId);
    if (!project) throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
    await new MongoSiteVersionCommitter(this.models, this.artifacts, this.state).commit(
      project, version, version.versionNumber,
    );
  }

  async listBySite(siteId: SiteId) {
    const record = await this.models.projects.findById(siteId).lean().exec();
    if (!record || record.versionNumber < 1) return { items: [] };
    return { items: [await this.#current(record)] };
  }

  async #current(record: MongoSiteProjectRecord): Promise<SiteVersion> {
    const snapshot = await readSnapshot(this.artifacts, sourceArtifactRefFrom(record), record.sourceStorage?.sha256);
    const cached = this.state.versions.get(record._id as SiteId);
    if (cached?.id === versionIdFor(record._id, record.versionNumber)) return cloneVersion(cached);
    return {
      ...versionFrom(record),
      technicalProfileId: snapshot.manifest.technicalProfileId,
      templateId: snapshot.manifest.templateId,
      templateVersion: snapshot.manifest.templateVersion,
    };
  }
}

export class MongoSiteVersionCommitter implements SiteVersionCommitter {
  constructor(
    private readonly models: MongoModels,
    private readonly artifacts: ArtifactStore,
    private readonly state = new MongoRuntimeState(),
    /** Optional rolling retention of version files; metadata already keeps current + previous. */
    private readonly pruner?: VersionArtifactPruner,
  ) {}

  async commit(
    project: SiteProject,
    draft: UnnumberedSiteVersion,
    expectedNumber?: number,
    options: SiteVersionCommitOptions = {},
  ): Promise<SiteVersion> {
    try {
      if (draft.siteId !== project.id)
        throw new ApplicationError("VERSION_NOT_FOUND", "Version does not belong to this project");
      if (draft.buildStatus !== "SUCCEEDED" || draft.browserQAStatus === "FAILED")
        throw new ApplicationError("VALIDATION_FAILED", "Only successful candidates can be committed");
      const receipt = await this.artifacts.getMetadata?.(draft.sourceArtifactRef);
      if (receipt?.storageProvider === "gcs" && (!draft.sourceArtifactRef.startsWith(`sites/${project.id}/versions/`) ||
        !draft.sourceArtifactRef.endsWith("/source/source.json") || draft.sourceManifestRef && draft.sourceManifestRef !== draft.sourceArtifactRef.replace(/source\.json$/, "manifest.json")))
        throw new ApplicationError("VERSION_NOT_FOUND", "Source artifact does not belong to this project");
      const snapshot = await readSnapshot(this.artifacts, draft.sourceArtifactRef, receipt?.sha256);
      if (receipt?.storageProvider === "gcs") await new SiteSourceSnapshotService(this.artifacts).verify(draft.sourceArtifactRef);
      const sourceManifestRef = await ensureLocalManifest(
        this.artifacts, draft.sourceArtifactRef, draft.sourceManifestRef, snapshot,
      );
      if (receipt?.storageProvider === "gcs") {
        const manifest = await this.artifacts.get(sourceManifestRef);
        if (!manifest || createHash("sha256").update(manifest).digest("hex") !== createHash("sha256").update(JSON.stringify(snapshot.manifest)).digest("hex"))
          throw new ApplicationError("ARTIFACT_INTEGRITY_FAILED", "Source manifest does not match the committed snapshot");
      }
      const current = await this.models.projects.findById(project.id).lean().exec();
      if (!current || current.ownerId !== project.ownerId)
        throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
      if (current.sourceStorage && receipt?.storageProvider !== "gcs")
        throw new ApplicationError("PROVIDER_CONFIGURATION_ERROR", "A durable project cannot fall back to local source storage");
      const versionNumber = current.versionNumber + 1;
      if (
        (expectedNumber !== undefined && expectedNumber !== versionNumber) ||
        project.latestVersionId !== (
          current.versionNumber > 0 ? versionIdFor(project.id, current.versionNumber) : undefined
        )
      )
        throw new ApplicationError(
          "PERSISTENCE_TRANSACTION_FAILED",
          "Current site changed while saving the generated result",
        );
      const operation = current.versionNumber === 0 ? "GENERATE" : options.operation ?? "EDIT";
      const set: Record<string, unknown> = {
        sourceArtifactRef: draft.sourceArtifactRef,
        sourceManifestRef,
        status: "ACTIVE",
        versionNumber,
        lastOperation: operation,
        updatedAt: new Date(),
      };
      if (receipt?.storageProvider === "gcs") {
        if (!receipt.storageBucket || !receipt.storageKey || !receipt.generation || !receipt.sha256)
          throw new ApplicationError("ARTIFACT_INTEGRITY_FAILED", "Durable source receipt is incomplete");
        set.sourceStorage = { provider: "gcs", bucket: receipt.storageBucket, object: receipt.storageKey, generation: receipt.generation, sha256: receipt.sha256 };
      }
      // Retain the replaced verified version in the same compare-and-swap, so a
      // one-step rollback never depends on a separate (non-atomic) write.
      if (current.versionNumber > 0)
        set.previousVersion = {
          versionNumber: current.versionNumber,
          sourceArtifactRef: sourceArtifactRefFrom(current),
          sourceManifestRef: sourceManifestRefFrom(current),
          ...(current.sourceStorage ? { sourceStorage: current.sourceStorage } : {}),
          updatedAt: current.updatedAt,
        };
      const update: Record<string, unknown> = { $set: set };
      if (operation !== "GENERATE") set.lastEditPrompt = project.lastEditPrompt ?? "";
      else {
        set.name = project.name;
        update.$unset = { lastEditPrompt: 1 };
      }
      // Publish the validated candidate with one document-level compare-and-swap.
      // Never read/write/backfill historical records or initialize their indexes.
      const publish = (session?: ClientSession) => this.models.projects.findOneAndUpdate(
        { _id: project.id, ownerId: project.ownerId, versionNumber: current.versionNumber },
        update,
        { returnDocument: "after", ...(session ? { session } : {}) },
      ).lean().exec();
      const intent = options.billingJob ?? options.generationJob;
      let updated: MongoSiteProjectRecord | null = null;
      if (intent?.billingStatus === "PENDING") {
        if ((intent.operation === "GENERATE" ? versionNumber !== 1 : versionNumber < 2) || intent.siteId !== project.id || intent.userId !== project.ownerId || intent.status !== "SUCCEEDED" || !intent.websiteGenerated)
          throw new ApplicationError("PERSISTENCE_TRANSACTION_FAILED", "Invalid generation usage commit");
        const session = await this.models.projects.db.startSession();
        try {
          await session.withTransaction(async () => {
            updated = await publish(session);
            if (!updated) throw new ApplicationError("PERSISTENCE_TRANSACTION_FAILED", "Generation changed while saving");
            await new MongoSiteJobRepository(this.models).save(intent, session);
          }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary" });
        } finally { await session.endSession(); }
      } else updated = await publish();
      if (!updated)
        throw new ApplicationError(
          "PERSISTENCE_TRANSACTION_FAILED",
          "Current site changed while saving the generated result",
        );
      // The parent is exactly the version retained as previousVersion above.
      const version: SiteVersion = {
        ...draft, id: versionIdFor(project.id, versionNumber), versionNumber, sourceManifestRef,
        ...(receipt?.storageProvider === "gcs" ? { sourceSha256: receipt.sha256 } : {}),
        ...(current.versionNumber > 0 ? { parentVersionId: versionIdFor(project.id, current.versionNumber) } : {}),
      };
      this.state.versions.set(project.id, cloneVersion(version));
      // Only after the compare-and-swap succeeded: the version that left the
      // retained pair (current + previous) may now lose its files. Never fails the save.
      if (this.pruner && current.previousVersion)
        await this.pruner.pruneDropped({
          siteId: project.id,
          droppedSourceRef: current.previousVersion.sourceArtifactRef,
          retainedSourceRefs: [draft.sourceArtifactRef, sourceArtifactRefFrom(current)],
        }).catch(() => undefined);
      return version;
    } catch (cause) {
      if (cause instanceof ApplicationError) throw cause;
      throw new ApplicationError(
        "PERSISTENCE_TRANSACTION_FAILED", "Unable to atomically replace current site state", { cause },
      );
    }
  }
}

export class MongoSiteJobRepository implements SiteJobRepository {
  constructor(private readonly models: MongoModels) {}
  get history() { return mongoPromptHistory(this.models.jobs.db); }

  async getById(id: JobId) {
    const record = await this.models.jobs.findOne({ jobId: id }).lean().exec();
    return record ? jobFrom(record) : undefined;
  }

  async save(job: SiteJob, session?: ClientSession) {
    try {
      const set: Record<string, unknown> = {
        projectId: job.siteId,
        ownerId: job.userId,
        operation: job.operation,
        status: job.status,
        stage: job.stage,
        provider: job.provider,
        logicalCalls: job.logicalCalls,
        physicalRequests: job.physicalRequests,
        retries: job.retries,
        modelOutputReceived: job.modelOutputReceived,
        websiteGenerated: job.websiteGenerated,
        billingStatus: job.billingStatus,
        updatedAt: job.updatedAt,
      };
      const unset: Record<string, 1> = {};
      for (const key of [
        "model",
        "inputTokens",
        "cachedInputTokens",
        ...CACHE_NUMBER_FIELDS,
        ...CACHE_STRING_FIELDS,
        "cacheCreditPolicy",
        "outputTokens",
        "reasoningTokens",
        "totalTokens",
        "billableInputTokens",
        "billableOutputTokens",
        "billableTokens",
        "creditsPer500Tokens",
        "creditsCharged",
        "creditsCalculated",
        "creditsReserved",
        "billingErrorCode",
        "billingAttemptId",
        "billingClaimedAt",
        "chargedAt",
        "errorCode",
        "errorMessage",
        "retryable",
      ] as const) {
        const value = job[key];
        if (value === undefined) unset[key] = 1;
        else set[key] = value;
      }
      await this.models.jobs
        .updateOne(
          { jobId: job.id, ...(job.billingStatus !== "CHARGED" ? {
            billingStatus: { $nin: job.billingStatus === "NOT_CHARGED" ? ["PENDING", "CHARGED"] : ["CHARGED"] },
          } : {}) },
          {
            $set: set,
            // The submitted prompt is recorded once, with the job, and never rewritten by later status or billing saves.
            $setOnInsert: {
              jobId: job.id,
              createdAt: job.createdAt,
              ...(job.prompt !== undefined ? { prompt: job.prompt } : {}),
              ...(job.attachmentCount !== undefined ? { attachmentCount: job.attachmentCount } : {}),
              ...(job.generationRequestId ? { generationRequestId: job.generationRequestId, generationFingerprint: job.generationFingerprint } : {}),
            },
            ...(Object.keys(unset).length ? { $unset: unset } : {}),
          },
          { upsert: true, ...(session ? { session } : {}) },
        )
        .exec();
    } catch (cause) {
      if (!session) {
        const current = await this.getById(job.id).catch(() => undefined);
        if (current?.billingStatus === "CHARGED" || current?.billingStatus === "PENDING" && job.billingStatus === "NOT_CHARGED") return;
      }
      writeError("Unable to save site job", cause);
    }
  }

  async claimGeneration(job: SiteJob) {
    const result = await this.models.jobs.updateOne({ jobId: job.id }, { $setOnInsert: {
      jobId: job.id, projectId: job.siteId, ownerId: job.userId, operation: "GENERATE", prompt: job.prompt,
      provider: job.provider, status: "QUEUED", stage: "QUEUED", billingStatus: "NOT_CHARGED",
      generationRequestId: job.generationRequestId, generationFingerprint: job.generationFingerprint,
      logicalCalls: 0, physicalRequests: 0, retries: 0, modelOutputReceived: false, websiteGenerated: false,
      createdAt: job.createdAt, updatedAt: job.updatedAt,
    } }, { upsert: true }).exec();
    return result.upsertedCount === 1;
  }
  async claimBilling(id: JobId, intent?: SiteJobChargeIntent) {
    try {
      const recorded = Object.fromEntries(Object.entries(intent ?? {}).filter(([, value]) => value !== undefined));
      const result = await this.models.jobs
        .updateOne(
          { jobId: id, billingStatus: "NOT_CHARGED" },
          {
            $set: { ...recorded, billingStatus: "PENDING", updatedAt: new Date() },
            $unset: { billingErrorCode: 1, creditsCharged: 1 },
          },
        )
        .exec();
      return result.modifiedCount === 1;
    } catch (cause) {
      return writeError("Unable to claim site job billing", cause);
    }
  }

  async listPendingBillingForUser(userId: string) {
    const records = await this.models.jobs.find({ ownerId: userId, billingStatus: "PENDING" }).lean().exec();
    return records.map(jobFrom);
  }

  async leasePendingBilling(id: JobId, staleBefore: Date, now: Date) {
    // Compare-and-set on updatedAt: exactly one worker wins a stale job per grace period.
    const result = await this.models.jobs
      .updateOne({ jobId: id, billingStatus: "PENDING", updatedAt: { $lt: staleBefore } }, { $set: { updatedAt: now } })
      .exec();
    return result.modifiedCount === 1;
  }

  async listPendingBilling(updatedBefore: Date, limit: number) {
    const records = await this.models.jobs
      .find({ billingStatus: "PENDING", updatedAt: { $lt: updatedBefore } })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean()
      .exec();
    return records.map(jobFrom);
  }

  async listBySite(siteId: SiteId) {
    const records = await this.models.jobs
      .find({ projectId: siteId })
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    return { items: records.map(jobFrom) };
  }
}

export async function deleteMongoSite(
  models: MongoModels,
  siteId: SiteId,
  ownerId: string,
): Promise<void> {
  await Promise.all([
    models.jobs.deleteMany({ projectId: siteId, ownerId }).exec(),
    models.projects.deleteOne({ _id: siteId, ownerId }).exec(),
  ]);
}

export async function migrateMongoProjectFilesToLocalArtifacts(
  models: MongoModels,
  artifacts: ArtifactStore,
): Promise<number> {
  const cursor = models.projects.collection.find({ currentFiles: { $exists: true } } as never, {
    projection: {
      _id: 1,
      currentFiles: 1,
      sourceArtifactRef: 1,
      sourceManifestRef: 1,
      versionNumber: 1,
      updatedAt: 1,
    },
  });
  let migrated = 0;
  for await (const value of cursor) {
    const record = value as unknown as LegacyMongoSiteProjectRecord;
    const set: Record<string, unknown> = {};
    if (record.versionNumber > 0) {
      const sourceArtifactRef = sourceArtifactRefFrom(record);
      const sourceManifestRef = sourceManifestRefFrom(record);
      if (
        !(await artifacts.exists(sourceArtifactRef)) ||
        !(await artifacts.exists(sourceManifestRef))
      ) {
        const snapshot = snapshotFromLegacyRecord(record);
        await artifacts.put(sourceArtifactRef, Buffer.from(JSON.stringify(snapshot)), {
          kind: "SOURCE_ARCHIVE",
          contentType: "application/json",
        });
        await artifacts.put(sourceManifestRef, Buffer.from(JSON.stringify(snapshot.manifest)), {
          kind: "SOURCE_MANIFEST",
          contentType: "application/json",
        });
      }
      set.sourceArtifactRef = sourceArtifactRef;
      set.sourceManifestRef = sourceManifestRef;
    }
    await models.projects.collection.updateOne(
      { _id: record._id, currentFiles: { $exists: true } } as never,
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        $unset: { currentFiles: "" },
      },
    );
    migrated++;
  }
  return migrated;
}

const cloneVersion = (version: SiteVersion): SiteVersion => ({
  ...structuredClone(version),
  createdAt: new Date(version.createdAt),
});


const parseVersionId = (
  id: string,
): { readonly siteId: SiteId; readonly versionNumber: number } | undefined => {
  const match = /^(.*):v([1-9]\d*)$/.exec(id);
  return match ? { siteId: match[1] as SiteId, versionNumber: Number(match[2]) } : undefined;
};

const jobFrom = (record: MongoSiteJobRecord): SiteJob => ({
  ...reportedCacheUsage(record),
  ...(record.cacheCreditPolicy ? { cacheCreditPolicy: record.cacheCreditPolicy } : {}),
  id: record.jobId as JobId,
  siteId: record.projectId as SiteId,
  userId: record.ownerId as UserId,
  operation: record.operation,
  ...(record.prompt !== undefined ? { prompt: record.prompt } : {}),
  ...(record.attachmentCount !== undefined ? { attachmentCount: record.attachmentCount } : {}),
  ...(record.generationRequestId ? { generationRequestId: record.generationRequestId } : {}),
  ...(record.generationFingerprint ? { generationFingerprint: record.generationFingerprint } : {}),
  status: record.status as SiteJob["status"],
  stage: record.stage,
  provider: record.provider,
  ...(record.model !== undefined ? { model: record.model } : {}),
  ...(record.inputTokens !== undefined ? { inputTokens: record.inputTokens } : {}),
  ...(record.cachedInputTokens !== undefined
    ? { cachedInputTokens: record.cachedInputTokens }
    : {}),
  ...(record.outputTokens !== undefined ? { outputTokens: record.outputTokens } : {}),
  ...(record.reasoningTokens !== undefined ? { reasoningTokens: record.reasoningTokens } : {}),
  ...(record.totalTokens !== undefined ? { totalTokens: record.totalTokens } : {}),
  ...(record.billableInputTokens !== undefined
    ? { billableInputTokens: record.billableInputTokens }
    : {}),
  ...(record.billableOutputTokens !== undefined
    ? { billableOutputTokens: record.billableOutputTokens }
    : {}),
  ...(record.billableTokens !== undefined ? { billableTokens: record.billableTokens } : {}),
  ...(record.creditsPer500Tokens !== undefined
    ? { creditsPer500Tokens: record.creditsPer500Tokens }
    : {}),
  ...(record.creditsCharged !== undefined ? { creditsCharged: record.creditsCharged } : {}),
  ...(record.creditsCalculated !== undefined ? { creditsCalculated: record.creditsCalculated } : {}),
  ...(record.creditsReserved !== undefined ? { creditsReserved: record.creditsReserved } : {}),
  billingStatus: record.billingStatus ?? "NOT_CHARGED",
  ...(record.billingErrorCode !== undefined ? { billingErrorCode: record.billingErrorCode } : {}),
  ...(record.billingAttemptId !== undefined ? { billingAttemptId: record.billingAttemptId } : {}),
  ...(record.billingClaimedAt !== undefined ? { billingClaimedAt: new Date(record.billingClaimedAt) } : {}),
  ...(record.chargedAt !== undefined ? { chargedAt: new Date(record.chargedAt) } : {}),
  logicalCalls: record.logicalCalls,
  physicalRequests: record.physicalRequests,
  retries: record.retries,
  modelOutputReceived: record.modelOutputReceived,
  websiteGenerated: record.websiteGenerated,
  ...(record.errorCode !== undefined ? { errorCode: record.errorCode } : {}),
  ...(record.errorMessage !== undefined ? { errorMessage: record.errorMessage } : {}),
  ...(record.retryable !== undefined ? { retryable: record.retryable } : {}),
  createdAt: new Date(record.createdAt),
  updatedAt: new Date(record.updatedAt),
});

const readSnapshot = async (
  artifacts: ArtifactStore,
  artifactRef: string,
  expectedSha256?: string,
): Promise<SiteSourceSnapshot> => {
  const data = await artifacts.get(artifactRef);
  if (!data)
    throw new ApplicationError(
      "ARTIFACT_NOT_FOUND",
      `Source artifact was not found: ${artifactRef}`,
    );
  if (expectedSha256 && createHash("sha256").update(data).digest("hex") !== expectedSha256)
    throw new ApplicationError("ARTIFACT_INTEGRITY_FAILED", "Source snapshot does not match its durable receipt");
  try {
    const snapshot = JSON.parse(Buffer.from(data).toString("utf8")) as SiteSourceSnapshot;
    if (!snapshot?.manifest?.files || !snapshot.files)
      throw new Error("Source snapshot shape is invalid");
    return snapshot;
  } catch (cause) {
    throw new ApplicationError("ARTIFACT_INTEGRITY_FAILED", "Source artifact is not valid", {
      cause,
    });
  }
};

const snapshotFromLegacyRecord = (record: LegacyMongoSiteProjectRecord): SiteSourceSnapshot => {
  const currentFiles = record.currentFiles;
  if (!isLegacyCurrentFiles(currentFiles))
    throw new ApplicationError(
      "ARTIFACT_NOT_FOUND",
      `Legacy source files are unavailable for site ${record._id}`,
    );
  const files = Object.fromEntries(currentFiles.map((file) => [file.path, file.content]));
  const manifest: SiteSourceManifest = {
    schemaVersion: 2,
    technicalProfileId: "react-vite-v1",
    templateId: "react-vite-v1",
    templateVersion: 1,
    files: currentFiles
      .map((file) => {
        const content = Buffer.from(file.content, file.encoding ?? "utf8");
        return {
          path: file.path,
          sizeBytes: content.byteLength,
          sha256: createHash("sha256").update(content).digest("hex"),
          ...(file.encoding ? { encoding: file.encoding } : {}),
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path)),
    createdAt: record.updatedAt.toISOString(),
  };
  return { manifest, files };
};

const isLegacyCurrentFiles = (value: unknown): value is readonly LegacyMongoCurrentFile[] =>
  Array.isArray(value) &&
  value.every(
    (file: unknown): file is LegacyMongoCurrentFile =>
      typeof file === "object" &&
      file !== null &&
      typeof (file as Partial<LegacyMongoCurrentFile>).path === "string" &&
      typeof (file as Partial<LegacyMongoCurrentFile>).content === "string" &&
      ((file as Partial<LegacyMongoCurrentFile>).encoding === undefined ||
        (file as Partial<LegacyMongoCurrentFile>).encoding === "base64"),
  );

export const versionFrom = (record: MongoSiteProjectRecord): SiteVersion => ({
  id: versionIdFor(record._id, record.versionNumber),
  siteId: record._id as SiteId,
  versionNumber: record.versionNumber,
  ...(record.versionNumber > 1
    ? { parentVersionId: versionIdFor(record._id, record.versionNumber - 1) }
    : {}),
  sourceArtifactRef: sourceArtifactRefFrom(record),
  ...(record.sourceStorage ? { sourceSha256: record.sourceStorage.sha256 } : {}),
  sourceManifestRef: sourceManifestRefFrom(record),
  buildStatus: "SUCCEEDED",
  browserQAStatus: "PASSED",
  createdAt: new Date(record.updatedAt),
});

const sourceArtifactRefFrom = (record: MongoSiteProjectRecord): string =>
  record.sourceArtifactRef ?? sourceRefFor(record._id);

const sourceManifestRefFrom = (record: MongoSiteProjectRecord): string =>
  record.sourceManifestRef ?? manifestRefFor(record._id);

const ensureLocalManifest = async (
  artifacts: ArtifactStore,
  sourceArtifactRef: string,
  configuredManifestRef: string | undefined,
  snapshot: SiteSourceSnapshot,
): Promise<string> => {
  const sourceManifestRef =
    configuredManifestRef ?? sourceArtifactRef.replace(/source\.json$/, "manifest.json");
  if (!(await artifacts.exists(sourceManifestRef)))
    await artifacts.put(sourceManifestRef, Buffer.from(JSON.stringify(snapshot.manifest)), {
      kind: "SOURCE_MANIFEST",
      contentType: "application/json",
    });
  return sourceManifestRef;
};
