import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CloudBuildConfig } from "../../src/publishing/cloud/cloud-build-config.js";
import type { CloudExecutionStatus, CloudIamApi, CloudRunJobsApi, TransferStore } from "../../src/publishing/cloud/cloud-build-gcp.js";
import { CloudTransferTooLargeError } from "../../src/publishing/cloud/cloud-build-gcp.js";
import type { CloudBuildLedger, CloudBuildRecord, CloudIsolationAttestation } from "../../src/publishing/cloud/cloud-build-ledger.js";
import type { SandboxSelfCheck } from "../../src/publishing/cloud/cloud-build-protocol.js";
import { captureWorkerEnv, runCloudBuildWorker, type SandboxRun, type SandboxRunResult, type SandboxRunner } from "../../src/publishing/cloud/worker/cloud-build-worker.js";
import { VITE_DIST, writeTree, type FixtureFiles } from "./publishing-test-support.js";

/**
 * OFFLINE fakes for Stage 5A. These exercise the real coordinator and the real
 * worker code against mocked Cloud Run, Cloud Storage and sandbox behavior.
 * Assertions made with them are MOCKED security assertions: they prove what
 * AI Sites does with what the platform reports, not what the platform does.
 */

export const TEST_CLOUD_CONFIG: CloudBuildConfig = Object.freeze({
  projectId: "ai-sites-builds", region: "us-central1", jobName: "sites-build-worker", containerName: "worker",
  image: `us-docker.pkg.dev/ai-sites-builds/workers/build-worker@sha256:${"a".repeat(64)}`,
  workerServiceAccount: "sites-build-worker@ai-sites-builds.iam.gserviceaccount.com",
  transferBucket: "ai-sites-build-transfer", taskTimeoutSeconds: 900, maxCpu: 2, maxMemoryMiB: 4_096,
  dailyBuildsPerOwner: 20, attestationMaxAgeMs: 7 * 24 * 3_600_000, pollIntervalMs: 1_000,
});

export const CLOUD_ENV = {
  SITES_PUBLISH_BUILD_PROVIDER: "cloud",
  SITES_CLOUD_BUILD_PROJECT_ID: TEST_CLOUD_CONFIG.projectId,
  SITES_CLOUD_BUILD_REGION: TEST_CLOUD_CONFIG.region,
  SITES_CLOUD_BUILD_JOB: TEST_CLOUD_CONFIG.jobName,
  SITES_CLOUD_BUILD_IMAGE: TEST_CLOUD_CONFIG.image,
  SITES_CLOUD_BUILD_WORKER_SERVICE_ACCOUNT: TEST_CLOUD_CONFIG.workerServiceAccount,
  SITES_CLOUD_BUILD_TRANSFER_BUCKET: TEST_CLOUD_CONFIG.transferBucket,
};

/** The only job shape the verifier accepts (v1 resource, as `gcloud run jobs describe` shows it). */
export function compliantJob(config: CloudBuildConfig = TEST_CLOUD_CONFIG, patch: { container?: Record<string, unknown>; task?: Record<string, unknown>; execution?: Record<string, unknown>; annotations?: Record<string, string> } = {}) {
  return {
    apiVersion: "run.googleapis.com/v1", kind: "Job", metadata: { name: config.jobName, annotations: { "run.googleapis.com/launch-stage": "BETA" } },
    spec: {
      template: {
        metadata: { annotations: { "run.googleapis.com/execution-environment": "gen2", ...patch.annotations } },
        spec: {
          taskCount: 1, parallelism: 1, ...patch.execution,
          template: {
            spec: {
              maxRetries: 0, timeoutSeconds: 900, serviceAccountName: config.workerServiceAccount, ...patch.task,
              containers: [{ name: config.containerName, image: config.image, sandboxLauncher: true, resources: { limits: { cpu: "2", memory: "4Gi" } }, ...patch.container }],
            },
          },
        },
      },
    },
  };
}

export class InMemoryCloudBuildLedger implements CloudBuildLedger {
  readonly builds = new Map<string, CloudBuildRecord>();
  readonly attestations: CloudIsolationAttestation[] = [];
  async insertBuild(record: CloudBuildRecord) {
    if (this.builds.has(record.buildId)) throw new Error("duplicate build");
    this.builds.set(record.buildId, structuredClone(record));
  }
  async updateBuild(buildId: string, update: Partial<CloudBuildRecord>) {
    const current = this.builds.get(buildId);
    if (current) this.builds.set(buildId, { ...current, ...structuredClone(update) });
  }
  async countOwnerBuildsSince(ownerId: string, since: Date) {
    return [...this.builds.values()].filter((b) => b.ownerId === ownerId && b.createdAt >= since && b.status !== "REJECTED").length;
  }
  async findUnfinished(siteId: string, sourceSha256: string) {
    return [...this.builds.values()].filter((b) => b.siteId === siteId && b.sourceSha256 === sourceSha256 && (b.status === "SUBMITTED" || b.status === "RUNNING"));
  }
  async saveAttestation(attestation: CloudIsolationAttestation) {
    this.attestations.push(structuredClone(attestation));
  }
  async latestAttestation(configHash: string) {
    return [...this.attestations].reverse().find((a) => a.configHash === configHash);
  }
}

