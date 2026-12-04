import { Schema, type Connection, type Model } from "mongoose";
import { randomUUID } from "node:crypto";
import type { VercelConnectionProblem, VercelVerificationState } from "./vercel-account-verifier.js";

export interface VercelOAuthStateRecord {
  /** SHA-256 of the state value; the raw state is never stored. */
  readonly stateHash: string;
  readonly ownerId: string;
  /** Site whose editor the user returns to; ownership is checked when issued and on return. */
  readonly siteId?: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly consumedAt?: Date;
  readonly lifecycleId?: string;
}

export interface ConsumedVercelState {
  readonly ownerId: string;
  readonly siteId?: string;
  readonly lifecycleId?: string;
}

export interface VercelConnectionRecord {
  readonly ownerId: string;
  readonly configurationId: string;
  readonly vercelUserId: string;
  readonly teamId: string | null;
  readonly tokenType: string;
  /** AES-256-GCM envelope; removed on disconnect. */
  readonly encryptedAccessToken?: string;
  /**
   * Expiry of a short-lived token obtained with `client_credentials`. Absent for
   * the token from the authorization-code exchange (or connections saved
   * before renewal existed): such a token is replaced before its first use.
   */
  readonly accessTokenExpiresAt?: Date;
  /** Random per (re)authorization; unchanged by token renewal. See connectionGeneration(). */
  readonly generation?: string;
  /** Cross-instance token-renewal lease (one renewal per installation at a time). */
  readonly renewalLeaseId?: string;
  readonly renewalLeaseUntil?: Date;
  readonly status: "active" | "disconnected";
  readonly connectedAt: Date;
  readonly updatedAt: Date;
  readonly disconnectedAt?: Date;
  /** Durable authorization fence; retained even when no credentials exist. */
  readonly lifecycleId?: string;
  /** Last verification against Vercel (cached; status reads don't call Vercel every time). */
  readonly verification?: {
    readonly state: VercelVerificationState;
    readonly problem?: VercelConnectionProblem;
    readonly accountType: "personal" | "team";
    readonly displayName?: string;
    readonly checkedAt: Date;
  };
}

export type ActiveVercelConnection = VercelConnectionRecord & {
  readonly status: "active";
  readonly encryptedAccessToken: string;
};

/**
 * Stable identity of one authorization of a connection: survives token
 * renewal, changes on every reconnection. Connections saved before the
 * generation field existed use their connection time (set on every save).
 */
export const connectionGeneration = (record: Pick<VercelConnectionRecord, "generation" | "connectedAt">): string =>
  record.generation ?? `legacy:${new Date(record.connectedAt).toISOString()}`;

/** Mongo filter matching exactly the connection generation above. */
const generationFilter = (generation: string) =>
  generation.startsWith("legacy:")
    ? { generation: { $exists: false }, connectedAt: new Date(generation.slice("legacy:".length)) }
    : { generation };

export interface RenewedVercelToken {
  readonly encryptedAccessToken: string;
  readonly accessTokenExpiresAt: Date;
}

export class VercelConfigurationConflictError extends Error {
  constructor() {
    super("Vercel configuration is linked to another account");
    this.name = "VercelConfigurationConflictError";
  }
}

export interface VercelIntegrationRepository {
  beginAuthorization(ownerId: string, lifecycleId: string, now: Date): Promise<void>;
  isCurrentAuthorization(ownerId: string, lifecycleId: string): Promise<boolean>;
  invalidatePendingAuthorization(ownerId: string): Promise<void>;
  createState(record: VercelOAuthStateRecord): Promise<void>;
  /**
   * Atomically marks an unexpired, unused state as consumed and returns its
   * owner. Returns undefined for unknown, expired or already-consumed states.
   */
  consumeState(stateHash: string, now: Date): Promise<ConsumedVercelState | undefined>;
  /** Invalidates the owner's unused states so only the newest authorization can complete. */
  expireOpenStates(ownerId: string, now: Date): Promise<void>;
  findActiveConnection(ownerId: string): Promise<ActiveVercelConnection | undefined>;
  findConnectionByConfiguration(
    configurationId: string,
  ): Promise<VercelConnectionRecord | undefined>;
  /** Creates or replaces the owner's single Vercel connection. */
  saveConnection(record: ActiveVercelConnection, lifecycleId?: string): Promise<boolean>;
  /** Marks the connection disconnected and erases the stored token (only this exact generation, when given). */
  markDisconnected(ownerId: string, configurationId: string, now: Date, generation?: string): Promise<boolean>;
  /** Records a verification for this exact active connection (no-op if it was replaced or disconnected). */
  saveVerification(ownerId: string, configurationId: string, verification: NonNullable<VercelConnectionRecord["verification"]>, generation?: string): Promise<void>;
  /** Takes the renewal lease of this exact active connection; false while another holder's lease is unexpired. */
  claimTokenRenewal(ownerId: string, configurationId: string, generation: string, leaseId: string, now: Date, until: Date): Promise<boolean>;
  /**
   * Stores a renewed token for this exact active connection, only when it
   * expires later than the stored one (an older renewal never overwrites a
   * newer token). Clears the renewal lease. False when nothing was written.
   */
  saveRenewedToken(ownerId: string, configurationId: string, generation: string, token: RenewedVercelToken, now: Date): Promise<boolean>;
  releaseTokenRenewal(ownerId: string, leaseId: string): Promise<void>;
}

