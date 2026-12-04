import { InMemoryPublishPreparationRepository, InMemoryVercelProjectLinkRepository, InMemoryVercelPublishRepository } from "../../src/publishing/in-memory-publishing-repositories.js";
export { InMemoryPublishPreparationRepository, InMemoryVercelProjectLinkRepository, InMemoryVercelPublishRepository };
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { vi } from "vitest";
import type { CommandRequest, CommandResult } from "../../src/execution/execution-types.js";
import type { ProductionBuildExecution } from "../../src/publishing/production-build-service.js";



// ---------------------------------------------------------------------------
// Snapshot fixtures

export type FixtureFiles = Readonly<Record<string, string | Buffer>>;

/** A saved source snapshot exactly as SiteSourceSnapshotService.capture writes it. */
export function snapshotBytes(files: FixtureFiles): Buffer {
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  const stored: Record<string, string> = {};
  const manifest = entries.map(([path, value]) => {
    const content = typeof value === "string" ? Buffer.from(value) : value;
    const binary = typeof value !== "string";
    stored[path] = content.toString(binary ? "base64" : "utf8");
    return {
      path,
      sizeBytes: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      ...(binary ? { encoding: "base64" as const } : {}),
    };
  });
  return Buffer.from(
    JSON.stringify({
      manifest: { schemaVersion: 2, technicalProfileId: "react-vite-v1", templateId: "react-vite-v1", templateVersion: 1, files: manifest, createdAt: new Date(0).toISOString() },
      files: stored,
    }),
  );
}

export const SITE_SOURCE: FixtureFiles = {
  "package.json": JSON.stringify({
    name: "site",
    private: true,
    type: "module",
    scripts: { dev: "vite", build: "vite build" },
    dependencies: { react: "18.3.1", "react-dom": "18.3.1", "react-router-dom": "6.30.1" },
    devDependencies: { vite: "6.4.1" },
  }),
  "package-lock.json": JSON.stringify({ name: "site", lockfileVersion: 3, packages: {} }),
  "index.html": '<!doctype html><html><head><title>Site</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>',
  "src/main.jsx": 'import { BrowserRouter } from "react-router-dom";\nexport const app = BrowserRouter;\n',
  "public/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  "public/hero.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255]),
};

/** A Vite-shaped dist: root-absolute entry assets, a lazy chunk, CSS with font and image URLs, public files. */
export const VITE_DIST: FixtureFiles = {
  "index.html":
    '<!doctype html><html><head><link rel="icon" href="/logo.svg"><script type="module" crossorigin src="/assets/index-AbCd1234.js"></script>' +
    '<link rel="modulepreload" crossorigin href="/assets/vendor-ZyXw9876.js"><link rel="stylesheet" crossorigin href="/assets/index-Ef56Gh78.css"></head>' +
    '<body><div id="root"></div><a href="/menu">Menu</a><img src="/hero.png" srcset="/hero.png 1x, /logo.svg 2x"></body></html>',
  "assets/index-AbCd1234.js": 'import"./vendor-ZyXw9876.js";const l=()=>import("./About-Qr12St34.js");const img="/assets/photo-Uv56Wx78.webp";',
  "assets/vendor-ZyXw9876.js": "export const v=1;",
  "assets/About-Qr12St34.js": "export default 1;",
  "assets/index-Ef56Gh78.css": "@font-face{src:url(/assets/inter-Ab12Cd34.woff2) format('woff2')}body{background:url(./photo-Uv56Wx78.webp)}.i{background:url(data:image/png;base64,AA==)}.f{fill:url(#g)}",
  "assets/inter-Ab12Cd34.woff2": Buffer.from([0x77, 0x4f, 0x46, 0x32]),
  "assets/photo-Uv56Wx78.webp": Buffer.from([0x52, 0x49, 0x46, 0x46]),
  "logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  "hero.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255]),
};

export async function writeTree(root: string, files: FixtureFiles) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

// ---------------------------------------------------------------------------
// Fake execution: a real directory per environment, scripted npm commands.

const result = (overrides: Partial<CommandResult> = {}): CommandResult => {
  const now = new Date();
  return { exitCode: 0, stdout: "", stderr: "", timedOut: false, startedAt: now, finishedAt: now, durationMs: 5, ...overrides };
};

