import type { Connection } from "mongoose";
import type { GcsProjectArtifactStore, ProjectObjectReceipt } from "./gcs-project-artifact-store.js";
import { mongoSitePublishingRows } from "./version-retention.js";
import { buildPublishingReferences } from "../storage/storage-references.js";
import type { MongoSiteProjectRecord } from "./mongodb/mongo-models.js";
import type { ProjectArtifactStore } from "./artifact-store.js";
import { ApplicationError } from "../app/errors/application-error.js";

export const ORPHAN_PROJECT_GRACE_MS = 7 * 24 * 60 * 60 * 1_000;
export interface ProjectCleanupPlan {
  readonly siteId: string;
  readonly ownerId: string;
  readonly plannedAt: Date;
  readonly candidates: readonly { directory: string; objects: readonly ProjectObjectReceipt[] }[];
}
/** Authorized deletion receipt survives a storage outage after Mongo metadata removal. Never runs automatically. */
export async function deleteDurableProject(connection: Pick<Connection, "db">, artifacts: ProjectArtifactStore, siteId: string, ownerId: string,
  deleteMetadata: () => Promise<void>): Promise<void> {
  if (!connection.db) throw new ApplicationError("PERSISTENCE_WRITE_FAILED", "Deletion database is unavailable");
  const database = connection.db;
  const project = await database.collection<MongoSiteProjectRecord>("sites_projects").findOne({ _id: siteId }, { projection: { _id: 1, ownerId: 1 }, maxTimeMS: 5_000 });
  if (project && project.ownerId !== ownerId) throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
  const journal = database.collection<{ _id: string; ownerId: string; status: "PENDING" | "COMPLETED"; createdAt: Date; updatedAt: Date }>("sites_storage_deletions");
  const existing = await journal.findOne({ _id: siteId, ownerId }, { maxTimeMS: 5_000 });
  if (!project && !existing) throw new ApplicationError("SITE_NOT_FOUND", "Site project was not found");
  if (!project && existing?.status === "COMPLETED") return;
  const pending = await database.collection("sites_jobs").findOne({ projectId: siteId, ownerId, $or: [{ billingStatus: "PENDING" }, { status: { $in: ["QUEUED", "RUNNING"] } }] }, { projection: { _id: 1 }, maxTimeMS: 5_000 });
  if (pending) throw new ApplicationError("VALIDATION_FAILED", "Pending or recoverable project work prevents deletion");
  await artifacts.assertReady?.();
  await journal.updateOne({ _id: siteId, ownerId }, { $setOnInsert: { ownerId, createdAt: new Date() }, $set: { status: "PENDING", updatedAt: new Date() } }, { upsert: true, maxTimeMS: 5_000 });
  await deleteMetadata();
  await artifacts.deletePrefix(`sites/${siteId}`);
  await journal.updateOne({ _id: siteId, ownerId }, { $set: { status: "COMPLETED", updatedAt: new Date() } }, { maxTimeMS: 5_000 });
}
/** Explicit operator dry-run/execute only. Failed uploads/CAS losers remain private and recoverable until reviewed. */
export function gcsProjectCleanup(connection: Pick<Connection, "db" | "collection">, artifacts: GcsProjectArtifactStore) {
  const protectedDirectories = async (siteId: string, ownerId: string) => {
    if (!connection.db) throw new Error("Cleanup database unavailable");
    const project = await connection.db.collection<MongoSiteProjectRecord>("sites_projects").findOne({ _id: siteId, ownerId }, {
      projection: { _id: 1, ownerId: 1, sourceArtifactRef: 1, previousVersion: 1 }, maxTimeMS: 5_000,
    });
    if (!project) {
      const deletion = await connection.db.collection<{ _id: string; ownerId: string }>("sites_storage_deletions").findOne({ _id: siteId, ownerId }, { projection: { _id: 1 }, maxTimeMS: 5_000 });
      if (!deletion) throw new Error("Owned project or authorized deletion receipt is required for orphan cleanup");
    }
    const active = await connection.db.collection("sites_jobs").findOne({ projectId: siteId, $or: [
      { status: { $in: ["QUEUED", "RUNNING"] } }, { billingStatus: "PENDING" },
    ] }, { projection: { _id: 1 }, maxTimeMS: 5_000 });
    if (active) throw new Error("Pending or recoverable jobs protect this project's artifacts");
    const publishing = buildPublishingReferences(await mongoSitePublishingRows(connection)(siteId));
    if (publishing.unresolvedSiteIds.has(siteId)) throw new Error("Publishing references are unresolved");
    const refs = [project?.sourceArtifactRef, project?.previousVersion?.sourceArtifactRef, ...publishing.sourceRefs.keys(), ...publishing.artifactRefs.keys()];
    return new Set(refs.map(ref => {
      const match = typeof ref === "string" ? /^sites\/([A-Za-z0-9][A-Za-z0-9_-]{0,199})\/versions\/([A-Za-z0-9][A-Za-z0-9_-]{0,199})(?:\/|$)/.exec(ref) : null;
      return match?.[1] === siteId ? `sites/${siteId}/versions/${match[2]}` : undefined;
    }).filter((value): value is string => !!value));
  };
  const plan = async (siteId: string, ownerId: string, now = new Date()): Promise<ProjectCleanupPlan> => {
    const protectedRefs = await protectedDirectories(siteId, ownerId);
    const objects = await artifacts.list(`sites/${siteId}/versions`), grouped = new Map<string, ProjectObjectReceipt[]>();
    for (const object of objects) {
      const directory = object.key.split("/").slice(0, 4).join("/");
      const group = grouped.get(directory) ?? []; group.push(object); grouped.set(directory, group);
    }
    const cutoff = now.getTime() - ORPHAN_PROJECT_GRACE_MS;
    return { siteId, ownerId, plannedAt: now, candidates: [...grouped].filter(([directory, entries]) =>
      !protectedRefs.has(directory) && entries.every(entry => entry.createdAt.getTime() < cutoff)).map(([directory, entries]) => ({ directory, objects: entries })) };
  };
  return {
    plan,
    async execute(reviewed: ProjectCleanupPlan): Promise<{ deleted: number; skipped: number }> {
      // Recompute references and age; never trust a stale/user-edited plan as authorization to delete.
      if (!Number.isFinite(reviewed.plannedAt.getTime()) || reviewed.plannedAt.getTime() > Date.now()) throw new Error("Cleanup plan must have been reviewed at or before execution");
      const fresh = await plan(reviewed.siteId, reviewed.ownerId);
      let deleted = 0, skipped = 0;
      for (const candidate of reviewed.candidates) {
        const current = fresh.candidates.find(entry => entry.directory === candidate.directory);
        const protectedRefs = await protectedDirectories(reviewed.siteId, reviewed.ownerId);
        if (!current || protectedRefs.has(candidate.directory) || current.objects.length !== candidate.objects.length ||
          current.objects.some(object => !candidate.objects.some(old => old.key === object.key && old.generation === object.generation))) { skipped++; continue; }
        for (const object of current.objects) { await artifacts.deleteReceipt(object); deleted++; }
      }
      return { deleted, skipped };
    },
  };
}
