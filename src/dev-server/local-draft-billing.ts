import mongoose, { type Connection } from "mongoose";
import { SiteCreditBillingService } from "../billing/credit-billing.js";
import { GetChatlyQuotaNotificationService, readUserCreditQuotaPayload, type UserCreditQuotaPayload } from "../billing/getchatly-quota-notification.js";
import { createMongoModels } from "../persistence/mongodb/mongo-models.js";
import { createMongoBillingModels } from "../persistence/mongodb/mongo-billing-models.js";
import { MongoSiteJobRepository } from "../persistence/mongodb/mongo-repositories.js";
import { MongoSiteBillingLedger } from "../persistence/mongodb/mongo-billing-ledger.js";
import { MongoModelCreditRateRepository, MongoSubscriberQuotaRepository } from "../persistence/mongodb/mongo-billing-repositories.js";
import { MongoGetChatlyQuotaUserRepository } from "../auth/identity-repository.js";
import { SharedRedisConnection } from "../redis/shared-redis.js";
import type { SiteJobRepository } from "../persistence/repositories.js";
import type { SiteJob } from "../sites/domain/entities.js";
import type { SitesBillingPort } from "../sites/generation/local-site-generation-pipeline.js";
import type { PromptHistoryReader, HistoryJob } from "../sites/history/prompt-history.js";
import type { LocalProjectStore } from "./local-project-store.js";
import type { UserId } from "../shared/types.js";

const NOT_CHARGED = " No model was called or account charged.";
const unavailable = (reason = "Real AI requires the existing GetChatly credit service on an explicitly verified local database.") =>
  Object.assign(new Error(reason + NOT_CHARGED), { code: "CREDIT_BILLING_UNAVAILABLE" });
const CONNECT_FAILED = "The GetChatly credit database could not be reached or verified. Check that the GetChatly database in DATABASE is available, then retry.";
export const accountId = (owner: string) => {
  if (!owner.startsWith("account:") || !owner.slice(8)) throw Object.assign(new Error("Sign in to GetChatly to use credit-based AI editing. Template creation and previews remain free."), { code: "AUTHENTICATION_REQUIRED" });
  return owner.slice(8);
};
/**
 * Why local credit billing cannot be used, naming settings only (never values), or undefined when the
 * operator has authorized an explicit local database. Unset NODE_ENV is development, as in loadConfig;
 * production is always refused.
 */
export function localCreditBillingIssue(env: NodeJS.ProcessEnv): string | undefined {
  if ((env.NODE_ENV ?? "development") !== "development") return "Local credit billing is only available in development.";
  const enable = "Set SITES_DEV_CREDIT_BILLING_ENABLED=true and SITES_DEV_CREDIT_DATABASE=<the database name in DATABASE> in the Sites .env after verifying that DATABASE is the approved local GetChatly replica set, then restart npm run dev:server.";
  if (env.SITES_DEV_CREDIT_BILLING_ENABLED !== "true") return `GetChatly credit billing is not enabled for local AI editing. ${enable}`;
  if (!env.SITES_DEV_CREDIT_DATABASE) return `SITES_DEV_CREDIT_DATABASE is not set. ${enable}`;
  const match = /^mongodb:\/\/(?:[^@/]+@)?([^/]+)\/([^?]+)(?:\?.*)?$/.exec(env.DATABASE ?? "");
  const local = "Local credit billing needs DATABASE to be an explicit mongodb:// URI on localhost/127.0.0.1 with a database name; remote and mongodb+srv databases are refused.";
  if (!match || !match[1]!.split(",").every(host => /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host))) return local;
  if (match[2] !== env.SITES_DEV_CREDIT_DATABASE || !/^[A-Za-z0-9_-]+$/.test(match[2])) return "SITES_DEV_CREDIT_DATABASE must exactly match the database name in DATABASE.";
  if (env.REDIS_URL) {
    try { if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.REDIS_URL).hostname)) return "REDIS_URL must be local when local credit billing is enabled."; }
    catch { return "REDIS_URL must be a valid local URL when local credit billing is enabled."; }
  }
  return undefined;
}
/** The explicit operator-approved loopback replica set (isolated testing). Never opens a remote/SRV/implicit database. */
export function approvedLocalCreditDatabase(env: NodeJS.ProcessEnv): boolean {
  return localCreditBillingIssue(env) === undefined;
}