const isActive = (
  record: VercelConnectionRecord | undefined | null,
): record is ActiveVercelConnection =>
  record?.status === "active" && typeof record.encryptedAccessToken === "string";

const stateSchema = new Schema<VercelOAuthStateRecord>(
  {
    stateHash: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true, index: true },
    siteId: String,
    createdAt: { type: Date, required: true },
    // MongoDB removes expired documents; consumeState also checks expiry.
    expiresAt: { type: Date, required: true, expires: 0 },
    consumedAt: Date,
    lifecycleId: String,
  },
  { collection: "sites_vercel_oauth_states", versionKey: false, strict: "throw" },
);

const connectionSchema = new Schema<VercelConnectionRecord>(
  {
    ownerId: { type: String, required: true, unique: true },
    configurationId: { type: String, required: true, unique: true },
    vercelUserId: { type: String, required: true },
    teamId: { type: String, default: null },
    tokenType: { type: String, required: true },
    encryptedAccessToken: String,
    accessTokenExpiresAt: Date,
    generation: String,
    renewalLeaseId: String,
    renewalLeaseUntil: Date,
    status: { type: String, required: true, enum: ["active", "disconnected"] },
    connectedAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    disconnectedAt: Date,
    lifecycleId: String,
    verification: {
      type: new Schema(
        {
          state: { type: String, required: true, enum: ["OK", "REAUTHORIZATION_REQUIRED", "UNAVAILABLE"] },
          problem: String,
          accountType: { type: String, required: true, enum: ["personal", "team"] },
          displayName: String,
          checkedAt: { type: Date, required: true },
        },
        { _id: false, strict: "throw" },
      ),
      required: false,
    },
  },
  { collection: "sites_vercel_connections", versionKey: false, strict: "throw" },
);

export const createVercelIntegrationModels = (connection: Connection) => ({
  states:
    (connection.models.SitesVercelOAuthState as Model<VercelOAuthStateRecord> | undefined) ??
    connection.model<VercelOAuthStateRecord>("SitesVercelOAuthState", stateSchema),
  connections:
    (connection.models.SitesVercelConnection as Model<VercelConnectionRecord> | undefined) ??
    connection.model<VercelConnectionRecord>("SitesVercelConnection", connectionSchema),
});

const isDuplicateKey = (error: unknown) => (error as { code?: unknown })?.code === 11000;

