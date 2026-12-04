import { ApplicationError } from "../../app/errors/application-error.js";
import { validateSiteTemplate, type SiteTemplate } from "../domain/site-template.js";
import type { TemplateVisibilityRepository } from "../repositories.js";
import type { ApprovedCatalogLineupEntry } from "./approved-catalog-lineup.js";

/**
 * Operator-controlled legacy archival plus hash-guarded single-version rollback
 * (including approved keys). Whole-key archival remains restricted to keys
 * outside the approved lineup, e.g. the legacy `restaurant` listing. This changes
 * only `status` on fully published versions: no record, version, artifact or
 * source package is deleted, and existing projects (which own their source
 * snapshots and never read the template record) are unaffected. Archived
 * versions disappear from discovery, unversioned instantiation and template
 * detail; restoring them returns the identical records to `active`.
 */
export type VisibilityRequest =
  | { readonly action: "archive"; readonly templateKey: string; readonly lineup: readonly ApprovedCatalogLineupEntry[] }
  | { readonly action: "rollback"; readonly templateKey: string; readonly version: number; readonly sourceSha256: string }
  | { readonly action: "restore"; readonly templateKey: string; readonly versions: readonly number[] };

export interface VisibilityChange {
  readonly version: number; readonly from: "active" | "archived"; readonly to: "active" | "archived";
  readonly expected?: { readonly id: string; readonly sourceSha256: string; readonly updatedAt: Date };
}

export interface VisibilityPlan {
  readonly action: VisibilityRequest["action"];
  readonly templateKey: string;
  readonly versions: readonly { readonly version: number; readonly status: SiteTemplate["status"] }[];
  readonly changes: readonly VisibilityChange[];
  /** Reversal arguments when the inverse cannot hide independently active versions. */
  readonly rollback?: string;
}

export interface VisibilityResult extends VisibilityPlan {
  readonly applied: readonly SiteTemplate[];
  readonly cacheInvalidated: true;
}

const refuse = (message: string): never => { throw new ApplicationError("VALIDATION_FAILED", message); };

export class TemplateCatalogVisibilityService {
  constructor(
    private readonly templates: TemplateVisibilityRepository,
    private readonly cache: { invalidateTemplateCatalogCache(): Promise<void> },
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Read-only. Validates every guard and returns the exact transitions. */
  async plan(request: VisibilityRequest): Promise<VisibilityPlan> {
    const versions = await this.templates.listTemplateVersions(request.templateKey);
    if (!versions.length) refuse(`Template ${request.templateKey} has no registered versions`);
    const summary = versions.map(item => ({ version: item.version, status: item.status }));
    if (request.action === "rollback") {
      if (!Number.isSafeInteger(request.version) || request.version < 1 || !/^[a-f0-9]{64}$/.test(request.sourceSha256))
        refuse("Rollback requires one positive version and its exact lowercase SHA-256");
      const record = versions.find(item => item.version === request.version);
      if (!record || record.status !== "active" || record.sourceSha256 !== request.sourceSha256)
        return refuse("Rollback target is not the expected active publication");
      const latest = await this.templates.findLatestActiveTemplate(request.templateKey);
      if (latest?.version !== request.version) refuse("Rollback must target the latest active version");
      try { validateSiteTemplate(record); } catch { return refuse("Rollback target lacks complete published artifacts"); }
      const changes: VisibilityChange[] = [{ version: record.version, from: "active", to: "archived",
        expected: { id: record.id, sourceSha256: request.sourceSha256, updatedAt: record.updatedAt } }];
      return { action: "rollback", templateKey: request.templateKey, versions: summary, changes,
        rollback: `--restore ${request.templateKey} --versions ${record.version}` };
    }
    if (request.action === "archive") {
      if (request.lineup.some(entry => entry.key === request.templateKey))
        refuse(`${request.templateKey} is in the approved catalog lineup and cannot be archived with this procedure`);
      // Never shrink the catalog below its target: every approved design must already be live.
      const missing: string[] = [];
      for (const entry of request.lineup) if (!(await this.templates.findLatestActiveTemplate(entry.key))) missing.push(entry.key);
      if (missing.length) refuse(`Approved templates are not yet active, so ${request.templateKey} stays visible: ${missing.join(", ")}`);
      // Archive every active version, so an older active version cannot resurface.
      const changes = versions.filter(item => item.status === "active").map(item => ({ version: item.version, from: "active" as const, to: "archived" as const }));
      if (!changes.length) refuse(`${request.templateKey} has no active version to archive`);
      return { action: "archive", templateKey: request.templateKey, versions: summary, changes,
        rollback: `--restore ${request.templateKey} --versions ${changes.map(change => change.version).join(",")}` };
    }
    if (!request.versions.length || new Set(request.versions).size !== request.versions.length || request.versions.some(value => !Number.isSafeInteger(value) || value < 1))
      refuse("Restore requires an explicit list of unique positive versions");
    const changes = request.versions.map(version => {
      const record = versions.find(item => item.version === version);
      if (!record) return refuse(`${request.templateKey} v${version} does not exist`);
      if (record.status !== "archived") return refuse(`${request.templateKey} v${version} is ${record.status}, not archived`);
      // Only versions that are complete publications may become visible again.
      try { validateSiteTemplate({ ...record, status: "active" }); } catch { return refuse(`${request.templateKey} v${version} lacks published artifacts and cannot be restored`); }
      return { version, from: "archived" as const, to: "active" as const };
    });
    // Archiving always hides every active version. It is not an exact inverse
    // if other versions were already active before this restore.
    return { action: "restore", templateKey: request.templateKey, versions: summary, changes,
      ...(!versions.some(item => item.status === "active") && request.versions.length === 1
        ? { rollback: `--rollback ${request.templateKey} --versions ${request.versions[0]} --expect-sha256 ${versions.find(item => item.version === request.versions[0])!.sourceSha256}` } : {}) };
  }

  /** Writes exactly the planned transitions, verifies readback and invalidates the catalog cache. */
  async apply(request: VisibilityRequest): Promise<VisibilityResult> {
    const plan = await this.plan(request);
    const applied: SiteTemplate[] = [];
    const timestamp = this.now();
    let attempted = false;
    try {
      for (const change of plan.changes) {
        attempted = true;
        const updated = await this.templates.transitionTemplateStatus(plan.templateKey, change.version, change.from, change.to, timestamp, change.expected);
        if (!updated || updated.status !== change.to)
          throw new ApplicationError("TEMPLATE_METADATA_CONFLICT",
            `${plan.templateKey} v${change.version} changed concurrently; ${applied.length} of ${plan.changes.length} transitions applied. Re-run the plan before continuing.`,
            { metadata: { applied: applied.map(item => item.version) } });
        applied.push(updated);
      }
    } finally {
      // A lost update acknowledgement can follow a successful write; invalidate
      // after an attempted transition even when readback did not reach us.
      if (attempted) await this.cache.invalidateTemplateCatalogCache();
    }
    return { ...plan, applied, cacheInvalidated: true };
  }
}
