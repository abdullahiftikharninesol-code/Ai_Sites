import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { Storage } from "@google-cloud/storage";

interface Entry { name: string; bytes: string; generation: string; timeCreated: string; size: string; contentType: string; cacheControl: string; metadata: { sha256: string; kind: string } }
const apiError = (code: number) => Object.assign(new Error("Isolated GCS failure"), { code });
/** Deterministic GCS contract double. Optional D: files survive a fresh Node process; never contacts GCS. */
export class FakeProjectGcs {
  readonly entries = new Map<string, Entry>();
  publicPolicy = false;
  denied = false;
  failUpload = false;
  failDelete = false;
  pageSize = 250;
  sequence = 0;
  constructor(readonly root?: string) {
    if (root) {
      if (!/^[dD]:[\\/]/.test(root)) throw new Error("Storage fixture must use D:");
      mkdirSync(root, { recursive: true });
      for (const name of readdirSync(root)) if (name.endsWith(".json")) { const entry = JSON.parse(readFileSync(join(root, name), "utf8")) as Entry; this.entries.set(entry.name, entry); }
    }
  }
  #path(name: string) { return this.root ? join(this.root, createHash("sha256").update(name).digest("hex") + ".json") : undefined; }
  #refresh() {
    if (!this.root) return;
    this.entries.clear();
    for (const name of readdirSync(this.root)) if (name.endsWith(".json")) { const entry = JSON.parse(readFileSync(join(this.root, name), "utf8")) as Entry; this.entries.set(entry.name, entry); }
  }
  persist(entry: Entry) { this.entries.set(entry.name, entry); const path = this.#path(entry.name); if (path) writeFileSync(path, JSON.stringify(entry)); }
  client(): Storage {
    const read = (name: string) => { this.#refresh(); return this.entries.get(name); };
    const file = (name: string, options?: { generation?: string }) => ({ name,
      get metadata() { const entry = read(name); return entry ? { ...entry } : {}; },
      getMetadata: () => { const entry = read(name); return entry ? Promise.resolve([{ ...entry }]) : Promise.reject(apiError(404)); },
      save: (bytes: Buffer, options: { preconditionOpts: { ifGenerationMatch: number }; validation: string; metadata: { metadata: Entry["metadata"]; contentType: string; cacheControl: string } }) => {
        this.#refresh();
        if (options.preconditionOpts.ifGenerationMatch !== 0 || options.validation !== "crc32c") return Promise.reject(new Error("Unsafe fixture write"));
        if (this.failUpload) return Promise.reject(apiError(503));
        if (this.entries.has(name)) return Promise.reject(apiError(412));
        this.persist({ name, bytes: bytes.toString("base64"), generation: `${Date.now()}${++this.sequence}`, timeCreated: new Date().toISOString(), size: String(bytes.length), ...options.metadata });
        return Promise.resolve();
      },
      download: () => {
        this.#refresh();
        const entry = this.entries.get(name);
        if (!entry || options?.generation && options.generation !== entry.generation) return Promise.reject(apiError(404));
        return Promise.resolve([Buffer.from(entry.bytes, "base64")]);
      },
      delete: (options: { ifGenerationMatch: string; ignoreNotFound: boolean }) => {
        this.#refresh();
        if (this.failDelete) return Promise.reject(apiError(503));
        const entry = this.entries.get(name);
        if (!entry) return Promise.resolve();
        if (options.ifGenerationMatch !== entry.generation) return Promise.reject(apiError(412));
        this.entries.delete(name); const path = this.#path(name); if (path && existsSync(path)) unlinkSync(path);
        return Promise.resolve();
      },
    });
    return { bucket: () => ({
      getMetadata: () => Promise.resolve([{ iamConfiguration: { publicAccessPrevention: this.publicPolicy ? "inherited" : "enforced", uniformBucketLevelAccess: { enabled: true } } }]),
      iam: { testPermissions: (permissions: string[]) => Promise.resolve([Object.fromEntries(permissions.map(permission => [permission, !this.denied]))]) },
      file,
      getFiles: (query: { prefix: string; pageToken?: string; maxResults: number }) => {
        this.#refresh();
        const all = [...this.entries.keys()].filter(name => name.startsWith(query.prefix)).sort(), start = Number(query.pageToken ?? 0), size = Math.min(query.maxResults, this.pageSize), names = all.slice(start, start + size);
        return Promise.resolve([names.map(name => file(name)), start + size < all.length ? { pageToken: String(start + size) } : null]);
      },
    }) } as unknown as Storage;
  }
}