/**
 * True when the database holds GetChatly's account collections. Uses an unfiltered name-only listing:
 * Atlas rejects a filtered listCollections here (AtlasError 8000), which must not block billing.
 */
export async function isGetChatlyAccountDatabase(db: { listCollections(filter: Record<string, never>, options: { nameOnly: true }): { toArray(): Promise<{ name: string }[]> } }): Promise<boolean> {
  const present = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name));
  return GETCHATLY_BILLING_COLLECTIONS.every(name => present.has(name));
}
export type CreditConnectionKind = "approved-local" | "shared-getchatly";
/** Collections that identify the GetChatly account database; Sites only reads/updates documents in them. */
export const GETCHATLY_BILLING_COLLECTIONS = ["users", "subscriberquotas", "imagemodelcredits"] as const;
/**
 * Which existing credit connection the development server uses, naming settings only (never values).
 * - approved-local: the explicit isolated loopback replica set (SITES_DEV_CREDIT_* settings), unchanged.
 * - shared-getchatly: otherwise, the same DATABASE this server already uses to verify the signed-in GetChatly
 *   account. It must name its database explicitly, and is verified on connect (transactions + GetChatly
 *   collections) before any charge. SITES_DEV_CREDIT_BILLING_ENABLED=false disables paid AI explicitly.
 */
export function resolveCreditConnection(env: NodeJS.ProcessEnv): { kind: CreditConnectionKind; issue?: undefined } | { kind?: undefined; issue: string } {
  if ((env.NODE_ENV ?? "development") !== "development") return { issue: "Development credit billing is only available in development." };
  if (env.SITES_DEV_CREDIT_BILLING_ENABLED === "false") return { issue: "GetChatly credit billing is disabled by SITES_DEV_CREDIT_BILLING_ENABLED=false (in .env or this terminal). Remove it and restart npm run dev:server to use your GetChatly credits." };
  if (approvedLocalCreditDatabase(env)) return { kind: "approved-local" };
  if (!env.DATABASE?.trim()) return { issue: "DATABASE (the GetChatly account database used for sign-in) is not configured for the Sites backend." };
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?[^/?]+\/([^?]+)(?:\?.*)?$/.exec(env.DATABASE.trim());
  if (!match || !/^[A-Za-z0-9_-]+$/.test(match[1]!)) return { issue: "DATABASE must be a mongodb:// or mongodb+srv:// URI that names the GetChatly database explicitly; an implicit default database is refused." };
  if (env.SITES_DEV_CREDIT_DATABASE && env.SITES_DEV_CREDIT_DATABASE !== match[1]) return { issue: "SITES_DEV_CREDIT_DATABASE must exactly match the database name in DATABASE." };
  return { kind: "shared-getchatly" };
}

interface CreditComposition {
  service: SiteCreditBillingService;
  jobs: SiteJobRepository;
  readQuota(userId: string): Promise<UserCreditQuotaPayload | undefined>;
}
/** Explicit test-only dependency. Normal startup cannot enable mock deductions through an environment flag. */
export type LocalCreditMock = (canonicalJobs: SiteJobRepository) => CreditComposition;
const canonical = (job: SiteJob): SiteJob => ({ ...job, userId: accountId(String(job.userId)) as UserId });
const local = (job: SiteJob): SiteJob => ({ ...job, userId: `account:${job.userId}` as UserId });

