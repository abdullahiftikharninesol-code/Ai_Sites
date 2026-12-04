import type { Connection } from "mongoose";
import type { MongoSiteJobRecord } from "./mongo-models.js";

export const ORPHAN_PROMPT_MIN_AGE_MS = 90 * 24 * 60 * 60_000;
export const ORPHAN_PROMPT_BATCH_LIMIT = 100;
export interface OrphanPromptCandidate { jobId: string; projectId: string; ownerId: string; updatedAt: Date }
export interface OrphanPromptStore {
  candidates(before: Date, after: string | undefined, limit: number): Promise<readonly OrphanPromptCandidate[]>;
  protected(candidate: OrphanPromptCandidate, now: Date): Promise<boolean>;
  redact(candidate: OrphanPromptCandidate, before: Date): Promise<boolean>;
}
/** Explicit maintenance only. Never scheduled; applying requires all generation/edit writers stopped. */
export async function cleanOrphanPrompts(store: OrphanPromptStore, options: {
  now: Date; dryRun?: boolean; mutationsStopped?: boolean; afterJobId?: string; limit?: number;
}) {
  const dryRun = options.dryRun !== false;
  const limit = options.limit ?? ORPHAN_PROMPT_BATCH_LIMIT;
  if (!Number.isFinite(options.now.getTime()) || !Number.isSafeInteger(limit) || limit < 1 || limit > ORPHAN_PROMPT_BATCH_LIMIT ||
    (options.afterJobId !== undefined && (!options.afterJobId.length || options.afterJobId.length > 250))) throw new Error("Invalid retention options");
  if (!dryRun && options.mutationsStopped !== true) throw new Error("Stop all mutation workers before applying orphan prompt retention");
  const before = new Date(options.now.getTime() - ORPHAN_PROMPT_MIN_AGE_MS);
  const rows = await store.candidates(before, options.afterJobId, limit + 1);
  const batch = rows.slice(0, limit);
  let eligible = 0, redacted = 0;
  for (const candidate of batch) {
    if (await store.protected(candidate, options.now)) continue;
    eligible++;
    // Re-check at apply time and fence the individual update against job changes.
    if (!dryRun && !await store.protected(candidate, options.now) && await store.redact(candidate, before)) redacted++;
  }
  return { dryRun, examined: batch.length, eligible, redacted,
    ...(rows.length > limit ? { nextAfterJobId: batch.at(-1)!.jobId } : {}) };
}

/** Redacts only prompt fields; financial/audit/status timestamps and entire job records survive. */
export function mongoOrphanPromptStore(connection: Pick<Connection, "db">): OrphanPromptStore {
  const db = () => { if (!connection.db) throw new Error("Retention database unavailable"); return connection.db; };
  const safe = (before: Date) => ({
    status: { $in: ["FAILED", "CANCELLED"] }, billingStatus: "NOT_CHARGED" as const, retryable: false,
    billingAttemptId: { $exists: false }, billingClaimedAt: { $exists: false }, creditsReserved: { $not: { $gt: 0 } },
    createdAt: { $lt: before }, updatedAt: { $lt: before }, $or: [{ prompt: { $exists: true } }, { attachmentCount: { $exists: true } }],
  });
  return {
    candidates: async (before, after, limit) => await db().collection<MongoSiteJobRecord>("sites_jobs")
      .find({ ...safe(before), ...(after ? { jobId: { $gt: after } } : {}) }, {
        projection: { _id: 0, jobId: 1, projectId: 1, ownerId: 1, updatedAt: 1 }, maxTimeMS: 5_000,
      }).sort({ jobId: 1 }).limit(limit).toArray(),
    protected: async (candidate, now) => {
      const database = db();
      const [project, recovery, hold] = await Promise.all([
        // Any project protects the history, even if ownership metadata is inconsistent.
        database.collection<{ _id: string }>("sites_projects").findOne({ _id: candidate.projectId }, { projection: { _id: 1 }, maxTimeMS: 5_000 }),
        database.collection("sites_jobs").findOne({ projectId: candidate.projectId, $or: [
          { status: { $in: ["QUEUED", "RUNNING", "SUCCEEDED"] } }, { billingStatus: "PENDING" }, { retryable: { $ne: false } },
        ] }, { projection: { _id: 1 }, maxTimeMS: 5_000 }),
        database.collection<{ _id: string }>("sites_credit_holds").findOne({ _id: candidate.ownerId, holds: { $elemMatch: { jobId: candidate.jobId, expiresAt: { $gt: now } } } }, { projection: { _id: 1 }, maxTimeMS: 5_000 }),
      ]);
      return !!(project || recovery || hold);
    },
    redact: async (candidate, before) => (await db().collection<MongoSiteJobRecord>("sites_jobs").updateOne({
      ...safe(before), jobId: candidate.jobId, projectId: candidate.projectId, ownerId: candidate.ownerId, updatedAt: candidate.updatedAt,
    }, { $unset: { prompt: "", attachmentCount: "" } }, { maxTimeMS: 5_000 })).modifiedCount === 1,
  };
}