export class FakeIam implements CloudIamApi {
  readonly projectRoles = new Map<string, string[]>();
  readonly bucketRoles = new Map<string, string[]>();
  async projectRolesOf(member: string) {
    return this.projectRoles.get(member) ?? [];
  }
  async bucketRolesOf(_bucket: string, member: string) {
    return this.bucketRoles.get(member) ?? [];
  }
}

const SIGNATURE = "X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=";

/** Cloud Storage stand-in: signed URLs are bound to one object and one method. */
export class FakeTransfer implements TransferStore {
  readonly objects = new Map<string, Buffer>();
  readonly grants = new Map<string, { object: string; method: "GET" | "PUT"; maxBytes?: number }>();
  failNextRead = false;
  async putObject(object: string, bytes: Uint8Array) {
    if (this.objects.has(object)) throw Object.assign(new Error("precondition failed"), { code: 412 });
    this.objects.set(object, Buffer.from(bytes));
  }
  #sign(object: string, method: "GET" | "PUT", maxBytes?: number) {
    const signature = randomUUID().replaceAll("-", "");
    this.grants.set(signature, { object, method, ...(maxBytes ? { maxBytes } : {}) });
    return `https://storage.googleapis.com/${TEST_CLOUD_CONFIG.transferBucket}/${object}?${SIGNATURE}${signature}`;
  }
  async signedReadUrl(object: string) {
    return this.#sign(object, "GET");
  }
  async signedWriteUrl(object: string, maxBytes: number) {
    return this.#sign(object, "PUT", maxBytes);
  }
  async readObject(object: string, maxBytes: number) {
    if (this.failNextRead) {
      this.failNextRead = false;
      throw new Error("connection reset");
    }
    const bytes = this.objects.get(object);
    if (bytes && bytes.length > maxBytes) throw new CloudTransferTooLargeError("too large");
    return bytes ? new Uint8Array(bytes) : undefined;
  }
  /** What a holder of a signed URL can do with it (nothing else). */
  async handle(url: URL, init: RequestInit | undefined): Promise<Response> {
    const grant = this.grants.get(url.searchParams.get("X-Goog-Signature") ?? "");
    const object = decodeURIComponent(url.pathname.split("/").slice(2).join("/"));
    const method = (init?.method ?? "GET") as "GET" | "PUT";
    if (!grant || grant.object !== object || grant.method !== method) return new Response("SignatureDoesNotMatch", { status: 403 });
    if (method === "GET") {
      const stored = this.objects.get(object);
      return stored ? new Response(new Uint8Array(stored)) : new Response("NoSuchKey", { status: 404 });
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = Buffer.from(await new Response(init?.body ?? null).arrayBuffer());
    if (headers["content-type"] !== "application/json" || headers["x-goog-content-length-range"] !== `0,${grant.maxBytes}`) return new Response("SignatureDoesNotMatch", { status: 403 });
    if (body.length > grant.maxBytes!) return new Response("EntityTooLarge", { status: 400 });
    this.objects.set(object, body);
    return new Response(null, { status: 200 });
  }
}

export const ISOLATED: SandboxSelfCheck = Object.freeze({
  metadataReachable: false, egressReachable: false, inheritedEnv: [], hostEnvironReadable: false, rootWritable: false, credentialFilesVisible: false,
});

/** Sandbox stand-in: records every run; `npm ci` / `npm run build` act on the real mounted host directory. */
export class FakeSandbox implements SandboxRunner {
  readonly runs: SandboxRun[] = [];
  selfCheck: SandboxSelfCheck = { ...ISOLATED };
  dist: FixtureFiles = VITE_DIST;
  install: Partial<SandboxRunResult> = {};
  build: Partial<SandboxRunResult> = {};
  /** Lockfile the install step saw (to assert the registry-only rewrite). */
  installedLock: string | undefined;
  async run(input: SandboxRun): Promise<SandboxRunResult> {
    this.runs.push(structuredClone(input));
    const ok = (extra: Partial<SandboxRunResult> = {}): SandboxRunResult => ({ exitCode: 0, timedOut: false, stdout: "", stderr: "", durationMs: 7, ...extra });
    if (input.command[0] === "node") return ok({ stdout: `${JSON.stringify(this.selfCheck)}\n` });
    const project = input.workdir!;
    if (input.command.join(" ").startsWith("npm ci")) {
      this.installedLock = await readFile(join(project, "package-lock.json"), "utf8");
      if ((this.install.exitCode ?? 0) === 0 && !this.install.timedOut) await mkdir(join(project, "node_modules"), { recursive: true });
      return ok(this.install);
    }
    if (input.command.join(" ") === "npm run build") {
      if ((this.build.exitCode ?? 0) === 0 && !this.build.timedOut) await writeTree(join(project, "dist"), this.dist);
      return ok(this.build);
    }
    return ok({ exitCode: 127, stderr: "unexpected command" });
  }
}

