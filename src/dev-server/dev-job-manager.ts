import { randomUUID } from "node:crypto";
import type { SiteProgressEvent, InMemoryProgressBus } from "../sites/application/progress.js";
import type { AgentTaskTelemetry } from "../agents/intelligence/intelligence-types.js";
import type { UserCreditQuotaPayload } from "../billing/getchatly-quota-notification.js";
import type { SiteJobBillingStatus } from "../sites/domain/entities.js";

export type DevJobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
export interface DevJobEvent {
  readonly type: string;
  readonly stage: string;
  readonly message: string;
  readonly timestamp: string;
  readonly progress?: number;
  readonly intelligence?: AgentTaskTelemetry;
}
export interface DevJobRecord {
  readonly id: string;
  readonly operation: "GENERATE" | "EDIT";
  status: DevJobStatus;
  currentStage: string;
  readonly createdAt: string;
  updatedAt: string;
  projectId?: string;
  versionId?: string;
  /** Durable sites_jobs identity used to reconcile live requests with saved history. */
  historyJobId?: string;
  editOutcome?: "APPLIED" | "NO_CHANGES_REQUIRED";
  preview?: { sessionId: string; url: string };
  billingStatus?: SiteJobBillingStatus;
  creditsCharged?: number;
  subscriberQuota?: UserCreditQuotaPayload;
  error?: {
    code: string;
    message: string;
    status?: number;
    providerCode?: string;
    providerParam?: string;
    requestId?: string;
    retryable?: boolean;
    failureStage?: string;
    quotaCategory?: string;
    retryAfterSeconds?: number;
    diagnostics?: string;
    /** Request-review failures: what in the prompt cannot be built, in plain language. */
    requestIssue?: "UNSUPPORTED_FEATURES" | "CONFLICTING_INSTRUCTIONS";
    unsupportedFeatures?: string[];
    matchedPhrases?: string[];
    conflictingFeatures?: string[];
  };
  intelligence?: readonly AgentTaskTelemetry[];
  readonly events: DevJobEvent[];
}
export class DevJobManager {
  readonly #jobs = new Map<string, DevJobRecord>();
  // Kept beside the record so job responses and socket payloads are unchanged.
  readonly #owners = new Map<string, string>();
  readonly #listeners = new Map<string, Set<(event: DevJobEvent) => void>>();
  #mutationRunning = false;
  /** True while a generation or edit may still commit a new version. */
  get mutationRunning(): boolean {
    return this.#mutationRunning;
  }
  constructor(private readonly progress: InMemoryProgressBus) {}
  start(
    operation: DevJobRecord["operation"],
    execute: (onIntelligence: (updates: readonly AgentTaskTelemetry[]) => void, outerRequestId: string) => Promise<{
      projectId: string;
      versionId: string;
      editOutcome?: "APPLIED" | "NO_CHANGES_REQUIRED";
      preview?: { sessionId: string; url: string };
      intelligence?: readonly AgentTaskTelemetry[];
      billingStatus?: SiteJobBillingStatus;
      creditsCharged?: number;
      subscriberQuota?: UserCreditQuotaPayload;
    }>,
    ownerId?: string,
    operationId?: string,
  ): DevJobRecord {
    if (this.#mutationRunning)
      throw Object.assign(new Error("Another generation or edit is already running"), {
        code: "DEV_JOB_BUSY",
      });
    for (const [id, job] of this.#jobs) {
      if (job.status === "SUCCEEDED" || job.status === "FAILED") {
        if (this.#jobs.size >= 100 || Date.now() - Date.parse(job.updatedAt) > 86_400_000) {
          this.#jobs.delete(id);
          this.#owners.delete(id);
          this.#listeners.delete(id);
        }
      }
    }
    const now = new Date().toISOString();
    const job: DevJobRecord = {
      id: operationId ?? randomUUID(),
      operation,
      status: "QUEUED",
      currentStage: "QUEUED",
      createdAt: now,
      updatedAt: now,
      events: [],
    };
    this.#jobs.set(job.id, job);
    if (ownerId) this.#owners.set(job.id, ownerId);
    console.info(`[sites] job=${job.id} operation=${operation} status=QUEUED`);
    this.#emit(job, {
      type: "JOB_STARTED",
      stage: "QUEUED",
      message: `${operation.toLowerCase()} queued`,
      timestamp: now,
      progress: 0,
    });
    this.#mutationRunning = true;
    let workflowJobId: string | undefined;
    const unsubscribe = this.progress.subscribe((event: SiteProgressEvent) => {
      if (!workflowJobId) workflowJobId = event.jobId;
      if (event.jobId !== workflowJobId) return;
      job.historyJobId = event.jobId;
      job.projectId = event.siteId;
      job.currentStage = event.state;
      job.updatedAt = event.timestamp.toISOString();
      console.info(
        `[sites] job=${job.id} operation=${operation} stage=${event.state} progress=${event.progress}`,
      );
      this.#emit(job, {
        type: `WORKFLOW_${event.state}`,
        stage: event.state,
        message: event.message,
        timestamp: event.timestamp.toISOString(),
        progress: event.progress,
      });
    });
    const onIntelligence = (updates: readonly AgentTaskTelemetry[]) => {
      const tasks = new Map((job.intelligence ?? []).map((task) => [task.taskKind, task]));
      for (const task of updates) {
        tasks.set(task.taskKind, task);
        const timestamp = new Date().toISOString();
        job.updatedAt = timestamp;
        this.#emit(job, {
          type: "INTELLIGENCE_TASK_UPDATED",
          stage: "INTELLIGENCE",
          message: `${task.taskKind} ${task.status}`,
          timestamp,
          intelligence: task,
        });
      }
      job.intelligence = [...tasks.values()];
    };
    void Promise.resolve()
      .then(() => {
        job.status = "RUNNING";
        return execute(onIntelligence, job.id);
      })
      .then(({ projectId, versionId, editOutcome, preview, intelligence, billingStatus, creditsCharged, subscriberQuota }) => {
        job.projectId = projectId;
        job.versionId = versionId;
        if (editOutcome) job.editOutcome = editOutcome;
        if (preview) job.preview = preview;
        if (intelligence) job.intelligence = intelligence;
        if (billingStatus) job.billingStatus = billingStatus;
        if (creditsCharged !== undefined) job.creditsCharged = creditsCharged;
        if (subscriberQuota) job.subscriberQuota = subscriberQuota;
        job.status = "SUCCEEDED";
        job.currentStage = "COMPLETED";
        job.updatedAt = new Date().toISOString();
        console.info(
          `[sites] job=${job.id} operation=${operation} status=SUCCEEDED project=${projectId} version=${versionId}`,
        );
        this.#emit(job, {
          type: "JOB_COMPLETED",
          stage: "COMPLETED",
          message: `${operation.toLowerCase()} completed`,
          timestamp: job.updatedAt,
          progress: 100,
        });
      })
      .catch((error: unknown) => {
        const candidate = (error ?? {}) as {
          code?: string;
          message?: string;
          retryable?: boolean;
          metadata?: Readonly<Record<string, unknown>>;
        };
        const metadata = candidate.metadata ?? {};
        // A failed job cannot leave a task mid-flight; keep its provider and
        // token fields and only settle the status.
        const unsettled = (job.intelligence ?? []).filter((task) => task.status === "RUNNING");
        if (unsettled.length)
          onIntelligence(unsettled.map((task) => ({ ...task, status: "FAILED", success: false })));
        job.status = "FAILED";
        job.currentStage = "FAILED";
        job.updatedAt = new Date().toISOString();
        job.error = {
          code: candidate.code ?? "DEV_OPERATION_FAILED",
          message: candidate.message ?? "Development operation failed",
          ...(typeof metadata.failureStage === "string" ? { failureStage: metadata.failureStage } : {}),
          ...(typeof metadata.status === "number" ? { status: metadata.status } : {}),
          ...(typeof metadata.quotaCategory === "string"
            ? { quotaCategory: metadata.quotaCategory }
            : {}),
          ...(typeof metadata.retryAfterSeconds === "number"
            ? { retryAfterSeconds: metadata.retryAfterSeconds }
            : {}),
          ...(typeof metadata.providerCode === "string"
            ? { providerCode: metadata.providerCode }
            : {}),
          ...(typeof metadata.providerParam === "string"
            ? { providerParam: metadata.providerParam }
            : {}),
          ...(typeof metadata.requestId === "string" ? { requestId: metadata.requestId } : {}),
          ...(typeof candidate.retryable === "boolean" ? { retryable: candidate.retryable } : {}),
          ...(typeof metadata.diagnostics === "string"
            ? { diagnostics: metadata.diagnostics.slice(-8_000) }
            : {}),
          ...(metadata.requestIssue === "UNSUPPORTED_FEATURES" || metadata.requestIssue === "CONFLICTING_INSTRUCTIONS"
            ? { requestIssue: metadata.requestIssue } : {}),
          ...requestReviewList("unsupportedFeatures", metadata.unsupportedFeatures),
          ...requestReviewList("matchedPhrases", metadata.matchedPhrases),
          ...requestReviewList("conflictingFeatures", metadata.conflictingFeatures),
        };
        console.error(
          `[sites] job=${job.id} operation=${operation} status=FAILED code=${job.error.code} message=${job.error.message}`,
          {
            ...(job.error.status !== undefined ? { status: job.error.status } : {}),
            ...(job.error.providerCode ? { providerCode: job.error.providerCode } : {}),
            ...(job.error.providerParam ? { providerParam: job.error.providerParam } : {}),
            ...(job.error.requestId ? { requestId: job.error.requestId } : {}),
            ...(job.error.retryable !== undefined ? { retryable: job.error.retryable } : {}),
          },
        );
        this.#emit(job, {
          type: "JOB_FAILED",
          stage: "FAILED",
          message: job.error.message,
          timestamp: job.updatedAt,
        });
      })
      .finally(() => {
        unsubscribe();
        this.#mutationRunning = false;
      });
    return job;
  }
  get(id: string) {
    return this.#jobs.get(id);
  }
  /** User-facing lookup: a job only resolves for the owner that started it. */
  getOwned(id: string, ownerId: string) {
    return this.#owners.get(id) === ownerId ? this.#jobs.get(id) : undefined;
  }
  hasActiveProject(projectId: string) {
    return [...this.#jobs.values()].some(
      (job) => job.projectId === projectId && job.status !== "SUCCEEDED" && job.status !== "FAILED",
    );
  }
  subscribe(id: string, listener: (event: DevJobEvent) => void) {
    const set = this.#listeners.get(id) ?? new Set();
    set.add(listener);
    this.#listeners.set(id, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.#listeners.delete(id);
    };
  }
  #emit(job: DevJobRecord, event: DevJobEvent) {
    job.events.push(event);
    if (job.events.length > 500) job.events.splice(0, job.events.length - 500);
    for (const listener of this.#listeners.get(job.id) ?? []) {
      try {
        listener(event);
      } catch {
        // A disconnected progress consumer must not change the workflow outcome.
      }
    }
  }
}

/** Bounded, string-only lists copied from request-review error metadata. */
function requestReviewList<K extends string>(key: K, value: unknown): Partial<Record<K, string[]>> {
  if (!Array.isArray(value)) return {};
  const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 6).map(item => item.slice(0, 120));
  return items.length ? ({ [key]: items } as Partial<Record<K, string[]>>) : {};
}
