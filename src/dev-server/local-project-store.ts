import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ApplicationError } from "../app/errors/application-error.js";
import type { SiteJob, SiteProject, SiteVersion } from "../sites/domain/entities.js";
import type { SiteJobRepository, SiteProjectRepository, SiteVersionRepository } from "../persistence/repositories.js";
import type { SiteVersionCommitter } from "../persistence/version-committer.js";
import { arrayHistoryReader } from "../sites/history/prompt-history.js";
import type { UserProvidedAsset } from "../sites/assets/user-asset-ingestion.js";
export interface LocalEditRequest { key: string; owner: string; siteId: string; signature: string; jobId: string; requestId?: string; baseVersionId?: string; versionId?: string; createdAt: Date }

interface State {
  schema: 1;
  projects: SiteProject[];
  versions: SiteVersion[];
  jobs: SiteJob[];
  sessions: Record<string, string>;
  assets?: { ownerId: string; asset: UserProvidedAsset }[];
  editRequests?: LocalEditRequest[];
}
const copy = <T>(value: T): T => structuredClone(value);
const error = (message: string) => new ApplicationError("PERSISTENCE_INITIALIZATION_FAILED", message);

/** Single development process, atomic file replacement; no database or billing connection. */
export class LocalProjectStore {
  private queue: Promise<unknown> = Promise.resolve();
  private state: State = { schema: 1, projects: [], versions: [], jobs: [], sessions: {} };
  constructor(private readonly root: string) {}