export class FakeBuildExecution implements ProductionBuildExecution {
  readonly environments = new Map<string, string>();
  readonly destroyed: string[] = [];
  readonly commands: Array<{ readonly environmentId: string; readonly command: CommandRequest }> = [];
  readonly written: string[] = [];
  install: Partial<CommandResult> = {};
  build: Partial<CommandResult> = {};
  dist: FixtureFiles = VITE_DIST;
  /** Extra filesystem work after dist is written (links, oversized files...). */
  afterBuild?: (workspace: string) => Promise<void>;
  /** When set, builds wait for it (to observe concurrency). */
  gate?: Promise<void>;
  builds = 0;
  constructor(readonly root: string) {}
  async createEnvironment() {
    const id = `env_${randomUUID().slice(0, 8)}`;
    const workspace = join(this.root, id, "project");
    await mkdir(workspace, { recursive: true });
    this.environments.set(id, workspace);
    return { id, status: "READY" as const, createdAt: new Date() };
  }
  async destroyEnvironment(id: string) {
    const workspace = this.environments.get(id);
    if (!workspace) throw new Error(`Unknown environment: ${id}`);
    await rm(dirname(workspace), { recursive: true, force: true });
    this.environments.delete(id);
    this.destroyed.push(id);
  }
  async writeFileBytes(id: string, path: string, content: Uint8Array) {
    this.written.push(path);
    await writeTree(this.getWorkspacePath(id), { [path]: Buffer.from(content) });
  }
  async executeCommand(id: string, command: CommandRequest) {
    this.commands.push({ environmentId: id, command });
    const key = `${command.executable} ${(command.args ?? []).join(" ")}`;
    if (key.startsWith("npm ci")) return result(this.install);
    if (key === "npm run build") {
      this.builds++;
      await this.gate;
      const workspace = this.getWorkspacePath(id);
      if ((this.build.exitCode ?? 0) === 0 && !this.build.timedOut) {
        await writeTree(join(workspace, "dist"), this.dist);
        await this.afterBuild?.(workspace);
      }
      // "{workspace}" in scripted output stands for this environment's absolute path.
      return result({ ...this.build, stderr: (this.build.stderr ?? "").replaceAll("{workspace}", workspace) });
    }
    throw new Error(`Unexpected command ${key}`);
  }
  getWorkspacePath(id: string) {
    const workspace = this.environments.get(id);
    if (!workspace) throw new Error(`Unknown environment: ${id}`);
    return workspace;
  }
}

// ---------------------------------------------------------------------------
// In-memory repositories mirroring the Mongo conditional updates.

/** Copy without the given keys (models Mongo's $unset). */





// ---------------------------------------------------------------------------
// Offline Vercel REST API: real request shapes, in-memory accounts and projects.

export interface FakeProject {
  readonly id: string;
  readonly name: string;
  readonly accountId: string;
}

export class FakeVercelApi {
  /** access token → Vercel user ID */
  readonly tokens = new Map<string, string>();
  readonly projects: FakeProject[] = [];
  readonly calls: Array<{ readonly method: string; readonly path: string; readonly teamId: string | null; readonly authorization: string | null; readonly body?: unknown }> = [];
  configuration: Record<string, unknown> = {};
  /** Per-installation configuration (falls back to `configuration`). */
  readonly configurations = new Map<string, Record<string, unknown>>();
  /** Forced responses keyed by "METHOD /path-prefix"; `times` makes one expire after that many uses. */
  readonly failures = new Map<string, { status: number; body?: unknown; times?: number; headers?: Record<string, string> }>();
  /** accountId (user or team ID) → display name returned by GET /v2/user and /v2/teams/{id}. */
  readonly accountNames = new Map<string, string>();
  /** Makes created projects land in another account (account-mismatch tests). */
  createAccountOverride: string | undefined;
  /** Runs before each request is answered (to change the world at an exact point in a flow). */
  beforeRequest: ((method: string, path: string) => void | Promise<void>) | undefined;
  constructor(readonly baseUrl = "https://api.vercel.test") {}

