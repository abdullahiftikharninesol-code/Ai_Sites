import { CRC32C, type Storage } from "@google-cloud/storage";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/app/config/environment.js";
import { GoogleCloudTemplateArtifactStorage } from "../src/templates/publishing/google-cloud-template-artifact-storage.js";
import { ApprovedTemplateCatalogPublicationService } from "../src/templates/application/approved-template-catalog-publication.js";
import { TemplatePublisher } from "../src/templates/publishing/template-publisher.js";
import { catalogRoot, existingCatalog, fakeQA } from "./support/catalog24-fixtures.js";

const SOURCE = "sites/templates/restaurant-maison/v1/source/template.zip";
const PREVIEW = "sites/templates/restaurant-maison/v1/previews/desktop.webp";
function fixture(policy: "enforced" | "inherited" | "missing" | "denied" = "enforced", uniform = true, separate = true) {
  const bytes = new Uint8Array([80, 75, 0, 255]);
  const crc = new CRC32C(); crc.update(Buffer.from(bytes));
  const request = vi.fn<(input: { url: string }) => Promise<{ data: Uint8Array; headers: Headers }>>()
    .mockResolvedValue({ data: bytes, headers: new Headers({ "x-goog-hash": `crc32c=${crc.toString()}` }) });
  const save = vi.fn().mockResolvedValue(undefined), remove = vi.fn().mockResolvedValue(undefined), exists = vi.fn().mockResolvedValue([true]);
  const file = vi.fn(() => ({ save, delete: remove, exists }));
  const metadata = vi.fn(async () => {
    if (policy === "denied") throw new Error("PRIVATE IAM DETAILS");
    return [{ iamConfiguration: { uniformBucketLevelAccess: { enabled: uniform }, ...(policy !== "missing" ? { publicAccessPrevention: policy } : {}) } }];
  });
  const bucket = vi.fn(() => ({ getMetadata: metadata, file }));
  const client = { bucket, authClient: { request }, apiEndpoint: "https://storage.googleapis.com" } as unknown as Storage;
  const storage = new GoogleCloudTemplateArtifactStorage("public-previews", client, separate ? { sourceBucketName: "private-sources" } : {});
  return { storage, bucket, metadata, file, request, save, remove, exists, bytes };
}

