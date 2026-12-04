import type { Connection } from "mongoose";
import type { MongoSiteJobRecord } from "./mongo-models.js";
import type { HistoryJob, HistoryPosition, PromptHistoryReader } from "../../sites/history/prompt-history.js";
import { HISTORY_MAX_PAGE_SIZE } from "../../sites/history/prompt-history.js";

export const HISTORY_PROJECTION = Object.freeze({ _id: 0, jobId: 1, projectId: 1, ownerId: 1, operation: 1, status: 1, stage: 1, prompt: 1, attachmentCount: 1, createdAt: 1 } as const);
export const HISTORY_QUERY_TIMEOUT_MS = 5_000;
export const historyBeforeFilter = (before?: HistoryPosition) => before ? { $or: [
  { createdAt: { $lt: new Date(before.at) } }, { createdAt: new Date(before.at), jobId: { $lt: before.id } },
] } : {};
export const historyMissingFilter = (recovered: readonly string[]) => ({
  jobId: { $nin: [...recovered] }, $or: [{ prompt: { $exists: false } }, { prompt: { $type: 10 as const } }, { prompt: { $regex: "^\\s*$" } }],
});
export const historyJob = (row: Pick<MongoSiteJobRecord, "jobId" | "projectId" | "ownerId" | "operation" | "status" | "stage" | "prompt" | "attachmentCount" | "createdAt">): HistoryJob => ({
  id: row.jobId, siteId: row.projectId, userId: row.ownerId, operation: row.operation, status: row.status, stage: row.stage,
  ...(row.prompt !== undefined ? { prompt: row.prompt } : {}), ...(row.attachmentCount !== undefined ? { attachmentCount: row.attachmentCount } : {}), createdAt: new Date(row.createdAt),
});
/** No model registration, writes, artifact reads or complete job documents. */
export function mongoPromptHistory(connection: Pick<Connection, "db">): PromptHistoryReader {
  const jobs = () => {
    if (!connection.db) throw new Error("History database unavailable");
    return connection.db.collection<MongoSiteJobRecord>("sites_jobs");
  };
  const options = { projection: HISTORY_PROJECTION, maxTimeMS: HISTORY_QUERY_TIMEOUT_MS };
  return {
    page: async (ownerId, projectId, request) => (await jobs().find({ ownerId, projectId, ...historyBeforeFilter(request.before) }, options)
      .sort({ createdAt: -1, jobId: -1 }).limit(Math.max(1, Math.min(HISTORY_MAX_PAGE_SIZE + 1, request.limit))).toArray()).map(historyJob),
    anchors: async (ownerId, projectId) => {
      const [original, applied] = await Promise.all([
        jobs().findOne({ ownerId, projectId, operation: "GENERATE" }, { ...options, sort: { createdAt: 1, jobId: 1 } }),
        jobs().findOne({ ownerId, projectId, operation: "EDIT", status: "SUCCEEDED", stage: { $ne: "NO_CHANGES_REQUIRED" } }, { ...options, sort: { createdAt: -1, jobId: -1 } }),
      ]);
      return { ...(original ? { original: historyJob(original) } : {}), ...(applied ? { applied: historyJob(applied) } : {}) };
    },
    missing: async (ownerId, projectId, recovered) => !!await jobs().findOne({ ownerId, projectId, ...historyMissingFilter(recovered) }, { projection: { _id: 1 }, maxTimeMS: HISTORY_QUERY_TIMEOUT_MS }),
  };
}
