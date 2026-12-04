import { resolve } from "node:path";

/** The original eight-package root; remains the default for backward compatibility. */
export const DEFAULT_CATALOG_ROOT = "templates";

export interface CatalogCliArguments {
  readonly root: string;
  readonly templateKeys?: readonly string[];
  readonly output?: string;
  /** Read-only preflight: no database, cache or storage write. */
  readonly dryRun?: boolean;
}

/**
 * Strict operator arguments: `--catalog <dir>`, `--templates <k1,k2>` and, where
 * a command allows it, `--output <dir>`. Values may also use `--name=value`.
 */
export function parseCatalogCliArguments(
  argv: readonly string[],
  options: { readonly allowOutput?: boolean; readonly allowDryRun?: boolean } = {},
): CatalogCliArguments {
  const values = new Map<string, string>();
  let dryRun = false;
  const allowed = new Set(["--catalog", "--templates", ...(options.allowOutput ? ["--output"] : []), ...(options.allowDryRun ? ["--dry-run"] : [])]);
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!;
    const separator = argument.indexOf("=");
    const name = separator === -1 ? argument : argument.slice(0, separator);
    if (!allowed.has(name)) throw new Error(`Unsupported argument: ${name}. Allowed: ${[...allowed].join(", ")}`);
    if (name === "--dry-run") {
      if (dryRun || separator !== -1) throw new Error("--dry-run takes no value and may appear once");
      dryRun = true;
      continue;
    }
    if (values.has(name)) throw new Error(`Duplicate argument: ${name}`);
    const value = separator === -1 ? argv[++index] : argument.slice(separator + 1);
    if (value === undefined || !value.trim() || value.startsWith("--")) throw new Error(`${name} requires a value`);
    values.set(name, value.trim());
  }
  const templates = values.get("--templates");
  return {
    root: resolve(values.get("--catalog") ?? DEFAULT_CATALOG_ROOT),
    ...(templates !== undefined ? { templateKeys: templates.split(",").map(key => key.trim()).filter(Boolean) } : {}),
    ...(values.has("--output") ? { output: resolve(values.get("--output")!) } : {}),
    ...(dryRun ? { dryRun: true } : {}),
  };
}