  async open() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try {
      const value = JSON.parse(await readFile(join(this.root, "projects.json"), "utf8"), (key: string, entry: unknown): unknown =>
        /At$/.test(key) && typeof entry === "string" && /^\d{4}-\d\d-\d\dT/.test(entry) ? new Date(entry) : entry) as State;
      if (value.schema !== 1 || !Array.isArray(value.projects) || !Array.isArray(value.versions) || !Array.isArray(value.jobs) || !value.sessions || typeof value.sessions !== "object") throw error("Invalid local project store; existing file was preserved");
      if (value.assets !== undefined && !Array.isArray(value.assets)) throw error("Invalid local asset metadata; existing file was preserved");
      if (value.editRequests !== undefined && !Array.isArray(value.editRequests)) throw error("Invalid edit request metadata; existing file was preserved");
      this.state = value;
      // An interrupted local job is explicit failure, never a fabricated success or billing recovery.
      if (value.jobs.some(job => job.status === "RUNNING" || job.status === "QUEUED")) await this.change(state => {
        state.jobs = state.jobs.map(job => job.status === "RUNNING" || job.status === "QUEUED" ? { ...job, status: "FAILED", stage: "FAILED", errorCode: "LOCAL_PROCESS_INTERRUPTED", errorMessage: "Local server restarted before this operation finished", updatedAt: new Date() } : job);
      });
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code !== "ENOENT") throw reason;
    }
  }

  change<T>(action: (state: State) => T): Promise<T> {
    const next = this.queue.catch(() => undefined).then(async () => {
      const state = copy(this.state), result = action(state);
      const temporary = join(this.root, `projects-${randomUUID()}.tmp`);
      await writeFile(temporary, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      await rename(temporary, join(this.root, "projects.json"));
      this.state = state;
      return result;
    });
    this.queue = next;
    return next;
  }

  async session(hash: string, create = false): Promise<string | undefined> {
    if (this.state.sessions[hash]) return this.state.sessions[hash];
    if (!create) return undefined;
    return this.change(state => state.sessions[hash] ??= `local-guest:${randomUUID()}`);
  }
  saveAsset(ownerId: string, asset: UserProvidedAsset) {
    return this.change(state => { state.assets = [...state.assets ?? [], { ownerId, asset: copy(asset) }]; });
  }
  asset(ownerId: string, id: string) { return copy(this.state.assets?.find(row => row.ownerId === ownerId && row.asset.id === id)?.asset); }
  editRequest(key: string) { return copy(this.state.editRequests?.find(row => row.key === key)); }
  editRequestByJob(owner: string, jobId: string) { return copy(this.state.editRequests?.find(row => row.owner === owner && row.jobId === jobId)); }
  claimEdit(request: LocalEditRequest) {
    return this.change(state => {
      const previous = state.editRequests?.find(row => row.key === request.key);
      if (previous) {
        if (previous.signature !== request.signature) throw Object.assign(new Error("The edit request ID was already used for different instructions"), { code: "INVALID_REQUEST" });
        return { request: copy(previous), created: false };
      }
      state.editRequests = [...state.editRequests ?? [], copy(request)];
      return { request: copy(request), created: true };
    });
  }

  readonly projects: SiteProjectRepository = {
    getById: async id => copy(this.state.projects.find(row => row.id === id)),
    getBySlug: async slug => copy(this.state.projects.find(row => row.slug === slug)),
    // Most recent activity first, the same contract as the MongoDB repository (updatedAt descending).
    listByOwner: async owner => ({ items: copy(this.state.projects.filter(row => row.ownerId === owner)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime() || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())) }),
    save: project => this.change(state => {
      const previous = state.projects.find(row => row.id === project.id);
      if (previous && previous.ownerId !== project.ownerId) throw new ApplicationError("SITE_NOT_FOUND", "Site not found");
      state.projects = [...state.projects.filter(row => row.id !== project.id), copy(project)];
    }),
  };
  readonly versions: SiteVersionRepository = {
    getById: async id => copy(this.state.versions.find(row => row.id === id)),
    listBySite: async id => ({ items: copy(this.state.versions.filter(row => row.siteId === id).sort((a, b) => a.versionNumber - b.versionNumber)) }),
    save: version => this.change(state => {
      if (state.versions.some(row => row.id === version.id)) throw new Error("Local versions are immutable");
      state.versions.push(copy(version));
    }),
  };
  readonly jobs: SiteJobRepository = {
    history: arrayHistoryReader(() => this.state.jobs),
    getById: async id => copy(this.state.jobs.find(row => row.id === id)),
    listBySite: async id => ({ items: copy(this.state.jobs.filter(row => row.siteId === id)) }),
    save: job => this.change(state => {
      const current = state.jobs.find(row => row.id === job.id);
      if (current?.billingStatus === "CHARGED" && job.billingStatus !== "CHARGED" || current?.billingStatus === "PENDING" && job.billingStatus === "NOT_CHARGED") return;
      state.jobs = [...state.jobs.filter(row => row.id !== job.id), copy(job)];
    }),
    claimGeneration: job => this.change(state => {
      if (state.jobs.some(row => row.id === job.id)) return false;
      state.jobs.push(copy(job)); return true;
    }),
    claimBilling: (id, intent) => this.change(state => {
      const job = state.jobs.find(row => row.id === id);
      if (!job || job.status !== "SUCCEEDED" || !job.websiteGenerated || job.billingStatus !== "NOT_CHARGED") return false;
      state.jobs = state.jobs.map(row => row.id === id ? { ...row, ...intent, billingStatus: "PENDING", updatedAt: new Date() } : row);
      return true;
    }),
    listPendingBillingForUser: async user => copy(this.state.jobs.filter(job => job.billingStatus === "PENDING" && job.userId === user)),
    listPendingBilling: async (before, limit) => copy(this.state.jobs.filter(job => job.billingStatus === "PENDING" && job.updatedAt < before).slice(0, limit)),
    leasePendingBilling: (id, before, now) => this.change(state => {
      const job = state.jobs.find(row => row.id === id);
      if (!job || job.billingStatus !== "PENDING" || job.updatedAt >= before) return false;
      state.jobs = state.jobs.map(row => row.id === id ? { ...row, updatedAt: now } : row); return true;
    }),
  };
  readonly committer: SiteVersionCommitter = {
    commit: (project, draft, expectedNumber, options) => this.change(state => {
      const current = state.projects.find(row => row.id === project.id);
      if (!current || current.ownerId !== project.ownerId || draft.siteId !== project.id) throw new ApplicationError("SITE_NOT_FOUND", "Site not found");
      const versionNumber = Math.max(0, ...state.versions.filter(row => row.siteId === project.id).map(row => row.versionNumber)) + 1;
      if (current.latestVersionId !== project.latestVersionId || (expectedNumber !== undefined && expectedNumber !== versionNumber)) throw new ApplicationError("VERSION_CONFLICT", "The current local version changed");
      if (draft.buildStatus !== "SUCCEEDED" || draft.browserQAStatus === "FAILED" || state.versions.some(row => row.id === draft.id)) throw new ApplicationError("VALIDATION_FAILED", "Only a new validated version can be saved");
      const version = { ...copy(draft), versionNumber };
      if (options?.generationJob || options?.billingJob) {
        const job = (options.billingJob ?? options.generationJob)!;
        if ((job.operation === "GENERATE" ? versionNumber !== 1 : versionNumber < 2) || job.siteId !== project.id || job.userId !== project.ownerId || job.status !== "SUCCEEDED" || !job.websiteGenerated) throw error("Invalid billing commit");
        state.jobs = [...state.jobs.filter(row => row.id !== job.id), copy(job)];
      }
      state.versions.push(version);
      // Bind an accepted HTTP edit to its saved version in this same atomic checkpoint.
      for (const request of state.editRequests ?? []) if (request.siteId === project.id && request.owner === project.ownerId && !request.versionId &&
        (options?.billingJob?.id === request.jobId || state.jobs.some(job => job.id === request.jobId && job.operation === "EDIT" && ["QUEUED", "RUNNING"].includes(job.status)))) {
        request.versionId = version.id;
        // The saved version and delivered-usage intent survive the same file checkpoint, even if the process stops before Mongo settlement.
        state.jobs = state.jobs.map(job => job.id === request.jobId && job.billingAttemptId && job.creditsCalculated !== undefined
          ? { ...job, status: "SUCCEEDED", stage: "COMPLETED", websiteGenerated: true, billingStatus: "PENDING", updatedAt: new Date() } : job);
      }
      state.projects = state.projects.map(row => row.id === project.id ? { ...copy(project), name: current.name, slug: current.slug, latestVersionId: version.id, versionNumber, lastOperation: versionNumber === 1 ? "GENERATE" : options?.operation ?? "EDIT", status: "ACTIVE", updatedAt: new Date() } : row);
      return version;
    }),
  };
}
