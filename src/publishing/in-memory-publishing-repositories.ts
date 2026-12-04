import { randomUUID } from "node:crypto";
import { VercelConfigurationConflictError, connectionGeneration, type ActiveVercelConnection, type RenewedVercelToken, type VercelConnectionRecord, type VercelIntegrationRepository, type VercelOAuthStateRecord } from "../integrations/vercel/vercel-connection-repository.js";
import type { ProjectLinkClaim, VercelProjectLinkRecord, VercelProjectLinkRepository } from "../integrations/vercel/vercel-project-link-repository.js";
import type { PublishPreparationArtifact, PublishPreparationCompletion, PublishPreparationRecord, PublishPreparationRepository } from "./publish-preparation-repository.js";
import { PUBLICATION_HISTORY_LIMIT, SETTLED_DEPLOYMENT_STATES, historyEntryOf, type PublishOperationRecord, type SitePublicationRecord, type VercelPublishRepository } from "./vercel-publish-repository.js";

const omit = <T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> => {
  const copy = { ...value }; for (const key of keys) delete copy[key]; return copy;
};

export class InMemoryVercelIntegrationRepository implements VercelIntegrationRepository {
  readonly states = new Map<string, VercelOAuthStateRecord>();
  readonly connections = new Map<string, VercelConnectionRecord>();
  readonly lifecycles = new Map<string, string>();
  async beginAuthorization(ownerId: string, lifecycleId: string) { this.lifecycles.set(ownerId, lifecycleId); }
  async isCurrentAuthorization(ownerId: string, lifecycleId: string) { return this.lifecycles.get(ownerId) === lifecycleId; }
  async invalidatePendingAuthorization(ownerId: string) {
    if (this.connections.get(ownerId)?.status !== "active") this.lifecycles.set(ownerId, randomUUID());
  }
  async createState(record: VercelOAuthStateRecord) {
    if (this.states.has(record.stateHash)) throw new Error("duplicate state");
    this.states.set(record.stateHash, { ...record });
  }
  async consumeState(stateHash: string, now: Date) {
    const record = this.states.get(stateHash);
    if (!record || record.consumedAt || record.expiresAt <= now) return undefined;
    this.states.set(stateHash, { ...record, consumedAt: now });
    const context = record.siteId
      ? { ownerId: record.ownerId, siteId: record.siteId }
      : { ownerId: record.ownerId };
    return { ...context, ...(record.lifecycleId ? { lifecycleId: record.lifecycleId } : {}) };
  }
  async expireOpenStates(ownerId: string, now: Date) {
    for (const [hash, record] of this.states)
      if (record.ownerId === ownerId && !record.consumedAt)
        this.states.set(hash, { ...record, consumedAt: now });
  }
  async findActiveConnection(ownerId: string) {
    const record = this.connections.get(ownerId);
    return record?.status === "active" && record.encryptedAccessToken
      ? (record as ActiveVercelConnection)
      : undefined;
  }
  async findConnectionByConfiguration(configurationId: string) {
    return [...this.connections.values()].find((c) => c.configurationId === configurationId);
  }
  async saveConnection(record: ActiveVercelConnection, lifecycleId?: string) {
    const other = await this.findConnectionByConfiguration(record.configurationId);
    if (other && other.ownerId !== record.ownerId) throw new VercelConfigurationConflictError();
    if (lifecycleId && this.lifecycles.get(record.ownerId) !== lifecycleId) return false;
    if (!lifecycleId) this.lifecycles.set(record.ownerId, randomUUID());
    this.connections.set(record.ownerId, { ...record });
    return true;
  }
  #matches(ownerId: string, configurationId: string, generation?: string) {
    const record = this.connections.get(ownerId);
    return record?.status === "active" && record.configurationId === configurationId && (!generation || connectionGeneration(record) === generation) ? record : undefined;
  }
  async markDisconnected(ownerId: string, configurationId: string, now: Date, generation?: string) {
    const record = this.#matches(ownerId, configurationId, generation);
    if (!record) return false;
    this.lifecycles.set(ownerId, randomUUID());
    const rest: { -readonly [K in keyof VercelConnectionRecord]?: VercelConnectionRecord[K] } = {
      ...record,
    };
    delete rest.encryptedAccessToken;
    delete rest.accessTokenExpiresAt;
    delete rest.renewalLeaseId;
    delete rest.renewalLeaseUntil;
    this.connections.set(ownerId, {
      ...(rest as VercelConnectionRecord),
      status: "disconnected",
      disconnectedAt: now,
      updatedAt: now,
    });
    return true;
  }
  async saveVerification(ownerId: string, configurationId: string, verification: NonNullable<VercelConnectionRecord["verification"]>, generation?: string) {
    const record = this.#matches(ownerId, configurationId, generation);
    if (record) this.connections.set(ownerId, { ...record, verification: { ...verification } });
  }
  async claimTokenRenewal(ownerId: string, configurationId: string, generation: string, leaseId: string, now: Date, until: Date) {
    const record = this.#matches(ownerId, configurationId, generation);
    if (!record || (record.renewalLeaseUntil && record.renewalLeaseUntil > now)) return false;
    this.connections.set(ownerId, { ...record, renewalLeaseId: leaseId, renewalLeaseUntil: until });
    return true;
  }
  async saveRenewedToken(ownerId: string, configurationId: string, generation: string, token: RenewedVercelToken, now: Date) {
    const record = this.#matches(ownerId, configurationId, generation);
    if (!record?.encryptedAccessToken || (record.accessTokenExpiresAt && record.accessTokenExpiresAt >= token.accessTokenExpiresAt)) return false;
    const next: { -readonly [K in keyof VercelConnectionRecord]?: VercelConnectionRecord[K] } = { ...record, ...token, updatedAt: now };
    delete next.renewalLeaseId;
    delete next.renewalLeaseUntil;
    this.connections.set(ownerId, next as VercelConnectionRecord);
    return true;
  }
  async releaseTokenRenewal(ownerId: string, leaseId: string) {
    const record = this.connections.get(ownerId);
    if (record?.renewalLeaseId !== leaseId) return;
    const next: { -readonly [K in keyof VercelConnectionRecord]?: VercelConnectionRecord[K] } = { ...record };
    delete next.renewalLeaseId;
    delete next.renewalLeaseUntil;
    this.connections.set(ownerId, next as VercelConnectionRecord);
  }
}