export class MongoVercelIntegrationRepository implements VercelIntegrationRepository {
  readonly #models: ReturnType<typeof createVercelIntegrationModels>;
  #ready: Promise<void> | undefined;
  constructor(connection: Connection) {
    this.#models = createVercelIntegrationModels(connection);
  }
  ready(): Promise<void> {
    // Explicit even if autoIndex is disabled. Never drop/rebuild existing indexes.
    return this.#ready ??= Promise.all(Object.values(this.#models).map(model => model.createIndexes())).then(() => undefined);
  }
  async beginAuthorization(ownerId: string, lifecycleId: string, now: Date) {
    await this.ready();
    const update = { $set: { lifecycleId }, $setOnInsert: {
      ownerId, configurationId: `pending:${randomUUID()}`, vercelUserId: "pending", teamId: null,
      tokenType: "Bearer", status: "disconnected", connectedAt: now, updatedAt: now,
    } };
    try {
      await this.#models.connections.updateOne({ ownerId }, update, { upsert: true }).exec();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Concurrent first authorizations: retry only against the row that won owner uniqueness.
      const result = await this.#models.connections.updateOne({ ownerId }, { $set: { lifecycleId } }).exec();
      if (result.matchedCount !== 1) throw error;
    }
  }
  async isCurrentAuthorization(ownerId: string, lifecycleId: string) {
    return !!(await this.#models.connections.exists({ ownerId, lifecycleId }).exec());
  }
  async invalidatePendingAuthorization(ownerId: string) {
    await this.#models.connections.updateOne({ ownerId, status: "disconnected" }, { $set: { lifecycleId: randomUUID() } }).exec();
  }
  async createState(record: VercelOAuthStateRecord) {
    await this.#models.states.create(record);
  }
  async consumeState(stateHash: string, now: Date) {
    const record = await this.#models.states
      .findOneAndUpdate(
        { stateHash, consumedAt: { $exists: false }, expiresAt: { $gt: now } },
        { $set: { consumedAt: now } },
        { new: true },
      )
      .lean()
      .exec();
    if (!record) return undefined;
    const context = record.siteId
      ? { ownerId: record.ownerId, siteId: record.siteId }
      : { ownerId: record.ownerId };
    return { ...context, ...(record.lifecycleId ? { lifecycleId: record.lifecycleId } : {}) };
  }
  async expireOpenStates(ownerId: string, now: Date) {
    await this.#models.states
      .updateMany({ ownerId, consumedAt: { $exists: false } }, { $set: { consumedAt: now } })
      .exec();
  }
  async findActiveConnection(ownerId: string) {
    const record = await this.#models.connections
      .findOne({ ownerId, status: "active" })
      .lean()
      .exec();
    return isActive(record) ? record : undefined;
  }
  async findConnectionByConfiguration(configurationId: string) {
    return (await this.#models.connections.findOne({ configurationId }).lean().exec()) ?? undefined;
  }
  async saveConnection(record: ActiveVercelConnection, lifecycleId?: string) {
    try {
      const result = await this.#models.connections
        .updateOne(
          { ownerId: record.ownerId, ...(lifecycleId ? { lifecycleId } : {}) },
          // A new or renewed authorization starts unverified, with no cached short-lived token.
          { $set: record, $unset: {
            disconnectedAt: 1, renewalLeaseId: 1, renewalLeaseUntil: 1,
            ...("verification" in record ? {} : { verification: 1 }),
            ...("accessTokenExpiresAt" in record ? {} : { accessTokenExpiresAt: 1 }),
          } },
          { upsert: !lifecycleId },
        )
        .exec();
      return result.matchedCount === 1 || result.upsertedCount === 1;
    } catch (error) {
      if (isDuplicateKey(error)) throw new VercelConfigurationConflictError();
      throw error;
    }
  }
  async markDisconnected(ownerId: string, configurationId: string, now: Date, generation?: string) {
    const result = await this.#models.connections
      .updateOne(
        { ownerId, configurationId, status: "active", ...(generation ? generationFilter(generation) : {}) },
        {
          $set: { status: "disconnected", disconnectedAt: now, updatedAt: now, lifecycleId: randomUUID() },
          $unset: { encryptedAccessToken: 1, accessTokenExpiresAt: 1, renewalLeaseId: 1, renewalLeaseUntil: 1 },
        },
      )
      .exec();
    return result.modifiedCount === 1;
  }
  async saveVerification(ownerId: string, configurationId: string, verification: NonNullable<VercelConnectionRecord["verification"]>, generation?: string) {
    await this.#models.connections.updateOne({ ownerId, configurationId, status: "active", ...(generation ? generationFilter(generation) : {}) }, { $set: { verification } }).exec();
  }
  async claimTokenRenewal(ownerId: string, configurationId: string, generation: string, leaseId: string, now: Date, until: Date) {
    const result = await this.#models.connections.updateOne(
      { ownerId, configurationId, status: "active", ...generationFilter(generation), $or: [{ renewalLeaseUntil: { $exists: false } }, { renewalLeaseUntil: { $lte: now } }] },
      { $set: { renewalLeaseId: leaseId, renewalLeaseUntil: until } },
    ).exec();
    return result.modifiedCount === 1;
  }
  async saveRenewedToken(ownerId: string, configurationId: string, generation: string, token: RenewedVercelToken, now: Date) {
    const result = await this.#models.connections.updateOne(
      {
        ownerId, configurationId, status: "active", ...generationFilter(generation), encryptedAccessToken: { $exists: true },
        $or: [{ accessTokenExpiresAt: { $exists: false } }, { accessTokenExpiresAt: { $lt: token.accessTokenExpiresAt } }],
      },
      { $set: { encryptedAccessToken: token.encryptedAccessToken, accessTokenExpiresAt: token.accessTokenExpiresAt, updatedAt: now }, $unset: { renewalLeaseId: 1, renewalLeaseUntil: 1 } },
    ).exec();
    return result.modifiedCount === 1;
  }
  async releaseTokenRenewal(ownerId: string, leaseId: string) {
    await this.#models.connections.updateOne({ ownerId, renewalLeaseId: leaseId }, { $unset: { renewalLeaseId: 1, renewalLeaseUntil: 1 } }).exec();
  }
}
