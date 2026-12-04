import { createHash, randomUUID } from "node:crypto";
import { ApplicationError } from "../app/errors/application-error.js";
import type { SiteJobRepository } from "../persistence/repositories.js";
import type { SiteJob } from "../sites/domain/entities.js";
import type { JobId, SiteId, UserId } from "../shared/types.js";
const invalid = (message: string) => Object.assign(new Error(message), { code: "INVALID_REQUEST" });

/** Client retry identity, scoped to authenticated owner; identical prompts with new IDs are new generations. */
export async function claimGenerationRequest(jobs: SiteJobRepository, owner: string, provider: string, input: {
  prompt: string; requestId?: string; attachments?: unknown; references?: unknown;
}) {
  const requestId = input.requestId ?? randomUUID();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(requestId)) throw invalid("Invalid generationRequestId");
  const id = createHash("sha256").update(JSON.stringify(["GENERATE", owner, requestId])).digest("hex") as JobId;
  const fingerprint = createHash("sha256").update(JSON.stringify([input.prompt, provider, input.attachments ?? [], input.references ?? []])).digest("hex");
  const now = new Date();
  const job: SiteJob = { id, siteId: randomUUID() as SiteId, userId: owner as UserId, provider, operation: "GENERATE", prompt: input.prompt,
    generationRequestId: requestId, generationFingerprint: fingerprint, status: "QUEUED", stage: "QUEUED", billingStatus: "NOT_CHARGED",
    logicalCalls: 0, physicalRequests: 0, retries: 0, modelOutputReceived: false, websiteGenerated: false, createdAt: now, updatedAt: now };
  if (!jobs.claimGeneration) throw new ApplicationError("PROVIDER_CONFIGURATION_ERROR", "Durable generation requests are unavailable");
  let created: boolean;
  try { created = await jobs.claimGeneration(job); }
  catch (error) { // Concurrent upserts may lose the unique jobId race; only an existing matching claim is a retry.
    if (!await jobs.getById(id)) throw error; created = false;
  }
  const accepted = created ? job : await jobs.getById(id);
  if (!accepted || accepted.userId !== owner || accepted.operation !== "GENERATE" || accepted.generationFingerprint !== fingerprint)
    throw invalid("The generation request ID was already used for different instructions");
  return { created, job: accepted };
}

export function recoveredGeneration(job: SiteJob, versionId?: string) {
  const interrupted = ["QUEUED", "RUNNING"].includes(job.status);
  return { id: job.id, operation: "GENERATE" as const, historyJobId: job.id, projectId: job.siteId,
    ...(versionId ? { versionId } : {}), generationRequestId: job.generationRequestId,
    status: interrupted ? "FAILED" as const : job.status, currentStage: job.stage,
    ...((interrupted || job.status === "FAILED") ? { error: { code: job.errorCode ?? "LOCAL_PROCESS_INTERRUPTED", message: job.errorMessage ?? "Generation was interrupted; this accepted request will not invoke AI again." } } : {}),
    createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(), events: [] };
}