export class InMemoryPublishPreparationRepository implements PublishPreparationRepository {
  readonly records = new Map<string, PublishPreparationRecord>();
  async insert(record: PublishPreparationRecord) {
    if (this.records.has(record.idempotencyKey)) return false;
    this.records.set(record.idempotencyKey, structuredClone(record));
    return true;
  }
  async findByKey(key: string) {
    const record = this.records.get(key);
    return record ? structuredClone(record) : undefined;
  }
  async findOwned(ownerId: string, preparationId: string) {
    const record = [...this.records.values()].find((r) => r.preparationId === preparationId && r.ownerId === ownerId);
    return record ? structuredClone(record) : undefined;
  }
  async findLatestForSite(ownerId: string, siteId: string) {
    const record = [...this.records.values()]
      .filter((r) => r.ownerId === ownerId && r.siteId === siteId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return record ? structuredClone(record) : undefined;
  }
  async claim(key: string, input: Parameters<PublishPreparationRepository["claim"]>[1]) {
    const record = this.records.get(key);
    if (!record) return undefined;
    const claimable =
      (record.status === "PREPARATION_FAILED" && record.failure?.retryable === true && record.attempt < input.maxAttempts) ||
      (record.status === "PREPARING" && !!record.leaseExpiresAt && record.leaseExpiresAt <= input.now && record.attempt < input.maxAttempts) ||
      (record.status === "READY_TO_DEPLOY" && !!record.expiresAt && record.expiresAt <= input.now);
    if (!claimable) return undefined;
    const next: PublishPreparationRecord = { ...omit(record, "failure", "completedAt", "expiresAt"), status: "PREPARING", leaseExpiresAt: input.leaseExpiresAt, updatedAt: input.now, connection: input.connection, attempt: record.attempt + 1 };
    this.records.set(key, next);
    return structuredClone(next);
  }
  #byId(preparationId: string, attempt: number) {
    const record = [...this.records.values()].find((r) => r.preparationId === preparationId);
    return record && record.attempt === attempt && record.status === "PREPARING" ? record : undefined;
  }
  async saveArtifact(preparationId: string, attempt: number, artifact: PublishPreparationArtifact, metrics: NonNullable<PublishPreparationRecord["metrics"]>, now: Date) {
    const record = this.#byId(preparationId, attempt);
    if (!record) return false;
    this.records.set(record.idempotencyKey, { ...record, artifact, metrics, updatedAt: now });
    return true;
  }
  async complete(preparationId: string, attempt: number, completion: PublishPreparationCompletion) {
    const record = this.#byId(preparationId, attempt);
    if (!record) return false;
    this.records.set(record.idempotencyKey, {
      ...omit(record, "leaseExpiresAt", "failure"),
      status: completion.status,
      completedAt: completion.completedAt,
      updatedAt: completion.completedAt,
      ...(completion.project ? { project: completion.project } : {}),
      ...(completion.failure ? { failure: completion.failure } : {}),
      ...(completion.expiresAt ? { expiresAt: completion.expiresAt } : {}),
    });
    return true;
  }
}