  readonly fetch = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const authorization = headers.authorization ?? null;
    const teamId = url.searchParams.get("teamId");
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, path: url.pathname, teamId, authorization, ...(body === undefined ? {} : { body }) });
    await this.beforeRequest?.(method, url.pathname);
    const json = (status: number, value?: unknown) => new Response(value === undefined ? null : JSON.stringify(value), { status });
    for (const [key, failure] of this.failures) {
      const [failMethod, prefix] = key.split(" ");
      if (failMethod === method && (prefix!.endsWith("$") ? url.pathname === prefix!.slice(0, -1) : url.pathname.startsWith(prefix!))) {
        if (failure.times !== undefined && --failure.times <= 0) this.failures.delete(key);
        return new Response(failure.body === undefined ? null : JSON.stringify(failure.body), { status: failure.status, headers: failure.headers ?? {} });
      }
    }
    const user = authorization?.startsWith("Bearer ") ? this.tokens.get(authorization.slice(7)) : undefined;
    if (!user) return json(401, { error: { code: "forbidden", message: "Not authorized" } });
    const account = teamId ?? user;
    // Identity (Stage 5C): display names only; e-mail addresses are never returned to AI Sites' UI.
    if (method === "GET" && url.pathname === "/v2/user") return json(200, { user: { id: user, username: `user-${user}`, name: this.accountNames.get(user) ?? null, email: "private@example.com" } });
    const team = /^\/v2\/teams\/([^/]+)$/.exec(url.pathname);
    if (method === "GET" && team) return json(200, { id: decodeURIComponent(team[1]!), slug: "team-slug", name: this.accountNames.get(decodeURIComponent(team[1]!)) ?? null });
    if (method === "GET" && url.pathname.startsWith("/v1/integrations/configuration/"))
      return json(200, { id: decodeURIComponent(url.pathname.split("/").at(-1)!), ...(this.configurations.get(decodeURIComponent(url.pathname.split("/").at(-1)!)) ?? this.configuration) });
    if (method === "GET" && url.pathname.startsWith("/v9/projects/")) {
      const key = decodeURIComponent(url.pathname.split("/").at(-1)!);
      const project = this.projects.find((p) => p.accountId === account && (p.id === key || p.name === key));
      if (!project) return json(404, { error: { code: "not_found", message: "Project not found" } });
      const current = this.deployments.find((d) => d.id === this.production.get(project.id));
      return json(200, { ...project, alias: [], nodeVersion: "22.x", targets: { production: current ? this.#deploymentBody(current) : null } });
    }
    if (method === "POST" && url.pathname === "/v11/projects") {
      const name = (body as { name: string }).name;
      if (this.projects.some((p) => p.accountId === account && p.name === name))
        return json(409, { error: { code: "conflict", message: "Project already exists" } });
      const project = { id: `prj_${randomUUID().replaceAll("-", "").slice(0, 16)}`, name, accountId: this.createAccountOverride ?? account };
      this.projects.push(project);
      return json(200, { ...project, alias: [], nodeVersion: "22.x" });
    }
    const deploymentResult = await this.#deployments(method, url, init, body, account, json);
    if (deploymentResult) return deploymentResult;
    return json(404, { error: { code: "not_found" } });
  });

  // --- Deployments (POST /v2/files, POST|GET /v13/deployments, GET /v7/deployments) ---
  /** Uploaded file contents by SHA-1, as Vercel stores them. */
  readonly blobs = new Map<string, Buffer>();
  readonly uploads: Array<{ readonly sha1: string; readonly digestHeader: string | undefined; readonly contentType: string | undefined; readonly size: number }> = [];
  readonly deployments: FakeDeployment[] = [];
  /** readyState sequence a new deployment walks through, one step per GET. */
  stateSequence: string[] = ["QUEUED", "BUILDING", "READY"];
  /** Creates the deployment, then fails the HTTP exchange (response lost in transit). */
  loseNextCreateResponse = false;
  /** Creates the deployment, then answers with this success status and raw (malformed) body. */
  malformNextCreateResponse: { readonly status: number; readonly body: string } | undefined;
  /** The production alias answers 401 (Vercel Deployment Protection). */
  protectedPublicSite = false;
  /** projectId → the deployment its production domains serve (Vercel's production target). */
  readonly production = new Map<string, string>();
  /** projectId → auto-assignment of production domains (Vercel default: on; a rollback turns it off). */
  readonly autoAssign = new Map<string, boolean>();
  /** Accepts promote requests (202) without ever applying them (a stuck promotion job). */
  promotionNeverApplies = false;
  /** Applies the next promote request, then loses the HTTP response. */
  loseNextPromoteResponse = false;
  /** host → deployment ID the alias reports instead of the production target (a domain pointed elsewhere). */
  readonly aliasOverrides = new Map<string, string | null>();
  readonly promotions: string[] = [];
  readonly rollbacks: string[] = [];
  readonly cancellations: string[] = [];
  /** New deployments stay out of GET /v7/deployments for this many list calls (eventual consistency). */
  listLag = 0;
  readonly #hiddenFromList = new Map<string, number>();

  async #deployments(method: string, url: URL, init: RequestInit | undefined, body: unknown, account: string, json: (status: number, value?: unknown) => Response): Promise<Response | undefined> {
    if (method === "POST" && url.pathname === "/v2/files") {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const content = Buffer.from(await new Response(init?.body ?? null).arrayBuffer());
      const sha1 = createHash("sha1").update(content).digest("hex");
      this.uploads.push({ sha1, digestHeader: headers["x-vercel-digest"], contentType: headers["content-type"], size: content.length });
      if (headers["x-vercel-digest"] !== sha1 || Number(headers["content-length"]) !== content.length)
        return json(400, { error: { code: "invalid_digest", message: "Digest is not valid" } });
      this.blobs.set(sha1, content);
      return json(200, {});
    }
    if (method === "POST" && url.pathname === "/v13/deployments") {
      const input = body as { name: string; project: string; target: string; files: { file: string; sha: string; size: number }[]; meta: Record<string, string>; projectSettings: unknown };
      const project = this.projects.find((p) => p.accountId === account && (p.id === input.project || p.name === input.project));
      if (!project) return json(404, { error: { code: "not_found", message: "Project not found" } });
      const missing = input.files.filter((f) => !this.blobs.has(f.sha)).map((f) => f.sha);
      if (missing.length) return json(400, { error: { code: "missing_files", message: "Missing files", missing } });
      const deployment: FakeDeployment = {
        id: `dpl_${randomUUID().replaceAll("-", "").slice(0, 20)}`, projectId: project.id, projectName: project.name, accountId: account,
        url: `${project.name}-${randomUUID().slice(0, 9)}.vercel.app`, target: input.target, meta: input.meta, files: input.files,
        projectSettings: input.projectSettings, step: 0, createdAt: this.nextCreatedAt(),
      };
      this.deployments.push(deployment);
      if (this.listLag > 0) this.#hiddenFromList.set(deployment.id, this.listLag);
      if (this.loseNextCreateResponse) {
        this.loseNextCreateResponse = false;
        throw new TypeError("fetch failed: connection reset");
      }
      if (this.malformNextCreateResponse) {
        const { status, body } = this.malformNextCreateResponse;
        this.malformNextCreateResponse = undefined;
        return new Response(body, { status });
      }
      return json(200, this.#deploymentBody(deployment));
    }
    if (method === "GET" && url.pathname.startsWith("/v13/deployments/")) {
      const id = decodeURIComponent(url.pathname.split("/").at(-1)!);
      const deployment = this.deployments.find((d) => d.id === id && d.accountId === account);
      if (!deployment) return json(404, { error: { code: "not_found" } });
      if (deployment.step < this.stateSequence.length - 1) deployment.step++;
      return json(200, this.#deploymentBody(deployment));
    }
    if (method === "GET" && url.pathname === "/v7/deployments") {
      const projectId = url.searchParams.get("projectId");
      const since = Number(url.searchParams.get("since") ?? 0);
      const until = url.searchParams.has("until") ? Number(url.searchParams.get("until")) : Infinity;
      const limit = Number(url.searchParams.get("limit") ?? 20);
      // Newest first; `until` (exclusive) pages back in time, as Vercel's cursor does.
      const matching = this.deployments
        .filter((d) => d.accountId === account && d.projectId === projectId && d.createdAt >= since && d.createdAt < until)
        .sort((a, b) => b.createdAt - a.createdAt);
      const page = matching.slice(0, limit);
      const list = page.filter((d) => {
        const hidden = this.#hiddenFromList.get(d.id) ?? 0;
        if (hidden > 0) this.#hiddenFromList.set(d.id, hidden - 1);
        return hidden === 0;
      });
      const next = matching.length > limit ? page.at(-1)!.createdAt : null;
      return json(200, { deployments: list.map((d) => ({ ...this.#deploymentBody(d), uid: d.id, id: undefined, state: this.#state(d) })), pagination: { count: list.length, next, prev: null } });
    }
    const cancel = /^\/v12\/deployments\/([^/]+)\/cancel$/.exec(url.pathname);
    if (method === "PATCH" && cancel) {
      const deployment = this.deployments.find((d) => d.id === decodeURIComponent(cancel[1]!) && d.accountId === account);
      if (!deployment) return json(404, { error: { code: "not_found" } });
      this.cancellations.push(deployment.id);
      if (["READY", "ERROR", "CANCELED"].includes(this.#state(deployment))) return json(400, { error: { code: "bad_request", message: "Deployment can no longer be canceled" } });
      deployment.canceled = true;
      return json(200, this.#deploymentBody(deployment));
    }
    const promote = /^\/v10\/projects\/([^/]+)\/promote\/([^/]+)$/.exec(url.pathname);
    const rollback = /^\/v1\/projects\/([^/]+)\/rollback\/([^/]+)$/.exec(url.pathname);
    if (method === "POST" && (promote || rollback)) {
      const [, projectId, deploymentId] = (promote ?? rollback)!.map(decodeURIComponent);
      const deployment = this.deployments.find((d) => d.id === deploymentId && d.projectId === projectId && d.accountId === account);
      if (!deployment || this.#state(deployment) !== "READY") return json(404, { error: { code: "not_found", message: "Deployment not found" } });
      if (promote) {
        // Vercel: a deployment that already served production must be rolled back to, not promoted.
        if (deployment.promoted) return json(400, { error: { code: "cannot_promote", message: "Deployment was already promoted" } });
        this.promotions.push(deploymentId!);
        if (this.promotionNeverApplies) return json(202, {});
        this.production.set(projectId!, deploymentId!);
        deployment.promoted = true;
        this.autoAssign.set(projectId!, true);
        if (this.loseNextPromoteResponse) {
          this.loseNextPromoteResponse = false;
          throw new TypeError("fetch failed: connection reset");
        }
        return json(201, {});
      }
      if (!deployment.promoted) return json(400, { error: { code: "cannot_rollback", message: "Deployment never served production" } });
      this.rollbacks.push(deploymentId!);
      this.production.set(projectId!, deploymentId!);
      this.autoAssign.set(projectId!, false);
      return json(201, {});
    }
    if (method === "GET" && url.pathname.startsWith("/v4/aliases/")) {
      const host = decodeURIComponent(url.pathname.split("/").at(-1)!);
      const project = this.projects.find((p) => p.accountId === account && `${p.name}.vercel.app` === host);
      if (!project || (url.searchParams.get("projectId") && url.searchParams.get("projectId") !== project.id))
        return json(404, { error: { code: "not_found", message: "Alias not found" } });
      const deploymentId = this.aliasOverrides.has(host) ? this.aliasOverrides.get(host)! : (this.production.get(project.id) ?? null);
      return json(200, { alias: host, uid: `alias_${project.id}`, projectId: project.id, deploymentId, created: "", createdAt: 0 });
    }
    return undefined;
  }
  #state(deployment: FakeDeployment) {
    if (deployment.canceled) return "CANCELED";
    return this.stateSequence[Math.min(deployment.step, this.stateSequence.length - 1)]!;
  }
  /** Creation timestamps are unique and increasing (deterministic cursor paging). */
  nextCreatedAt() {
    const latest = this.deployments.reduce((max, d) => Math.max(max, d.createdAt), 0);
    return Math.max(Date.now(), latest + 1);
  }
  /** Ends the list lag: every deployment is listed from now on. */
  revealAll() {
    this.#hiddenFromList.clear();
  }
  /** Advances a deployment to READY now (a late completion), applying auto-assignment like Vercel. */
  finish(deploymentId: string) {
    const deployment = this.deployments.find((d) => d.id === deploymentId)!;
    deployment.step = this.stateSequence.indexOf("READY") >= 0 ? this.stateSequence.indexOf("READY") : deployment.step;
    this.#deploymentBody(deployment);
  }
  /** On READY, Vercel assigns production domains unless auto-assignment is off (then it is staged). */
  #settle(deployment: FakeDeployment) {
    if (deployment.settled || this.#state(deployment) !== "READY") return;
    deployment.settled = true;
    if (this.autoAssign.get(deployment.projectId) === false) return;
    this.production.set(deployment.projectId, deployment.id);
    deployment.promoted = true;
  }
  #deploymentBody(deployment: FakeDeployment) {
    this.#settle(deployment);
    const readyState = this.#state(deployment);
    const ready = readyState === "READY";
    const assigned = ready && deployment.promoted;
    return {
      id: deployment.id, url: deployment.url, projectId: deployment.projectId, target: deployment.target, meta: deployment.meta,
      readyState, createdAt: deployment.createdAt, aliasAssigned: assigned,
      ...(ready ? { readySubstate: deployment.promoted ? "PROMOTED" : "STAGED" } : {}),
      alias: assigned ? [`${deployment.projectName}.vercel.app`, deployment.url] : [],
      ...(readyState === "ERROR" ? { errorCode: "DEPLOYMENT_ERROR", errorMessage: "Static output rejected" } : {}),
    };
  }
  /** The deployment the production alias of a hostname currently serves. */
  productionDeployment(host: string): FakeDeployment | undefined {
    const project = this.projects.find((p) => `${p.name}.vercel.app` === host);
    return project ? this.deployments.find((d) => d.id === this.production.get(project.id)) : undefined;
  }
}

export interface FakeDeployment {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly accountId: string;
  readonly url: string;
  readonly target: string;
  readonly meta: Record<string, string>;
  readonly files: readonly { readonly file: string; readonly sha: string; readonly size: number }[];
  readonly projectSettings: unknown;
  step: number;
  readonly createdAt: number;
  /** Reached READY and Vercel decided on production assignment. */
  settled?: boolean;
  /** Has served production traffic (auto-assigned, promoted or rolled back to). */
  promoted?: boolean;
  /** Stopped through PATCH /v12/deployments/{id}/cancel. */
  canceled?: boolean;
}

/**
 * A real local HTTP server standing in for Vercel's edge: serves the files of
 * the deployment a production alias points to, applies the deployment's
 * generated vercel.json rewrites (filesystem first), and answers 404 otherwise.
 * `fetch` maps https://<alias>/<path> onto it with the alias as Host.
 */
export async function startPublicSiteServer(api: FakeVercelApi) {
  const { createServer } = await import("node:http");
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const host = String(request.headers["x-forwarded-host"] ?? request.headers.host ?? "");
    const path = decodeURIComponent((request.url ?? "/").split("?")[0]!);
    requests.push(`${host}${path}`);
    if (api.protectedPublicSite) return void response.writeHead(401).end("Authentication required");
    const deployment = api.productionDeployment(host);
    if (!deployment) return void response.writeHead(404).end("DEPLOYMENT_NOT_FOUND");
    const byPath = new Map(deployment.files.map((f) => [f.file, f.sha]));
    const servePath = path === "/" ? "index.html" : path.slice(1);
    let sha = byPath.get(servePath);
    if (!sha) {
      const config = byPath.get("vercel.json") ? (JSON.parse(api.blobs.get(byPath.get("vercel.json")!)!.toString("utf8")) as { rewrites?: { source: string }[] }) : {};
      const rewritten = config.rewrites?.some((rule) => new RegExp(`^${rule.source.replace(/^\//, "\\/")}$`).test(path));
      sha = rewritten ? byPath.get("index.html") : undefined;
    }
    if (!sha) return void response.writeHead(404).end("NOT_FOUND");
    // Content types as a static host sends them (a browser refuses module scripts served as octet-stream).
    const served = sha === byPath.get("index.html") && !servePath.endsWith(".html") ? "index.html" : servePath;
    const type = /\.html?$/.test(served) || !served.includes(".") ? "text/html; charset=utf-8" : /\.m?js$/.test(served) ? "text/javascript" : /\.css$/.test(served) ? "text/css" : /\.svg$/.test(served) ? "image/svg+xml" : /\.png$/.test(served) ? "image/png" : "application/octet-stream";
    response.writeHead(200, { "content-type": type });
    response.end(api.blobs.get(sha));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const fetchPublic: typeof fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.protocol !== "https:") throw new Error("public verification must use https");
    return fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, { ...init, headers: { ...(init?.headers as Record<string, string>), "x-forwarded-host": url.hostname } });
  };
  return { requests, fetchPublic, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** In-memory VercelPublishRepository with the Mongo semantics (one active operation per site, fenced updates). */