export function createLocalDraftBilling(store: LocalProjectStore, env: NodeJS.ProcessEnv, mock?: LocalCreditMock) {
  let composition: CreditComposition | undefined, connecting: Promise<void> | undefined, connection: Connection | undefined, redis: SharedRedisConnection | undefined;
  let stopRecovery: (() => void) | undefined;
  const imported = new Set<string>();
  const canonicalFileJobs: SiteJobRepository = {
    ...store.jobs,
    getById: async id => { const job = await store.jobs.getById(id); return job ? canonical(job) : undefined; },
    save: job => store.jobs.save(local(job)),
    listBySite: async id => ({ items: (await store.jobs.listBySite(id)).items.filter(job => String(job.userId).startsWith("account:")).map(canonical) }),
    listPendingBillingForUser: async user => (await store.jobs.listPendingBillingForUser!(`account:${user}`)).map(canonical),
    listPendingBilling: async (before, limit) => (await store.jobs.listPendingBilling!(before, limit)).map(canonical),
  };
  const initialize = async () => {
    if (mock) { composition = mock(canonicalFileJobs); return; }
    const resolved = resolveCreditConnection(env);
    if (resolved.issue !== undefined) throw unavailable(resolved.issue);
    connection = mongoose.createConnection();
    let failure = CONNECT_FAILED, step = "connect";
    try {
      await connection.openUri(env.DATABASE!, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
      step = "topology";
      const topology = await connection.db!.command({ hello: 1 });
      if (!topology.setName && topology.msg !== "isdbgrid") { failure = "The GetChatly credit database does not support transactions (replica set required), so credits cannot be settled exactly once."; throw unavailable(); }
      if (resolved.kind === "shared-getchatly") {
        // Identify the database before any write: it must be the GetChatly account database itself.
        step = "identify-database";
        if (!await isGetChatlyAccountDatabase(connection.db!)) { failure = "DATABASE is not the GetChatly account database (users, subscriberquotas and imagemodelcredits are required). No credits can be used."; throw unavailable(); }
      }
      // Only Sites-owned collections (sites_jobs, sites_credit_holds) get indexes; GetChatly collections are never altered.
      step = "sites-indexes";
      const models = createMongoModels(connection), billingModels = createMongoBillingModels(connection);
      await models.jobs.createIndexes(); await models.creditHolds.createIndexes();
      step = "compose";
      const jobs = new MongoSiteJobRepository(models), quotas = new MongoSubscriberQuotaRepository(billingModels), users = new MongoGetChatlyQuotaUserRepository(connection);
      redis = new SharedRedisConnection({ ...(env.REDIS_URL ? { url: env.REDIS_URL } : {}) });
      const notifications = new GetChatlyQuotaNotificationService(quotas, users, redis, env.REDIS_CACHE_ENV ?? "development");
      const service = new SiteCreditBillingService(new MongoModelCreditRateRepository(billingModels), quotas, jobs, notifications, undefined,
        new MongoSiteBillingLedger(connection, models, billingModels, quotas, jobs));
      composition = { service, jobs, readQuota: user => readUserCreditQuotaPayload(quotas, users, user) };
      stopRecovery = service.startRecoveryLoop({ onError: () => console.warn("[sites][billing] local credit recovery will retry") });
    } catch (reason) {
      // Never swallow the database error: report its step and class/code (no URI, credentials or raw message text).
      const value = reason as { name?: string; code?: unknown; codeName?: string };
      if (failure === CONNECT_FAILED) {
        const detail = [value.codeName, typeof value.code === "number" ? `code ${value.code}` : undefined].filter(Boolean).join(", ");
        failure = `The GetChatly credit database check failed at step "${step}" (${value.name ?? "Error"}${detail ? `: ${detail}` : ""}). Check that the GetChatly database in DATABASE is available, then retry.`;
      }
      console.warn("[sites][billing] GetChatly credit connection failed", { step, name: value.name, code: value.code, codeName: value.codeName });
      composition = undefined; await redis?.close().catch(() => undefined); await connection.close().catch(() => undefined); connection = undefined; throw unavailable(failure); }
  };
  const ready = async (owner: string, siteId?: string) => {
    accountId(owner);
    if (!composition) { connecting ??= initialize().finally(() => { connecting = undefined; }); await connecting; }
    // Existing job records also form the local outbox: an unavailable Mongo write must not lose delivered usage.
    for (const pending of await store.jobs.listPendingBillingForUser!(owner)) {
      const known = await composition!.jobs.getById(pending.id);
      if (known && String(known.userId) !== accountId(owner)) throw unavailable();
      if (known?.billingStatus === "CHARGED" || known?.billingStatus === "FAILED") await store.jobs.save(local(known));
      else if (!known || known.billingStatus === "NOT_CHARGED") await composition!.jobs.save(canonical(pending));
    }
    if (siteId && !imported.has(`${owner}:${siteId}`)) {
      for (const job of (await store.jobs.listBySite(siteId as Parameters<SiteJobRepository["listBySite"]>[0])).items) {
        if (String(job.userId) !== owner) continue;
        const known = await composition!.jobs.getById(job.id);
        if (known && String(known.userId) !== accountId(owner)) throw unavailable();
        if (!known) await composition!.jobs.save(canonical(job)); // History migration only; NOT_CHARGED jobs are never retroactively billed.
      }
      imported.add(`${owner}:${siteId}`);
    }
  };
  const mirror = async (job: SiteJob) => { try { await store.jobs.save(job); } catch { console.warn("[sites][billing] local history cache write failed; canonical billing record retained"); } };
  const port: SitesBillingPort = {
    preflight: async input => { await ready(input.userId); return composition!.service.preflight({ ...input, userId: accountId(input.userId) }); },
    checkpointBeforeCommit: async (job, summary, authorization) => {
      if (!composition) throw unavailable();
      const prepared = local(composition.service.prepareCharge({ ...canonical(job), status: "SUCCEEDED", websiteGenerated: true }, summary, authorization));
      // This is usage evidence, not a charge intent until the source version commits atomically below.
      await store.jobs.save({ ...prepared, status: "RUNNING", websiteGenerated: false, billingStatus: "NOT_CHARGED" });
    },
    prepareCharge: (job, summary, authorization) => {
      if (!composition) throw unavailable(); return local(composition.service.prepareCharge(canonical(job), summary, authorization));
    },
    finalizeSuccessfulJob: async (job, summary, authorization) => {
      if (!composition) throw unavailable();
      try {
        const primary = await composition.jobs.getById(job.id);
        if (job.billingStatus === "PENDING" && (!primary || !["PENDING", "CHARGED", "FAILED"].includes(primary.billingStatus))) return job;
      } catch { return job; } // Durable pending intent remains reserved, never reported as a zero-credit settlement.
      const result = local(await composition.service.finalizeSuccessfulJob(canonical(job), summary, authorization)); await mirror(result); return result;
    },
    releaseReservation: authorization => composition?.service.releaseReservation(authorization) ?? Promise.resolve(),
  };
  const jobs: SiteJobRepository = {
    ...store.jobs,
    getById: async id => {
      const cached = await store.jobs.getById(id);
      if (!composition || cached?.provider === "local-offline-editor") return cached;
      try {
        const primary = await composition.jobs.getById(id);
        if (cached?.billingStatus === "PENDING" && (!primary || primary.billingStatus === "NOT_CHARGED")) return cached;
        return primary ? local(primary) : cached;
      } catch (error) { if (cached?.billingStatus === "PENDING") return cached; throw error; }
    },
    save: async job => {
      if (!composition || job.provider === "local-offline-editor") return store.jobs.save(job);
      const pending = await store.jobs.getById(job.id);
      if (pending?.billingStatus === "PENDING" && pending.websiteGenerated && job.status === "FAILED") job = pending;
      if (job.billingStatus === "PENDING") {
        await store.jobs.save(job);
        try { await composition.jobs.save(canonical(job)); } catch { console.warn("[sites][billing] charge intent retained locally for verified recovery"); }
        return;
      }
      await composition.jobs.save(canonical(job));
      // The initial checkpoint must exist before any model request; terminal billing is canonical in Mongo.
      if (["QUEUED", "RUNNING"].includes(job.status)) await store.jobs.save(job); else await mirror(job);
    },
  };
  const history = (owner: string, siteId: string): PromptHistoryReader => {
    const reader = composition?.jobs.history;
    if (!reader || mock || !imported.has(`${owner}:${siteId}`)) return store.jobs.history!;
    const remap = (row: HistoryJob | undefined) => row ? { ...row, userId: `account:${row.userId}` } : undefined;
    return {
      page: async (owner, site, request) => (await reader.page(accountId(owner), site, request)).map(row => remap(row)!),
      anchors: async (owner, site) => { const value = await reader.anchors(accountId(owner), site); return { original: remap(value.original), applied: remap(value.applied) }; },
      missing: (owner, site, recovered) => reader.missing(accountId(owner), site, recovered),
    };
  };
  /** Startup verification of the isolated approved-local database only. The shared GetChatly database is opened
   * on the first signed-in paid request, never by startup alone. Never throws. */
  const probe = async (): Promise<boolean> => {
    if (composition) return true;
    if (mock || !approvedLocalCreditDatabase(env)) return false;
    try { connecting ??= initialize().finally(() => { connecting = undefined; }); await connecting; return true; } catch { return false; }
  };
  return { port, jobs, ready, history, probe, mode: () => mock ? "mock" as const : composition ? "verified-local" as const : "unavailable" as const,
    configurationIssue: () => mock ? undefined : resolveCreditConnection(env).issue,
    connection: () => mock ? "mock" as const : resolveCreditConnection(env).kind,
    readQuota: (owner: string) => composition?.readQuota(accountId(owner)) ?? Promise.resolve(undefined),
    async close() { if (connecting) await connecting.catch(() => undefined); stopRecovery?.(); await redis?.close(); await connection?.close(); } };
}
