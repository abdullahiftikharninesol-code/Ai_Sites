import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { VercelConnectionService } from "../../src/integrations/vercel/vercel-connection-service.js";
import { createVercelDeploymentsClient } from "../../src/integrations/vercel/vercel-deployments-client.js";
import { VercelProjectProvider } from "../../src/integrations/vercel/vercel-project-provider.js";
import { createVercelProjectsClient } from "../../src/integrations/vercel/vercel-projects-client.js";
import { encryptVercelToken } from "../../src/integrations/vercel/vercel-token-cipher.js";
import { InMemorySiteProjectRepository, InMemorySiteVersionRepository } from "../../src/persistence/in-memory-repositories.js";
import { LocalArtifactStore } from "../../src/persistence/local-artifact-store.js";
import { ProductionBuildService, loadProductionBuildLimits } from "../../src/publishing/production-build-service.js";
import { PublishPreparationService, type PublishBuildAccess, type PublishPreparationServiceOptions } from "../../src/publishing/publish-preparation-service.js";
import { verifyPublicDeployment } from "../../src/publishing/public-site-verifier.js";
import { VercelPublishService, type VercelPublishView } from "../../src/publishing/vercel-publish-service.js";
import type { SiteId, UserId, VersionId } from "../../src/shared/types.js";
import {
  FakeBuildExecution,
  FakeVercelApi,
  InMemoryPublishPreparationRepository,
  InMemoryVercelProjectLinkRepository,
  InMemoryVercelPublishRepository,
  SITE_SOURCE,
  snapshotBytes,
  startPublicSiteServer,
  type FixtureFiles,
} from "./publishing-test-support.js";
import { FakeVercelOAuth, InMemoryVercelIntegrationRepository, TEST_VERCEL_KEY, testVercelConfig } from "./vercel-test-support.js";

export const TERMINAL = ["PUBLISHED", "FAILED", "VERIFICATION_INCONCLUSIVE", "NOT_PUBLISHED"];

export type HarnessOptions = {
  live?: boolean;
  limits?: Partial<NonNullable<ConstructorParameters<typeof VercelPublishService>[0]["limits"]>>;
  /** Replaces the local trusted-site build path (e.g. the Stage 5A cloud builder). */
  buildPath?: { readonly buildAccess: PublishBuildAccess; readonly builder: PublishPreparationServiceOptions["builder"] };
  /** Publisher clock (settle windows, reconciliation backoff); defaults to real time. */
  now?: () => Date;
  reconcileEnabled?: boolean;
  reconcileLimits?: ConstructorParameters<typeof VercelPublishService>[0]["reconcileLimits"];
  /** Diagnostics sink for both services (default: the console sink, which the harness silences). */
  diagnostics?: PublishPreparationServiceOptions["diagnostics"];
  /** Vercel connection clock (token expiry); defaults to real time. */
  connectionsNow?: () => Date;
};

/**
 * The offline live-publishing stack: real preparation, provider, deployments
 * client and publisher against FakeVercelApi, and a real local HTTP server
 * standing in for Vercel's edge. Cleanups are registered on `cleanups`.
 */
