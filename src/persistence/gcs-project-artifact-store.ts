import { createHash } from "node:crypto";
import { Storage, type File } from "@google-cloud/storage";
import { ApplicationError, type ErrorCode } from "../app/errors/application-error.js";
import type { ArtifactKind, ArtifactMetadata, ProjectArtifactStore } from "./artifact-store.js";

const SEGMENT = "[A-Za-z0-9][A-Za-z0-9_-]{0,199}";
const VERSION = new RegExp(`^sites/(${SEGMENT})/versions/(${SEGMENT})/(?:source|assets|build|screenshots|qa|deployment|logs)/[A-Za-z0-9][A-Za-z0-9._/-]*$`);
const DIRECTORY = new RegExp(`^sites/(${SEGMENT})(?:/versions(?:/(${SEGMENT}))?)?$`);
const MAX_BYTES = 64 * 1024 * 1024;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const missing = (error: unknown) => Number((error as { code?: unknown })?.code) === 404;
const failure = (code: ErrorCode, message: string, cause?: unknown) => new ApplicationError(code, message, cause === undefined ? {} : { cause });
export const PROJECT_STORAGE_PERMISSIONS = ["storage.objects.get", "storage.objects.create", "storage.objects.list", "storage.objects.delete"] as const;
export function validateProjectArtifactKey(key: string, siteId?: string): string {
  if (typeof key !== "string" || key.length > 1_024 || /[\\%:]/.test(key) || [...key].some(char => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127) || key.split("/").some(part => !part || part === "." || part === ".."))
    throw failure("ARTIFACT_PATH_INVALID", "Invalid project artifact path");
  const version = VERSION.exec(key);
  const media = /^assets\/content\/[a-f0-9]{64}\.[a-z0-9]{1,8}$/.test(key);
  if ((!version && !media) || version?.[1] === "templates" || siteId !== undefined && (!version || version[1] !== siteId))
    throw failure("ARTIFACT_PATH_INVALID", "Artifact does not belong to this project namespace");
  return key;
}
export interface ProjectObjectReceipt { readonly key: string; readonly generation: string; readonly createdAt: Date; }