export class InMemoryVercelProjectLinkRepository implements VercelProjectLinkRepository {
  readonly links = new Map<string, VercelProjectLinkRecord>();
  async find(siteId: string) {
    const link = this.links.get(siteId);
    return link ? { ...link } : undefined;
  }
  async claimCreation(claim: ProjectLinkClaim) {
    const link = this.links.get(claim.siteId);
    if (link) {
      const takeover =
        link.ownerId === claim.ownerId &&
        ((link.status === "CREATING" && !!link.leaseExpiresAt && link.leaseExpiresAt <= claim.now) ||
          link.status === "STALE" ||
          (link.status === "LINKED" && (link.configurationId !== claim.configurationId || link.accountId !== claim.accountId)));
      if (!takeover) return false;
    }
    this.links.set(claim.siteId, {
      ...(link ? omit(link, "projectId", "linkedAt") : {}),
      siteId: claim.siteId,
      ownerId: claim.ownerId,
      configurationId: claim.configurationId,
      accountId: claim.accountId,
      teamId: claim.teamId,
      projectName: claim.projectName,
      status: "CREATING",
      leaseId: claim.leaseId,
      leaseExpiresAt: claim.leaseExpiresAt,
      createdAt: link?.createdAt ?? claim.now,
      updatedAt: claim.now,
    });
    return true;
  }
  async completeLink(siteId: string, leaseId: string, project: Parameters<VercelProjectLinkRepository["completeLink"]>[2]) {
    const link = this.links.get(siteId);
    if (!link || link.leaseId !== leaseId || link.status !== "CREATING") return false;
    this.links.set(siteId, { ...omit(link, "leaseId", "leaseExpiresAt"), status: "LINKED", projectId: project.projectId, projectName: project.projectName, accountId: project.accountId, linkedAt: project.now, updatedAt: project.now });
    return true;
  }
  async releaseLease(siteId: string, leaseId: string, now: Date) {
    const link = this.links.get(siteId);
    if (link?.leaseId === leaseId && link.status === "CREATING") this.links.set(siteId, { ...link, leaseExpiresAt: now, updatedAt: now });
  }
  async markStale(siteId: string, projectId: string, now: Date) {
    const link = this.links.get(siteId);
    if (link?.projectId === projectId && link.status === "LINKED") this.links.set(siteId, { ...link, status: "STALE", updatedAt: now });
  }
}

