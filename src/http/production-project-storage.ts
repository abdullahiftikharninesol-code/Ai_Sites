import type { Storage } from "@google-cloud/storage";
import { GcsProjectArtifactStore } from "../persistence/gcs-project-artifact-store.js";
import { ProductionConfigurationError } from "./production-config.js";

/** Explicit selection; no GCS failure can select local disk. No credential/config file is read here. */
export function productionProjectStorage(env: NodeJS.ProcessEnv, client?: Storage) {
  const invalid = (variable: string, reason: string): never => { throw new ProductionConfigurationError([{ variable, reason }]); };
  const provider = env.SITES_PROJECT_STORAGE_PROVIDER;
  if (provider === undefined) return undefined;
  if (provider !== "gcs") return invalid("SITES_PROJECT_STORAGE_PROVIDER", "production project storage must use gcs; local adapters remain in development composition");
  const bucket = env.SITES_PROJECT_GCS_BUCKET, prefix = env.SITES_PROJECT_GCS_PREFIX;
  if (!bucket) return invalid("SITES_PROJECT_GCS_BUCKET", "an explicit dedicated private bucket is required");
  if (!prefix) return invalid("SITES_PROJECT_GCS_PREFIX", "an explicit customer-project namespace is required");
  try { return new GcsProjectArtifactStore({ bucket, prefix, templateBuckets: [env.SITES_TEMPLATE_GCS_BUCKET, env.SITES_TEMPLATE_SOURCE_GCS_BUCKET].filter((value): value is string => !!value) }, client); }
  catch { return invalid("SITES_PROJECT_GCS_BUCKET", "bucket/prefix must be safe and distinct from template storage"); }
}
