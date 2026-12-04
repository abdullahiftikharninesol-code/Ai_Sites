import type { SiteJob, SiteProject, SiteVersion } from "../sites/domain/entities.js";
export type UnnumberedSiteVersion = Omit<SiteVersion, "versionNumber">;
export interface SiteVersionCommitOptions {
  /** Records why the current version changed; generation/edit are inferred. */
  readonly operation?: "ROLLBACK";
  /** Generation only: commit delivered usage together with the first source version. */
  readonly generationJob?: SiteJob;
  /** Paid edit: delivered usage is committed with the saved source, before settlement. */
  readonly billingJob?: SiteJob;
}
export interface SiteVersionCommitter {
  commit(project: SiteProject, version: UnnumberedSiteVersion, expectedNumber?: number, options?: SiteVersionCommitOptions): Promise<SiteVersion>;
}
