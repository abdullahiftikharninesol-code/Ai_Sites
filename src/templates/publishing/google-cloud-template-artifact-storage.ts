import { CRC32C, Storage } from "@google-cloud/storage";
import { ApplicationError } from "../../app/errors/application-error.js";
import type {
  ComparableTemplateArtifactStorage,
  TemplateArtifactStorage,
  TemplateArtifactWrite,
} from "./template-artifact-storage.js";

/**
 * Stores private template artifacts using Google Application Default Credentials.
 * The adapter never makes objects public and never creates signed URLs.
 */
export class GoogleCloudTemplateArtifactStorage
  implements TemplateArtifactStorage, ComparableTemplateArtifactStorage
{
  readonly bucketName: string;
  readonly sourceBucketName: string;

  constructor(
    bucketName: string,
    private readonly storage = new Storage(),
    options: { readonly sourceBucketName?: string | undefined } = {},
  ) {
    const normalized = bucketName.trim();
    if (!normalized) throw new Error("SITES_TEMPLATE_GCS_BUCKET is required");
    this.bucketName = normalized;
    this.sourceBucketName = options.sourceBucketName?.trim() || normalized;
  }

  /** Read-only attestation, never a policy change. An unknown/inherited policy fails closed. */
  async assertSourcePrivacy(): Promise<void> {
    if (this.sourceBucketName === this.bucketName)
      throw new ApplicationError("PROVIDER_CONFIGURATION_ERROR",
        "SITES_TEMPLATE_SOURCE_GCS_BUCKET must name a dedicated source bucket distinct from public template previews");
    try {
      const [metadata] = await this.storage.bucket(this.sourceBucketName).getMetadata();
      if (metadata.iamConfiguration?.publicAccessPrevention !== "enforced" ||
        metadata.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true)
        throw new Error("Source storage policy is not explicitly protected");
    } catch (cause) {
      throw new ApplicationError("PROVIDER_CONFIGURATION_ERROR",
        "Template source storage requires verified uniform bucket-level access and enforced public access prevention", { cause });
    }
  }

  #bucketFor(object: string): string {
    const match = /^sites\/templates\/[a-z0-9][a-z0-9-]{0,119}\/v[1-9][0-9]*\/(source\/template\.zip|previews\/(?:desktop|tablet|mobile)\.webp)$/.exec(object);
    if (!match) throw new ApplicationError("VALIDATION_FAILED", "Invalid template artifact object path");
    return match[1] === "source/template.zip" ? this.sourceBucketName : this.bucketName;
  }

  async objectExists(object: string): Promise<boolean> {
    const [exists] = await this.storage.bucket(this.#bucketFor(object)).file(object).exists();
    return exists;
  }

  async readObject(object: string): Promise<Uint8Array | undefined> {
    const bucket = this.#bucketFor(object);
    try {
      // The SDK's streaming teeny-request -> pipeline transport installs eleven
      // listeners on its PassThrough under Node 24. Buffer through the same ADC
      // client instead; retain CRC32C here and catalog SHA-256 at the caller.
      const url = `${this.storage.apiEndpoint.replace(/\/$/, "")}/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(object)}?alt=media`;
      const response = await this.storage.authClient.request<ArrayBuffer>({
        url, method: "GET", responseType: "arraybuffer", headers: { "Accept-Encoding": "identity" },
      });
      const bytes = new Uint8Array(response.data);
      const expected = response.headers.get("x-goog-hash")?.split(",").map(value => value.trim()).find(value => value.startsWith("crc32c="))?.slice(7);
      const checksum = new CRC32C(); checksum.update(Buffer.from(bytes));
      if (!expected || checksum.toString() !== expected)
        throw Object.assign(new Error("Template source CRC32C integrity check failed"), { code: "CONTENT_DOWNLOAD_MISMATCH" });
      return new Uint8Array(bytes);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        (("code" in error && Number(error.code) === 404) ||
          ("response" in error && (error.response as { status?: number } | undefined)?.status === 404))
      )
        return undefined;
      throw error;
    }
  }

  async putObject(write: TemplateArtifactWrite): Promise<void> {
    const bucket = this.#bucketFor(write.object);
    const source = write.object.endsWith("/source/template.zip");
    if (source) await this.assertSourcePrivacy();
    await this.storage.bucket(bucket).file(write.object).save(write.bytes, {
      resumable: false,
      validation: "crc32c",
      metadata: { contentType: write.contentType, ...(source ? { cacheControl: "private, no-store, max-age=0" } : {}) },
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  }

  async deleteObject(object: string): Promise<void> {
    await this.storage.bucket(this.#bucketFor(object)).file(object).delete();
  }
}