export class InMemoryVercelPublishRepository implements VercelPublishRepository {
  readonly operations = new Map<string, PublishOperationRecord>();
  readonly publications = new Map<string, SitePublicationRecord>();
  async insertActive(record: PublishOperationRecord) {
    if ([...this.operations.values()].some((op) => op.siteId === record.siteId && op.active)) return false;
    this.operations.set(record.operationId, structuredClone(record));
    return true;
  }
  async findActive(siteId: string) {
    const op = [...this.operations.values()].find((o) => o.siteId === siteId && o.active);
    return op ? structuredClone(op) : undefined;
  }
  async findLatest(ownerId: string, siteId: string) {
    const op = [...this.operations.values()].filter((o) => o.ownerId === ownerId && o.siteId === siteId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return op ? structuredClone(op) : undefined;
  }
  async claim(operationId: string, input: Parameters<VercelPublishRepository["claim"]>[1]) {
    const op = this.operations.get(operationId);
    if (!op || op.attempt >= input.maxAttempts) return undefined;
    const claimable = (op.status === "FAILED" && op.failure?.retryable) || op.status === "VERIFICATION_INCONCLUSIVE" ||
      (["PREPARING", "UPLOADING", "DEPLOYING"].includes(op.status) && !!op.leaseExpiresAt && op.leaseExpiresAt <= input.now);
    if (!claimable) return undefined;
    if ([...this.operations.values()].some((o) => o.siteId === op.siteId && o.active && o.operationId !== operationId)) return undefined;
    const next: PublishOperationRecord = { ...omit(op, "failure", "completedAt", "reconcileLeaseToken", "reconcileLeaseExpiresAt"), active: true, leaseExpiresAt: input.leaseExpiresAt, updatedAt: input.now, attempt: op.attempt + 1 };
    this.operations.set(operationId, next);
    return structuredClone(next);
  }
  async update(operationId: string, attempt: number, update: Partial<PublishOperationRecord>, unset: readonly (keyof PublishOperationRecord)[] = []) {
    const op = this.operations.get(operationId);
    if (!op || op.attempt !== attempt) return false;
    const next = { ...omit(op, "reconcileLeaseToken", "reconcileLeaseExpiresAt"), ...update } as Record<string, unknown>;
    for (const key of unset) delete next[key];
    this.operations.set(operationId, next as unknown as PublishOperationRecord);
    return true;
  }
  async findPublication(siteId: string) {
    const record = this.publications.get(siteId);
    return record ? structuredClone(record) : undefined;
  }
  async savePublication(record: SitePublicationRecord) {
    const current = this.publications.get(record.siteId);
    if (!current || current.operationId === record.operationId || current.publishedAt < record.publishedAt) {
      const history = [...(current?.history ?? [])];
      if (!history.some((entry) => entry.operationId === record.operationId)) history.push(historyEntryOf(record));
      // A new publication starts unchecked (as in Mongo).
      this.publications.set(record.siteId, structuredClone({ ...omit(record, "history", "checkedAt", "observedDeploymentId"), history: history.slice(-PUBLICATION_HISTORY_LIMIT) }));
    }
  }
  async countActiveForOwner(ownerId: string) {
    return [...this.operations.values()].filter((o) => o.ownerId === ownerId && o.active).length;
  }
  async countActivityForOwner(ownerId: string) {
    // Match countVercelPublishingActivity: READY without a verified publication remains uncertain.
    return [...this.operations.values()].filter(op => op.ownerId === ownerId && (op.active || op.status !== "PUBLISHED" && !op.supersededAt &&
      ((!op.deploymentId && !!op.deploymentRequestedAt) || !!op.deploymentId && !["ERROR", "CANCELED", "DELETED", "BLOCKED"].includes(op.deploymentState ?? "")))).length;
  }
  async findUnresolved(siteId: string, limit: number) {
    return [...this.operations.values()]
      .filter((o) => o.siteId === siteId && o.status !== "PUBLISHED" && !o.supersededAt)
      .filter((o) => (!o.deploymentId && !!o.deploymentRequestedAt) || (!!o.deploymentId && !SETTLED_DEPLOYMENT_STATES.includes(o.deploymentState ?? "")))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((o) => structuredClone(o));
  }
  async findReconcilable(input: Parameters<VercelPublishRepository["findReconcilable"]>[0]) {
    return [...this.operations.values()]
      .filter((o) => o.createdAt >= input.createdAfter && (o.status === "VERIFICATION_INCONCLUSIVE" || (o.active && !!o.leaseExpiresAt && o.leaseExpiresAt <= input.now)))
      .filter((o) => (!o.nextReconcileAt || o.nextReconcileAt <= input.now) && (o.reconcileCount ?? 0) < input.maxCount)
      .slice(0, input.limit)
      .map((o) => structuredClone(o));
  }
  async claimReconcile(operationId: string, attempt: number, now: Date, leaseExpiresAt: Date) {
    const op = this.operations.get(operationId);
    if (!op || op.attempt !== attempt || !(op.status === "VERIFICATION_INCONCLUSIVE" || op.active && op.leaseExpiresAt && op.leaseExpiresAt <= now) || op.nextReconcileAt && op.nextReconcileAt > now || (op.reconcileLeaseExpiresAt && op.reconcileLeaseExpiresAt > now)) return undefined;
    const next = { ...op, reconcileLeaseExpiresAt: leaseExpiresAt, reconcileLeaseToken: randomUUID() };
    this.operations.set(operationId, next);
    return structuredClone(next);
  }
  async renewReconcile(operationId: string, attempt: number, token: string, now: Date, expires: Date) {
    const op = this.operations.get(operationId);
    if (!op || op.attempt !== attempt || op.reconcileLeaseToken !== token || !op.reconcileLeaseExpiresAt || op.reconcileLeaseExpiresAt <= now) return false;
    this.operations.set(operationId, { ...op, reconcileLeaseExpiresAt: expires }); return true;
  }
  async updateReconcile(operationId: string, attempt: number, token: string, now: Date, update: Parameters<VercelPublishRepository["updateReconcile"]>[4], unset: readonly (keyof PublishOperationRecord)[] = []) {
    const op = this.operations.get(operationId);
    if (!op || op.attempt !== attempt || op.reconcileLeaseToken !== token || !op.reconcileLeaseExpiresAt || op.reconcileLeaseExpiresAt <= now) return false;
    const next = { ...op, ...update } as Record<string, unknown>; for (const key of unset) delete next[key];
    this.operations.set(operationId, next as unknown as PublishOperationRecord); return true;
  }
  async releaseReconcile(operationId: string, attempt: number, token: string) {
    const op = this.operations.get(operationId);
    if (op?.attempt === attempt && op.reconcileLeaseToken === token) this.operations.set(operationId, omit(op, "reconcileLeaseToken", "reconcileLeaseExpiresAt"));
  }
  async findPublicationsToCheck(checkedBefore: Date, limit: number) {
    return [...this.publications.values()]
      .filter((p) => (p.checkedAt ?? p.publishedAt) <= checkedBefore)
      .sort((a, b) => (a.checkedAt ?? a.publishedAt).getTime() - (b.checkedAt ?? b.publishedAt).getTime())
      .slice(0, limit)
      .map((p) => structuredClone(p));
  }
  async claimPublicationCheck(siteId: string, operationId: string, now: Date, expires: Date, checkedBefore?: Date) {
    const current = this.publications.get(siteId);
    if (!current || current.operationId !== operationId || current.reconcileLeaseExpiresAt && current.reconcileLeaseExpiresAt > now || checkedBefore && current.checkedAt && current.checkedAt > checkedBefore) return undefined;
    const token = randomUUID(); this.publications.set(siteId, { ...current, reconcileLeaseToken: token, reconcileLeaseExpiresAt: expires }); return token;
  }
  async renewPublicationCheck(siteId: string, operationId: string, token: string, now: Date, expires: Date) {
    const current = this.publications.get(siteId);
    if (!current || current.operationId !== operationId || current.reconcileLeaseToken !== token || !current.reconcileLeaseExpiresAt || current.reconcileLeaseExpiresAt <= now) return false;
    this.publications.set(siteId, { ...current, reconcileLeaseExpiresAt: expires }); return true;
  }
  async recordPublicationCheck(siteId: string, operationId: string, check: { readonly checkedAt: Date; readonly observedDeploymentId: string | null }, lease: { readonly token: string; readonly now: Date }) {
    const current = this.publications.get(siteId);
    if (!current || current.operationId !== operationId || current.reconcileLeaseToken !== lease.token || !current.reconcileLeaseExpiresAt || current.reconcileLeaseExpiresAt <= lease.now) return false;
    this.publications.set(siteId, { ...current, ...structuredClone(check) }); return true;
  }
  async releasePublicationCheck(siteId: string, operationId: string, token: string) {
    const current = this.publications.get(siteId);
    if (current?.operationId === operationId && current.reconcileLeaseToken === token) this.publications.set(siteId, omit(current, "reconcileLeaseToken", "reconcileLeaseExpiresAt"));
  }
}