type ExecutionPlan = { sandboxLauncher?: boolean; image?: string; serviceAccount?: string; hang?: boolean; crashBeforeResult?: boolean };

/**
 * Cloud Run stand-in: each run starts the REAL worker in-process with the
 * overrides it was given (as Cloud Run would), against FakeTransfer, a fake
 * npm registry and FakeSandbox.
 */
export class FakeCloudRun implements CloudRunJobsApi {
  job: unknown = compliantJob();
  readonly runs: Array<{ executionId: string; env: Record<string, string>; args: readonly string[]; timeoutSeconds: number }> = [];
  readonly cancelled: string[] = [];
  readonly executions = new Map<string, { state: CloudExecutionStatus["state"]; plan: ExecutionPlan; done?: Promise<void> }>();
  /** Applied to the next execution only. */
  nextPlan: ExecutionPlan = {};
  getExecutionFailures = 0;
  readonly registry = new Map<string, Buffer>();
  registryFetches: string[] = [];
  constructor(readonly transfer: FakeTransfer, readonly sandbox: FakeSandbox, readonly workRoot: string) {}

  async getJob() {
    return structuredClone(this.job);
  }
  async runJob(input: { env: readonly { name: string; value: string }[]; args: readonly string[]; timeoutSeconds: number }) {
    const executionId = `${TEST_CLOUD_CONFIG.jobName}-${randomUUID().slice(0, 5)}`;
    const env = Object.fromEntries(input.env.map((e) => [e.name, e.value]));
    this.runs.push({ executionId, env, args: [...input.args], timeoutSeconds: input.timeoutSeconds });
    const plan = this.nextPlan;
    this.nextPlan = {};
    const record: { state: CloudExecutionStatus["state"]; plan: ExecutionPlan; done?: Promise<void> } = { state: "RUNNING", plan };
    this.executions.set(executionId, record);
    if (!plan.hang)
      record.done = (async () => {
        if (plan.crashBeforeResult) {
          record.state = "FAILED";
          return;
        }
        const workerEnv = captureWorkerEnv({ ...env });
        const code = await runCloudBuildWorker(input.args[0] ?? "build", {
          env: workerEnv, fetch: this.fetch, sandbox: this.sandbox, workRoot: this.workRoot, selfCheckScript: "/app/dist/publishing/cloud/worker/sandbox-self-check.js",
        });
        if (record.state === "RUNNING") record.state = code === 0 ? "SUCCEEDED" : "FAILED";
      })();
    return { executionId };
  }
  async getExecution(executionId: string): Promise<CloudExecutionStatus> {
    if (this.getExecutionFailures > 0) {
      this.getExecutionFailures--;
      throw new Error("503 from Cloud Run");
    }
    const record = this.executions.get(executionId)!;
    await record.done;
    return {
      executionId, state: record.state,
      sandboxLauncher: record.plan.sandboxLauncher ?? true,
      image: record.plan.image ?? TEST_CLOUD_CONFIG.image,
      serviceAccount: record.plan.serviceAccount ?? TEST_CLOUD_CONFIG.workerServiceAccount,
    };
  }
  async cancelExecution(executionId: string) {
    this.cancelled.push(executionId);
    const record = this.executions.get(executionId);
    if (record?.state === "RUNNING") record.state = "CANCELLED";
  }
  /** The worker's only network: its signed URLs and the npm registry. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "storage.googleapis.com") return this.transfer.handle(url, init);
    if (url.origin === "https://registry.npmjs.org") {
      this.registryFetches.push(url.href);
      const bytes = this.registry.get(url.href);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response("not found", { status: 404 });
    }
    throw new Error(`unexpected worker egress to ${url.origin}`);
  };
}

export const sha512Integrity = (bytes: Uint8Array) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

/** A site source whose lockfile pins one registry tarball. */
export function sourceWithDependency(base: FixtureFiles, url: string, tarball: Buffer, integrity = sha512Integrity(tarball)): FixtureFiles {
  const lock = { name: "site", lockfileVersion: 3, packages: { "": { name: "site" }, "node_modules/react": { version: "18.3.1", resolved: url, integrity } } };
  return { ...base, "package-lock.json": JSON.stringify(lock) };
}

export async function writeWorkerFile(root: string, path: string, content: string) {
  await mkdir(join(root, ...path.split("/").slice(0, -1)), { recursive: true });
  await writeFile(join(root, ...path.split("/")), content);
}