/** Private immutable project artifacts. ADC is used only when this provider is explicitly selected. */
export class GcsProjectArtifactStore implements ProjectArtifactStore {
  readonly bucketName: string;
  readonly prefix: string;
  #verifiedUntil = 0;
  constructor(options: { bucket: string; prefix: string; templateBuckets?: readonly string[] }, private readonly storage: Storage = new Storage({ retryOptions: { autoRetry: true, maxRetries: 2, totalTimeout: 20, maxRetryDelay: 2 } })) {
    if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(options.bucket) || options.templateBuckets?.includes(options.bucket))
      throw failure("PROVIDER_CONFIGURATION_ERROR", "Customer project storage requires a dedicated bucket");
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(options.prefix) || options.prefix.length > 200 || options.prefix.split("/").includes("templates"))
      throw failure("PROVIDER_CONFIGURATION_ERROR", "An explicit safe project object prefix is required");
    this.bucketName = options.bucket; this.prefix = options.prefix;
  }
  async assertReady(): Promise<void> {
    if (Date.now() < this.#verifiedUntil) return;
    try {
      const bucket = this.storage.bucket(this.bucketName), [metadata] = await bucket.getMetadata();
      if (metadata.iamConfiguration?.publicAccessPrevention !== "enforced" || metadata.iamConfiguration.uniformBucketLevelAccess?.enabled !== true)
        throw new Error("Private bucket policy is not verified");
      const [permissions] = await bucket.iam.testPermissions([...PROJECT_STORAGE_PERMISSIONS]);
      if (PROJECT_STORAGE_PERMISSIONS.some(permission => permissions[permission] !== true)) throw new Error("Required project object permissions are not verified");
      this.#verifiedUntil = Date.now() + 1_000;
    } catch (cause) { this.#verifiedUntil = 0; throw failure("PROJECT_STORAGE_UNAVAILABLE", "Private project storage is unavailable", cause); }
  }
  #file(key: string, generation?: string) {
    validateProjectArtifactKey(key);
    return this.storage.bucket(this.bucketName).file(`${this.prefix}/${key}`, generation ? { generation } : {});
  }
  #metadata(key: string, info: File["metadata"]): ArtifactMetadata {
    const digest = info.metadata?.sha256, generation = String(info.generation ?? ""), size = Number(info.size);
    if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) || !/^[1-9][0-9]*$/.test(generation) || !Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES || !info.timeCreated || !Number.isFinite(Date.parse(info.timeCreated)))
      throw failure("ARTIFACT_INTEGRITY_FAILED", "Project artifact metadata is invalid");
    return { key, kind: info.metadata?.kind as ArtifactKind, contentType: info.contentType ?? "application/octet-stream", sizeBytes: size,
      sha256: digest, createdAt: new Date(info.timeCreated), storageProvider: "gcs", storageBucket: this.bucketName, storageKey: `${this.prefix}/${key}`, generation };
  }
  async getMetadata(key: string): Promise<ArtifactMetadata | undefined> {
    validateProjectArtifactKey(key); await this.assertReady();
    try { const [info] = await this.#file(key).getMetadata(); return this.#metadata(key, info); }
    catch (error) { if (missing(error)) return undefined; if (error instanceof ApplicationError) throw error; throw failure("PROJECT_STORAGE_UNAVAILABLE", "Project artifact metadata is unavailable", error); }
  }
  async get(key: string): Promise<Uint8Array | undefined> {
    const metadata = await this.getMetadata(key);
    if (!metadata) return undefined;
    try {
      const [bytes] = await this.#file(key, metadata.generation).download({ validation: "crc32c", decompress: false });
      if (bytes.byteLength !== metadata.sizeBytes || sha(bytes) !== metadata.sha256)
        throw failure("ARTIFACT_INTEGRITY_FAILED", "Project artifact checksum mismatch");
      return new Uint8Array(bytes);
    } catch (cause) { if (cause instanceof ApplicationError) throw cause; throw failure("PROJECT_STORAGE_UNAVAILABLE", "Project artifact could not be retrieved", cause); }
  }
  async put(key: string, bytes: Uint8Array, options: { kind: ArtifactKind; contentType: string }): Promise<ArtifactMetadata> {
    validateProjectArtifactKey(key); await this.assertReady();
    if (bytes.byteLength > MAX_BYTES) throw failure("ARTIFACT_TOO_LARGE", "Project artifact exceeds storage limits");
    const digest = sha(bytes);
    try {
      await this.#file(key).save(Buffer.from(bytes), { resumable: false, validation: "crc32c", preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: options.contentType, cacheControl: "private, no-store, max-age=0", metadata: { sha256: digest, kind: options.kind } } });
    } catch (cause) {
      // A retry/lost upload acknowledgement can reuse identical immutable bytes, never overwrite a snapshot.
      const existing = await this.get(key).catch(() => undefined);
      if (!existing || sha(existing) !== digest) {
        if (Number((cause as { code?: unknown })?.code) === 412) throw failure("ARTIFACT_CONFLICT", "Immutable project artifact already exists");
        throw failure("PROJECT_STORAGE_UNAVAILABLE", "Project artifact upload failed", cause);
      }
    }
    const metadata = await this.getMetadata(key);
    if (!metadata || metadata.sha256 !== digest || metadata.sizeBytes !== bytes.byteLength) throw failure("ARTIFACT_INTEGRITY_FAILED", "Uploaded project artifact could not be verified");
    return metadata;
  }
  #directory(prefix: string) {
    const match = DIRECTORY.exec(prefix);
    if (!match || match[1] === "templates") throw failure("ARTIFACT_PATH_INVALID", "Only a customer project/version prefix can be enumerated or deleted");
    return `${this.prefix}/${prefix}/`;
  }
  async list(prefix: string, firstOnly = false): Promise<readonly ProjectObjectReceipt[]> {
    const objectPrefix = this.#directory(prefix); await this.assertReady();
    const result: ProjectObjectReceipt[] = []; let pageToken: string | undefined;
    do {
      const [files, next] = await this.storage.bucket(this.bucketName).getFiles({ prefix: objectPrefix, autoPaginate: false, maxResults: firstOnly ? 1 : 250, ...(pageToken ? { pageToken } : {}) });
      for (const file of files) {
        if (!file.name.startsWith(objectPrefix)) throw failure("ARTIFACT_PATH_INVALID", "Storage listing escaped the project prefix");
        const key = file.name.slice(this.prefix.length + 1); validateProjectArtifactKey(key);
        const metadata = this.#metadata(key, file.metadata);
        result.push({ key, generation: metadata.generation!, createdAt: metadata.createdAt });
      }
      if (firstOnly) break;
      if (result.length > 10_000) throw failure("ARTIFACT_LIST_LIMIT", "Project artifact listing exceeds bounded cleanup limits");
      pageToken = next?.pageToken;
    } while (pageToken);
    return result;
  }
  async exists(key: string): Promise<boolean> {
    return DIRECTORY.test(key) ? (await this.list(key, true)).length > 0 : !!await this.getMetadata(key);
  }
  async delete(key: string): Promise<void> {
    const metadata = await this.getMetadata(key);
    if (metadata) await this.deleteReceipt({ key, generation: metadata.generation!, createdAt: metadata.createdAt });
  }
  async deleteReceipt(receipt: ProjectObjectReceipt): Promise<void> {
    if (!/^[1-9][0-9]*$/.test(receipt.generation)) throw failure("ARTIFACT_PATH_INVALID", "Generation-bound deletion is required");
    validateProjectArtifactKey(receipt.key); await this.assertReady();
    await this.#file(receipt.key).delete({ ifGenerationMatch: receipt.generation, ignoreNotFound: true });
  }
  async deletePrefix(prefix: string): Promise<void> {
    const receipts = await this.list(prefix);
    for (const receipt of receipts) await this.deleteReceipt(receipt);
  }
}