describe("private template source storage", () => {
  it("routes source and previews separately while retaining create-only writes and CRC reads", async () => {
    const h = fixture();
    await h.storage.putObject({ object: SOURCE, bytes: h.bytes, contentType: "application/zip" });
    expect(h.bucket).toHaveBeenCalledWith("private-sources");
    expect(h.save).toHaveBeenCalledWith(h.bytes, expect.objectContaining({ preconditionOpts: { ifGenerationMatch: 0 }, validation: "crc32c",
      metadata: { contentType: "application/zip", cacheControl: "private, no-store, max-age=0" } }));
    expect(await h.storage.readObject(SOURCE)).toEqual(h.bytes);
    expect(h.request).toHaveBeenCalledWith(expect.objectContaining({ url: "https://storage.googleapis.com/storage/v1/b/private-sources/o/sites%2Ftemplates%2Frestaurant-maison%2Fv1%2Fsource%2Ftemplate.zip?alt=media" }));
    await h.storage.putObject({ object: PREVIEW, bytes: h.bytes, contentType: "image/webp" });
    expect(h.bucket).toHaveBeenLastCalledWith("public-previews");
    expect(h.save).toHaveBeenLastCalledWith(h.bytes, expect.objectContaining({ metadata: { contentType: "image/webp" } }));
    await h.storage.objectExists(SOURCE); expect(h.bucket).toHaveBeenLastCalledWith("private-sources");
    await h.storage.deleteObject(SOURCE); expect(h.bucket).toHaveBeenLastCalledWith("private-sources");
  });

  it.each(["inherited", "missing", "denied"] as const)("refuses %s privacy evidence before upload", async policy => {
    const h = fixture(policy);
    await expect(h.storage.putObject({ object: SOURCE, bytes: h.bytes, contentType: "application/zip" })).rejects.toMatchObject({ code: "PROVIDER_CONFIGURATION_ERROR" });
    expect(h.save).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("does not assume ACL privacy when uniform access is disabled", async () => {
    const h = fixture("enforced", false);
    await expect(h.storage.assertSourcePrivacy()).rejects.toMatchObject({ code: "PROVIDER_CONFIGURATION_ERROR" });
    expect(h.save).not.toHaveBeenCalled();
  });

  it("keeps legacy source reads authenticated when no separate bucket is configured", async () => {
    const h = fixture("missing", true, false);
    expect(await h.storage.readObject(SOURCE)).toEqual(h.bytes);
    expect(h.request.mock.calls[0]?.[0].url).toContain("/b/public-previews/o/");
    expect(h.metadata).not.toHaveBeenCalled(); // Existing reads do not mutate/initialize policy.
    await expect(h.storage.assertSourcePrivacy()).rejects.toMatchObject({ code: "PROVIDER_CONFIGURATION_ERROR" });
    expect(h.metadata).not.toHaveBeenCalled();
    expect(loadConfig({ SITES_TEMPLATE_GCS_BUCKET: "public-previews", SITES_TEMPLATE_SOURCE_GCS_BUCKET: "private-sources" }))
      .toMatchObject({ templateGcsBucket: "public-previews", templateSourceGcsBucket: "private-sources" });
  });

  it("never falls back to public source storage after private-source not-found or authorization failure", async () => {
    const h = fixture();
    h.request.mockRejectedValueOnce({ response: { status: 404 } });
    expect(await h.storage.readObject(SOURCE)).toBeUndefined();
    expect(h.request).toHaveBeenCalledOnce();
    h.request.mockRejectedValueOnce({ response: { status: 403 } });
    await expect(h.storage.readObject(SOURCE)).rejects.toMatchObject({ response: { status: 403 } });
    expect(h.request).toHaveBeenCalledTimes(2);
    for (const [request] of h.request.mock.calls) expect(request.url).toContain("/b/private-sources/");
  });

  it.each(["../template.zip", "sites/projects/customer/source.zip", "sites/templates/x/v1/source/../../private", "sites/templates/x/v1/source/template.zip?token=value", "https://storage.googleapis.com/elsewhere", "sites/templates/x/v1/previews/private.zip"])("rejects non-template object %s before provider access", async object => {
    const h = fixture();
    await expect(h.storage.readObject(object)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(h.storage.putObject({ object, bytes: h.bytes, contentType: "application/zip" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(h.storage.objectExists(object)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(h.storage.deleteObject(object)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(h.bucket).not.toHaveBeenCalled(); expect(h.request).not.toHaveBeenCalled();
  });

  it("blocks both live publishers before build, object access, activation or cache writes", async () => {
    const h = fixture("inherited");
    const state = await existingCatalog();
    await state.registration.register(catalogRoot, ["restaurant-maison"]);
    const writes = state.templates.writes.length;
    const build = vi.fn().mockRejectedValue(new Error("build must not run"));
    const invalidate = vi.fn().mockRejectedValue(new Error("cache write must not run"));
    const publisher = new ApprovedTemplateCatalogPublicationService(state.templates, state.categories, h.storage,
      { invalidateTemplateCatalogCache: invalidate }, { build }, { info: () => undefined }, fakeQA);
    await expect(publisher.preflight(catalogRoot, ["restaurant-maison"])).resolves.toHaveLength(1);
    expect(h.metadata).not.toHaveBeenCalled();
    await expect(publisher.publishAll(catalogRoot, ["restaurant-maison"])).rejects.toMatchObject({ code: "PROVIDER_CONFIGURATION_ERROR" });
    const single = new TemplatePublisher(state.templates, state.categories, h.storage,
      { invalidateTemplateCatalogCache: invalidate }, { build }, { info: () => undefined, warn: () => undefined }, fakeQA);
    await expect(single.publish({ directory: `${catalogRoot}/restaurant-maison`, dryRun: false })).rejects.toMatchObject({ code: "PROVIDER_CONFIGURATION_ERROR" });
    expect(build).not.toHaveBeenCalled(); expect(invalidate).not.toHaveBeenCalled(); expect(h.request).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled(); expect(state.templates.writes).toHaveLength(writes);
  });
});
