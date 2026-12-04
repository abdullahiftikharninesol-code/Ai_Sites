import { Schema, type Connection, type Model } from "mongoose";
import type { CacheUsage } from "../../agents/cache-usage.js";

export interface MongoSiteProjectRecord {
  _id: string;
  ownerId: string;
  name: string;
  originalPrompt: string;
  sourceArtifactRef?: string;
  sourceManifestRef?: string;
  sourceStorage?: SourceStorageReceipt;
  status: string;
  versionNumber: number;
  lastOperation?: "GENERATE" | "EDIT" | "ROLLBACK";
  lastEditPrompt?: string;
  /** The verified version this one replaced; retained for one-step recovery. */
  previousVersion?: MongoPreviousVersionRecord;
  createdAt: Date;
  updatedAt: Date;
}

export interface MongoPreviousVersionRecord {
  versionNumber: number;
  sourceArtifactRef: string;
  sourceManifestRef?: string;
  sourceStorage?: SourceStorageReceipt;
  updatedAt: Date;
}
export interface SourceStorageReceipt {
  provider: "gcs";
  bucket: string;
  object: string;
  generation: string;
  sha256: string;
}

export interface MongoSiteJobRecord extends CacheUsage {
  cacheCreditPolicy?: string;
  jobId: string;
  projectId: string;
  ownerId: string;
  operation: "GENERATE" | "EDIT";
  /** The user's exact submitted prompt; set once when the job is created. */
  prompt?: string;
  attachmentCount?: number;
  generationRequestId?: string;
  generationFingerprint?: string;
  status: string;
  stage: string;
  provider: string;
  model?: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  billableInputTokens?: number;
  billableOutputTokens?: number;
  billableTokens?: number;
  creditsPer500Tokens?: number;
  creditsCharged?: number;
  creditsCalculated?: number;
  creditsReserved?: number;
  billingStatus: "NOT_CHARGED" | "PENDING" | "CHARGED" | "FAILED";
  billingErrorCode?: string;
  billingAttemptId?: string;
  billingClaimedAt?: Date;
  chargedAt?: Date;
  logicalCalls: number;
  physicalRequests: number;
  retries: number;
  modelOutputReceived: boolean;
  websiteGenerated: boolean;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Sites-owned, short-lived credit holds per user; never a balance of its own. */
export interface MongoCreditHoldRecord {
  _id: string;
  holds: { jobId: string; credits: number; expiresAt: Date }[];
  updatedAt: Date;
}

export interface MongoModels {
  readonly projects: Model<MongoSiteProjectRecord>;
  readonly jobs: Model<MongoSiteJobRecord>;
  readonly creditHolds: Model<MongoCreditHoldRecord>;
}

const sourceStorageSchema = new Schema<SourceStorageReceipt>({
  provider: { type: String, enum: ["gcs"], required: true }, bucket: { type: String, required: true }, object: { type: String, required: true },
  generation: { type: String, required: true }, sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
}, { _id: false, strict: "throw" });
const projectSchema = new Schema<MongoSiteProjectRecord>(
  {
    _id: { type: String, required: true, immutable: true },
    ownerId: { type: String, required: true },
    name: { type: String, required: true },
    originalPrompt: { type: String, required: true },
    sourceArtifactRef: String,
    sourceManifestRef: String,
    sourceStorage: { type: sourceStorageSchema, required: false },
    status: { type: String, required: true },
    versionNumber: { type: Number, required: true, min: 0, default: 0 },
    lastOperation: { type: String, enum: ["GENERATE", "EDIT", "ROLLBACK"] },
    lastEditPrompt: String,
    previousVersion: {
      type: new Schema<MongoPreviousVersionRecord>({
        versionNumber: { type: Number, required: true, min: 1 },
        sourceArtifactRef: { type: String, required: true },
        sourceManifestRef: String,
        sourceStorage: { type: sourceStorageSchema, required: false },
        updatedAt: { type: Date, required: true },
      }, { _id: false, strict: "throw" }),
      required: false,
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "sites_projects", versionKey: false, strict: "throw" },
);
projectSchema.index({ ownerId: 1, updatedAt: -1 });

const jobSchema = new Schema<MongoSiteJobRecord>(
  {
    jobId: { type: String, required: true, unique: true, immutable: true },
    projectId: { type: String, required: true },
    ownerId: { type: String, required: true },
    operation: { type: String, required: true, enum: ["GENERATE", "EDIT"] },
    prompt: String,
    attachmentCount: Number,
    generationRequestId: String,
    generationFingerprint: String,
    status: { type: String, required: true },
    stage: { type: String, required: true },
    provider: { type: String, required: true },
    model: String,
    inputTokens: Number,
    cachedInputTokens: Number,
    uncachedInputTokens: Number,
    cacheWriteInputTokens: Number,
    cacheWrite30mInputTokens: Number,
    cacheWrite12hInputTokens: Number,
    estimatedCacheReadCostUsd: Number,
    estimatedCacheWriteCostUsd: Number,
    providerServiceTier: String,
    providerCachePricingVersion: String,
    cacheCreditPolicy: String,
    outputTokens: Number,
    reasoningTokens: Number,
    totalTokens: Number,
    billableInputTokens: Number,
    billableOutputTokens: Number,
    billableTokens: Number,
    creditsPer500Tokens: Number,
    creditsCharged: Number,
    creditsCalculated: Number,
    creditsReserved: Number,
    billingStatus: {
      type: String,
      required: true,
      enum: ["NOT_CHARGED", "PENDING", "CHARGED", "FAILED"],
      default: "NOT_CHARGED",
    },
    billingErrorCode: String,
    billingAttemptId: String,
    billingClaimedAt: Date,
    chargedAt: Date,
    logicalCalls: { type: Number, required: true, min: 0 },
    physicalRequests: { type: Number, required: true, min: 0 },
    retries: { type: Number, required: true, min: 0 },
    modelOutputReceived: { type: Boolean, required: true },
    websiteGenerated: { type: Boolean, required: true },
    errorCode: String,
    errorMessage: String,
    retryable: Boolean,
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "sites_jobs", versionKey: false, strict: "throw" },
);
jobSchema.index({ projectId: 1, createdAt: -1 });
jobSchema.index({ ownerId: 1, projectId: 1, createdAt: -1, jobId: -1 });
jobSchema.index({ ownerId: 1, createdAt: -1 });
// Billing recovery scans interrupted settlements only.
jobSchema.index({ billingStatus: 1, updatedAt: 1 }, { partialFilterExpression: { billingStatus: "PENDING" } });

const creditHoldSchema = new Schema<MongoCreditHoldRecord>(
  {
    _id: { type: String, required: true, immutable: true },
    holds: {
      type: [{ _id: false, jobId: { type: String, required: true }, credits: { type: Number, required: true, min: 0 }, expiresAt: { type: Date, required: true } }],
      default: [],
    },
    updatedAt: { type: Date, required: true },
  },
  { collection: "sites_credit_holds", versionKey: false, strict: "throw" },
);

export function createMongoModels(connection: Connection): MongoModels {
  return {
    projects:
      (connection.models.SitesProject as Model<MongoSiteProjectRecord> | undefined) ??
      connection.model<MongoSiteProjectRecord>("SitesProject", projectSchema),
    jobs:
      (connection.models.SitesJob as Model<MongoSiteJobRecord> | undefined) ??
      connection.model<MongoSiteJobRecord>("SitesJob", jobSchema),
    creditHolds:
      (connection.models.SitesCreditHold as Model<MongoCreditHoldRecord> | undefined) ??
      connection.model<MongoCreditHoldRecord>("SitesCreditHold", creditHoldSchema),
  };
}
