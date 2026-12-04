import { createHash, randomUUID } from "node:crypto";
import type { Connection } from "mongoose";

export interface SitesApiOperation {
  readonly _id: string;
  readonly ownerId: string;
  readonly kind: "GENERATE" | "EDIT";
  readonly fingerprint: string;
  readonly createdAt: Date;
  readonly siteId?: string;
  readonly requestId: string;
  leaseUntil: Date;
  stage?: string;
  progress?: number;
  status: "QUEUED" | "SUCCEEDED" | "FAILED";
  versionId?: string;
  editOutcome?: "APPLIED" | "NO_CHANGES_REQUIRED";
  errorCode?: string;
}
export interface SitesApiOperationStore {
  claim(operation: SitesApiOperation): Promise<boolean>;
  get(id: string, ownerId: string): Promise<SitesApiOperation | undefined>;
  heartbeat(id: string, ownerId: string, leaseUntil: Date, progress?: { stage: string; progress: number }): Promise<void>;
  finish(id: string, ownerId: string, result: Pick<SitesApiOperation, "status" | "siteId" | "versionId" | "editOutcome" | "errorCode">): Promise<void>;
}
/** Durable delivery identity, separate from the existing authoritative billing job/ledger. */
export function mongoSitesApiOperations(connection: Pick<Connection, "db">): SitesApiOperationStore {
  const collection = () => {
    if (!connection.db) throw Object.assign(new Error("Database unavailable"), { code: "SERVICE_UNAVAILABLE" });
    return connection.db.collection<SitesApiOperation>("sites_api_operations");
  };
  return {
    async claim(operation) {
      try {
        const result = await collection().updateOne({ _id: operation._id }, { $setOnInsert: operation }, { upsert: true, maxTimeMS: 5_000 });
        return result.upsertedCount === 1;
      } catch (error) {
        if ((error as { code?: number }).code === 11000) return false;
        throw error;
      }
    },
    async get(id, ownerId) { return await collection().findOne({ _id: id, ownerId }, { maxTimeMS: 5_000 }) ?? undefined; },
    async heartbeat(id, ownerId, leaseUntil, progress) { await collection().updateOne({ _id: id, ownerId, status: "QUEUED" }, { $set: { leaseUntil, ...progress } }, { maxTimeMS: 5_000 }); },
    async finish(id, ownerId, result) { await collection().updateOne({ _id: id, ownerId, status: "QUEUED" }, { $set: result }, { maxTimeMS: 5_000 }); },
  };
}
export function newSitesApiOperation(ownerId: string, kind: SitesApiOperation["kind"], input: Readonly<Record<string, unknown>>, siteId?: string): SitesApiOperation {
  const requestId = input.requestId ?? randomUUID();
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(requestId))
    throw Object.assign(new Error("Invalid request identity"), { code: "INVALID_REQUEST" });
  const _id = createHash("sha256").update(JSON.stringify(["sites-api", ownerId, kind, requestId])).digest("hex");
  const fingerprint = createHash("sha256").update(JSON.stringify([siteId, input])).digest("hex");
  return { _id, ownerId, kind, requestId, fingerprint, createdAt: new Date(), leaseUntil: new Date(Date.now() + 90_000), status: "QUEUED", ...(siteId ? { siteId } : {}) };
}