export const createLivePublishingHarness = (cleanups: Array<() => unknown>) => async (options: HarnessOptions = {}) => {
  const root = await mkdtemp(join(tmpdir(), "sites-live-publish-"));
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }));
  const artifacts = new LocalArtifactStore(join(root, "artifacts"));
  const projects = new InMemorySiteProjectRepository();
  const versions = new InMemorySiteVersionRepository();
  const execution = new FakeBuildExecution(join(root, "execution"));
  const vercelRepository = new InMemoryVercelIntegrationRepository();
  const oauth = new FakeVercelOAuth();
  const connections = new VercelConnectionService({ repository: vercelRepository, oauth, config: () => testVercelConfig(),
    ...(options.connectionsNow ? { now: options.connectionsNow } : {}),
    activePublishes: async ownerId => [...repository.operations.values()].filter(op => op.ownerId === ownerId && (op.active ||
      (op.status !== "PUBLISHED" && !op.supersededAt && (op.deploymentRequestedAt || op.deploymentId) &&
        (!op.deploymentId || !["ERROR", "CANCELED", "DELETED", "BLOCKED"].includes(op.deploymentState ?? ""))))).length,
  });
  const api = new FakeVercelApi();
  const links = new InMemoryVercelProjectLinkRepository();
  const repository = new InMemoryVercelPublishRepository();
  // As in production: a published site is pinned to its project (createVercelProjectProvider).
  const provider = new VercelProjectProvider(connections, links, createVercelProjectsClient(api.fetch, api.baseUrl), () => new Date(), async (siteId) => {
    const publication = await repository.findPublication(siteId);
    return publication ? { projectId: publication.projectId, accountId: publication.accountId, ...(publication.accountLabel ? { accountLabel: publication.accountLabel } : {}) } : undefined;
  });
  const trustedSiteIds = new Set<string>();
  const builder = new ProductionBuildService(execution, loadProductionBuildLimits({}));
  const buildSpy = vi.spyOn(builder, "build");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const preparations = new PublishPreparationService({
    buildAccess: options.buildPath?.buildAccess ?? { isolatedExecution: false, trustedSiteIds },
    repository: new InMemoryPublishPreparationRepository(), projects, versions, artifacts, builder: options.buildPath?.builder ?? builder, connections,
    projectProvider: provider, linkProjects: true, maxConcurrent: 4,
    ...(options.diagnostics !== undefined ? { diagnostics: options.diagnostics } : {}),
  });
  const publicSite = await startPublicSiteServer(api);
  cleanups.push(() => publicSite.close());
  const verify = vi.fn((origin: string, artifact: Parameters<typeof verifyPublicDeployment>[1]) =>
    verifyPublicDeployment(origin, artifact, { fetchImpl: publicSite.fetchPublic, attempts: 2, delayMs: 1 }));
  const makePublisher = () => new VercelPublishService({
    repository, projects, preparations, projectProvider: provider, connections,
    deployments: createVercelDeploymentsClient(api.fetch, api.baseUrl),
    liveEnabled: options.live ?? true,
    reconcileEnabled: options.reconcileEnabled ?? false,
    ...(options.reconcileLimits ? { reconcileLimits: options.reconcileLimits } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.diagnostics !== undefined ? { diagnostics: options.diagnostics } : {}),
    verify,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    limits: { pollIntervalMs: 1, maxConcurrentPublishes: 4, ...options.limits },
  });
  const publisher = makePublisher();
  cleanups.push(() => publisher.close());
  cleanups.push(() => preparations.close());

  const saveVersion = async (siteId: SiteId, versionNumber: number, files: FixtureFiles = SITE_SOURCE) => {
    const versionId = `${siteId}:v${versionNumber}` as VersionId;
    const sourceArtifactRef = `sites/${siteId}/versions/${randomUUID()}/source/source.json`;
    await artifacts.put(sourceArtifactRef, snapshotBytes(files), { kind: "SOURCE_ARCHIVE", contentType: "application/json" });
    await versions.save({ id: versionId, siteId, versionNumber, sourceArtifactRef, buildStatus: "SUCCEEDED", browserQAStatus: "PASSED", createdAt: new Date() } as never);
    const project = await projects.getById(siteId);
    await projects.save({ ...project!, latestVersionId: versionId, updatedAt: new Date() });
    return { versionId, sourceArtifactRef };
  };
  const addSite = async (ownerId: string, opts: { trusted?: boolean } = {}) => {
    const siteId = randomUUID() as SiteId;
    if (opts.trusted !== false) trustedSiteIds.add(siteId);
    const now = new Date();
    await projects.save({ id: siteId, ownerId: ownerId as UserId, name: "Site", slug: `site-${siteId.slice(0, 8)}`, status: "ACTIVE", createdAt: now, updatedAt: now });
    return { siteId, ...(await saveVersion(siteId, 1)) };
  };
  const connect = async (ownerId: string, opts: { teamId?: string | null } = {}) => {
    const configurationId = `icfg_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const token = `tok_${randomUUID()}`;
    const vercelUserId = `user_${ownerId.replace(/[^a-z0-9]/gi, "").slice(0, 8)}`;
    const now = new Date();
    await vercelRepository.saveConnection({
      ownerId, configurationId, vercelUserId, teamId: opts.teamId ?? null, tokenType: "Bearer", status: "active", connectedAt: now, updatedAt: now,
      encryptedAccessToken: encryptVercelToken(TEST_VERCEL_KEY, token, { ownerId, configurationId }),
    });
    api.tokens.set(token, vercelUserId);
    api.configuration = { ownerId: opts.teamId ?? vercelUserId, teamId: opts.teamId ?? null, projectSelection: "all", scopes: ["read-write:project", "read-write:deployment"] };
    return { configurationId, token, vercelUserId };
  };
  const settled = async (ownerId: string, siteId: string, service = publisher): Promise<VercelPublishView> => {
    await vi.waitFor(async () => expect(TERMINAL).toContain((await service.status(ownerId, siteId)).status), { timeout: 20_000, interval: 10 });
    return service.status(ownerId, siteId);
  };
  return { root, artifacts, projects, versions, execution, connections, oauth, vercelRepository, api, links, provider, preparations, repository, publisher, makePublisher, verify, buildSpy, publicSite, trustedSiteIds, addSite, saveVersion, connect, settled };
};

export type LivePublishingHarness = Awaited<ReturnType<ReturnType<typeof createLivePublishingHarness>>>;

export const expectCode = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  expect((error as { code?: string })?.code, `expected ${code}`).toBe(code);
};
