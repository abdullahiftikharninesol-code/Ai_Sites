import type { Connection } from "mongoose";
import { PUBLISH_PREPARATIONS_COLLECTION } from "../publishing/publish-preparation-repository.js";
import { PUBLISH_OPERATIONS_COLLECTION, SITE_PUBLICATIONS_COLLECTION } from "../publishing/vercel-publish-repository.js";
import { buildPublishingReferences, type PublishingReferenceRows } from "../storage/storage-references.js";

/**
 * Rolling two-version retention for saved website source.
 *
 * The MongoDB project record already keeps exactly the current version and the
 * one previous version (see MongoSiteVersionCommitter). Without this pruner the
 * replaced version's files (sites/<site>/versions/<id>/) stay on disk until the
 * reference-aware storage cleanup runs. With it, once a new current version has
 * been durably committed, the version that just fell out of the retained pair is
 * deleted immediately, but only when nothing still needs it:
 *   - it must be this site's own version directory (never legacy current/ state,
 *     template packages or shared content-addressed media);
 *   - it must not be the new current or new previous directory (a restore reuses
 *     an older version's files);
 *   - no publishing preparation, deployment or publication may reference it.
 * Every uncertain case is skipped and left to the storage cleanup planner.
 * Pruning never throws: the commit it follows has already succeeded.
 */
export type VersionPruneStatus = "DELETED" | "SKIPPED" | "FAILED";
export interface VersionPruneOutcome {
  readonly status: VersionPruneStatus;
  readonly reason: string;
  /** Relative artifact directory, when one was identified. */
  readonly directory?: string;
}

export interface VersionArtifactPruner {
  pruneDropped(input: {
    readonly siteId: string;
    /** Source snapshot ref of the version that is no longer current or previous. */
    readonly droppedSourceRef: string | undefined;
    /** Source snapshot refs of the new current and new previous versions. */
    readonly retainedSourceRefs: readonly (string | undefined)[];
  }): Promise<VersionPruneOutcome>;
}

export interface PrunableArtifactStore {
  deletePrefix(prefix: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/** Publishing rows for one site; throws when they cannot be read completely. */
export type SitePublishingRowsReader = (siteId: string) => Promise<PublishingReferenceRows>;

const SEGMENT = "[A-Za-z0-9][A-Za-z0-9_-]{0,199}";
const VERSION_SOURCE = new RegExp(`^sites/(${SEGMENT})/versions/(${SEGMENT})/source/source\\.json$`);

/** sites/<site>/versions/<id> for a version-namespaced source ref, otherwise undefined. */
export function versionDirectoryOf(ref: string | undefined): { readonly siteId: string; readonly directory: string } | undefined {
  const match = ref ? VERSION_SOURCE.exec(ref) : null;
  return match ? { siteId: match[1]!, directory: `sites/${match[1]}/versions/${match[2]}` } : undefined;
}

export const MAX_SITE_PUBLISHING_RECORDS = 10_000;

/** Site-scoped, read-only view of the publishing collections. */
export function mongoSitePublishingRows(connection: Pick<Connection, "collection">, maxTimeMS = 5_000): SitePublishingRowsReader {
  const rows = async (name: string, siteId: string, projection: Record<string, 1>) => {
    const found = await connection.collection(name)
      .find({ siteId }, { projection, maxTimeMS })
      .limit(MAX_SITE_PUBLISHING_RECORDS + 1)
      .toArray();
    if (found.length > MAX_SITE_PUBLISHING_RECORDS) throw new Error("PUBLISHING_REFERENCES_TOO_LARGE");
    return found as Record<string, unknown>[];
  };
  return async (siteId) => ({
    preparations: await rows(PUBLISH_PREPARATIONS_COLLECTION, siteId, { preparationId: 1, siteId: 1, sourceArtifactRef: 1, artifact: 1 }),
    operations: await rows(PUBLISH_OPERATIONS_COLLECTION, siteId, { operationId: 1, siteId: 1, preparationId: 1, status: 1, active: 1, deploymentRequestedAt: 1, deploymentId: 1 }),
    publications: await rows(SITE_PUBLICATIONS_COLLECTION, siteId, { siteId: 1, operationId: 1, history: 1 }),
  });
}

export function createSupersededVersionPruner(options: {
  readonly artifacts: PrunableArtifactStore;
  readonly publishingRows: SitePublishingRowsReader;
  readonly log?: (outcome: VersionPruneOutcome & { readonly siteId: string }) => void;
  readonly dryRun?: boolean;
}): VersionArtifactPruner {
  const report = (siteId: string, outcome: VersionPruneOutcome): VersionPruneOutcome => {
    try { options.log?.({ siteId, ...outcome }); } catch { /* logging never affects retention */ }
    return outcome;
  };
  return {
    async pruneDropped(input) {
      const dropped = versionDirectoryOf(input.droppedSourceRef);
      if (!dropped || dropped.siteId !== input.siteId) return report(input.siteId, { status: "SKIPPED", reason: "NOT_A_SITE_VERSION_DIRECTORY" });
      const { directory } = dropped;
      const retained = new Set(input.retainedSourceRefs.map(ref => versionDirectoryOf(ref)?.directory).filter(Boolean));
      if (retained.has(directory)) return report(input.siteId, { status: "SKIPPED", reason: "STILL_REFERENCED_BY_RETAINED_VERSION", directory });
      try {
        const references = buildPublishingReferences(await options.publishingRows(input.siteId));
        if (references.unresolvedSiteIds.has(input.siteId))
          return report(input.siteId, { status: "SKIPPED", reason: "PUBLISHING_REFERENCE_UNRESOLVED", directory });
        if ([...references.sourceRefs.keys(), ...references.artifactRefs.keys()].some(ref => ref === directory || ref.startsWith(`${directory}/`)))
          return report(input.siteId, { status: "SKIPPED", reason: "PUBLISHING_REFERENCED", directory });
      } catch {
        return report(input.siteId, { status: "SKIPPED", reason: "PUBLISHING_REFERENCES_UNAVAILABLE", directory });
      }
      try {
        if (options.dryRun) return report(input.siteId, { status: "SKIPPED", reason: "DRY_RUN", directory });
        await options.artifacts.deletePrefix(directory);
        if (await options.artifacts.exists(directory)) return report(input.siteId, { status: "FAILED", reason: "DIRECTORY_STILL_PRESENT", directory });
        return report(input.siteId, { status: "DELETED", reason: "SUPERSEDED_BEYOND_PREVIOUS", directory });
      } catch {
        return report(input.siteId, { status: "FAILED", reason: "DELETE_FAILED", directory });
      }
    },
  };
}
