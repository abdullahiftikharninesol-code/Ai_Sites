import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { InMemoryPublishPreparationRepository, InMemoryVercelIntegrationRepository, InMemoryVercelProjectLinkRepository, InMemoryVercelPublishRepository } from "../publishing/in-memory-publishing-repositories.js";
import type { VercelIntegrationRepository } from "../integrations/vercel/vercel-connection-repository.js";
import type { VercelProjectLinkRepository } from "../integrations/vercel/vercel-project-link-repository.js";
import type { PublishPreparationRepository } from "../publishing/publish-preparation-repository.js";
import type { VercelPublishRepository } from "../publishing/vercel-publish-repository.js";

interface Snapshot { schema: 1; maps: Record<string, [string, unknown][]> }
/** Single local development process. Existing leases/CAS semantics plus durable, atomic checkpoints. */
export class LocalPublishingStore {
  private readonly memory = { integration: new InMemoryVercelIntegrationRepository(), links: new InMemoryVercelProjectLinkRepository(), preparations: new InMemoryPublishPreparationRepository(), publications: new InMemoryVercelPublishRepository() };
  private queue: Promise<unknown> = Promise.resolve();
  private opened = false;
  readonly integration: VercelIntegrationRepository = this.wrap(this.memory.integration);
  readonly links: VercelProjectLinkRepository = this.wrap(this.memory.links);
  readonly preparations: PublishPreparationRepository = this.wrap(this.memory.preparations);
  readonly publications: VercelPublishRepository & Pick<InMemoryVercelPublishRepository, "countActivityForOwner"> = this.wrap(this.memory.publications);
  constructor(private readonly root: string) {}
  private maps() {
    const maps = new Map<string, Map<string, unknown>>();
    for (const [repository, value] of Object.entries(this.memory)) for (const [field, map] of Object.entries(value)) {
      if (map instanceof Map) maps.set(`${repository}.${field}`, map as Map<string, unknown>);
    }
    return maps;
  }
  private snapshot(): Snapshot { return structuredClone({ schema: 1, maps: Object.fromEntries([...this.maps()].map(([key, map]) => [key, [...map]])) }); }
  private restore(snapshot: Snapshot) {
    const maps = this.maps();
    if (snapshot.schema !== 1 || !snapshot.maps || Object.keys(snapshot.maps).length !== maps.size) throw new Error("Invalid local publishing store; existing file preserved");
    for (const [key, map] of maps) {
      const rows = snapshot.maps[key];
      if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string")) throw new Error("Invalid local publishing repository; existing file preserved");
      map.clear(); for (const [id, value] of rows) map.set(id, value);
    }
  }
  async open() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try {
      const snapshot = JSON.parse(await readFile(join(this.root, "publishing.json"), "utf8"), (key: string, value: unknown): unknown => /(?:At|Until)$/.test(key) && typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) ? new Date(value) : value) as Snapshot;
      this.restore(snapshot);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    this.opened = true;
  }
  private wrap<T extends object>(repository: T): T {
    return new Proxy(repository, { get: (target, key) => {
      const method: unknown = Reflect.get(target, key);
      if (typeof method !== "function") return method;
      return (...args: unknown[]) => {
        const task = this.queue.catch(() => undefined).then(async () => {
          if (!this.opened) throw new Error("Local publishing store is not open");
          const before = this.snapshot();
          try {
            const result: unknown = await Reflect.apply(method, target, args);
            const after = this.snapshot();
            if (JSON.stringify(before) !== JSON.stringify(after)) {
              const temporary = join(this.root, `publishing-${randomUUID()}.tmp`);
              await writeFile(temporary, JSON.stringify(after), { flag: "wx", mode: 0o600 });
              await rename(temporary, join(this.root, "publishing.json"));
            }
            return structuredClone(result);
          } catch (error) { this.restore(before); throw error; }
        });
        this.queue = task; return task;
      };
    } });
  }
}
