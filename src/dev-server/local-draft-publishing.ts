import { LocalPublishingStore } from "./local-publishing-store.js";
import type { LocalProjectStore } from "./local-project-store.js";
import type { createLocalSitesProduct } from "../sites/generation/create-local-sites-product.js";
import { VercelConnectionService, type VercelConnectionServiceOptions } from "../integrations/vercel/vercel-connection-service.js";
import { loadVercelIntegrationConfig } from "../integrations/vercel/vercel-integration-config.js";
import { createVercelAccountVerifier } from "../integrations/vercel/vercel-account-verifier.js";
import { VercelProjectProvider } from "../integrations/vercel/vercel-project-provider.js";
import { createVercelProjectsClient, type VercelProjectsClient } from "../integrations/vercel/vercel-projects-client.js";
import { createVercelDeploymentsClient } from "../integrations/vercel/vercel-deployments-client.js";
import { PublishPreparationService, loadPublishBuildAccess, withLocalDevelopmentAllSites, type PublishPreparationServiceOptions } from "../publishing/publish-preparation-service.js";
import { ProductionBuildService } from "../publishing/production-build-service.js";
import { VercelPublishService, isLivePublishingEnabled, isPublishReconcileEnabled, type VercelPublishServiceOptions } from "../publishing/vercel-publish-service.js";
import { PublishReconcileScheduler, loadReconcileSchedule } from "../publishing/publish-reconcile-scheduler.js";
import { loadPublishBuildProvider } from "../publishing/cloud/cloud-build-config.js";
import { PublishingError } from "../publishing/publishing-errors.js";

export interface LocalPublishingDependencies {
  oauth?: VercelConnectionServiceOptions["oauth"];
  config?: VercelConnectionServiceOptions["config"];
  verifier?: VercelConnectionServiceOptions["verifier"];
  projectsClient?: VercelProjectsClient;
  deployments?: VercelPublishServiceOptions["deployments"];
  verify?: VercelPublishServiceOptions["verify"];
  limits?: VercelPublishServiceOptions["limits"];
  builder?: PublishPreparationServiceOptions["builder"];
}
/** Reuses customer-owned OAuth/build/publish/recovery services, changing only their local persistence ports. */
export function createLocalDraftPublishing(root: string, projects: LocalProjectStore, product: ReturnType<typeof createLocalSitesProduct>, host: string, env: NodeJS.ProcessEnv, dependencies: LocalPublishingDependencies = {}) {
  const store = new LocalPublishingStore(root);
  const owned = { getOwnedById: async (id: Parameters<typeof projects.projects.getById>[0], owner: string) => {
    const project = await projects.projects.getById(id); return project?.ownerId === owner && project.status !== "ARCHIVED" ? project : undefined;
  } };
  const client = dependencies.projectsClient ?? createVercelProjectsClient();
  const connections = new VercelConnectionService({ repository: store.integration, config: dependencies.config ?? (() => loadVercelIntegrationConfig(env)),
    ...(dependencies.oauth ? { oauth: dependencies.oauth } : {}), verifier: dependencies.verifier ?? createVercelAccountVerifier(client),
    siteOwnership: async (owner, id) => !!await owned.getOwnedById(id as Parameters<typeof projects.projects.getById>[0], owner),
    activePublishes: owner => store.publications.countActivityForOwner(owner) });
  const projectProvider = new VercelProjectProvider(connections, store.links, client, () => new Date(), async id => {
    const publication = await store.publications.findPublication(id);
    return publication ? { projectId: publication.projectId, accountId: publication.accountId, ...(publication.accountLabel ? { accountLabel: publication.accountLabel } : {}) } : undefined;
  });
  const cloudSelected = loadPublishBuildProvider(env) === "cloud";
  const unavailable = () => Promise.reject(new PublishingError("PUBLISH_ISOLATION_UNAVAILABLE", "Cloud builds require the existing approved production build composition; no fallback to local execution was attempted."));
  const buildAccess = cloudSelected ? { isolatedExecution: "verified-cloud" as const, isolation: { assertVerified: unavailable } }
    : withLocalDevelopmentAllSites(loadPublishBuildAccess(product.execution, env), env, host);
  const preparations = new PublishPreparationService({ repository: store.preparations, projects: owned, versions: projects.versions, artifacts: product.artifacts,
    connections, projectProvider, linkProjects: env.VERCEL_PROJECT_LINKING_ENABLED === "true", buildAccess,
    builder: dependencies.builder ?? (cloudSelected ? { build: unavailable } : new ProductionBuildService(product.execution)) });
  const publisher = new VercelPublishService({ repository: store.publications, projects: owned, preparations, projectProvider, connections,
    deployments: dependencies.deployments ?? createVercelDeploymentsClient(), liveEnabled: isLivePublishingEnabled(env), reconcileEnabled: isPublishReconcileEnabled(env),
    ...(dependencies.verify ? { verify: dependencies.verify } : {}), ...(dependencies.limits ? { limits: dependencies.limits } : {}) });
  const scheduler = new PublishReconcileScheduler({ enabled: isLivePublishingEnabled(env) && isPublishReconcileEnabled(env), pass: options => publisher.reconcilePass(options), ...loadReconcileSchedule(env) });
  return { connections, preparations, publisher, store,
    async open() { await store.open(); scheduler.start(); },
    async close() { await scheduler.stop(); await publisher.close(); await preparations.close(); } };
}
