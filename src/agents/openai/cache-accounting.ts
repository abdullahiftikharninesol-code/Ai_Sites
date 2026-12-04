import { ApplicationError } from "../../app/errors/application-error.js";
import type { CacheUsage } from "../cache-usage.js";

/** Verified official API families, not an inference that arbitrary model aliases support new options. */
export function supportsExplicitOpenAICache(model: string): boolean {
  return /^(?:gpt-5\.6(?:-(?:luna|terra|sol))?|gpt-6(?:\.[12])?-(?:astra|sol|terra|luna))$/.test(model.replace(/-\d{4}-\d{2}-\d{2}$/, ""));
}
export interface OpenAICacheDetails {
  readonly cached_tokens?: number;
  readonly cache_write_tokens?: number;
  readonly cache_write_tokens_details?: { readonly ttl_30m_tokens?: number; readonly ttl_12h_tokens?: number };
}
/** https://developers.openai.com/api/docs/guides/prompt-caching ; model pricing snapshot 2026-12-03. */
export function openAICacheUsage(model: string, input: number, details?: OpenAICacheDetails, serviceTier?: string): CacheUsage {
  const reads = details?.cached_tokens, writes = details?.cache_write_tokens;
  const short = details?.cache_write_tokens_details?.ttl_30m_tokens, long = details?.cache_write_tokens_details?.ttl_12h_tokens;
  for (const count of [reads, writes, short, long]) if (count !== undefined && (!Number.isFinite(count) || count < 0))
    throw new ApplicationError("BILLING_USAGE_UNAVAILABLE", "OpenAI returned invalid cache usage");
  if (reads !== undefined && writes !== undefined && reads + writes > input || short !== undefined && long !== undefined && writes !== undefined && short + long !== writes)
    throw new ApplicationError("BILLING_USAGE_UNAVAILABLE", "OpenAI returned inconsistent cache categories");
  const usage: CacheUsage = {
    ...(writes !== undefined ? { cacheWriteInputTokens: writes } : {}),
    ...(short !== undefined ? { cacheWrite30mInputTokens: short } : {}),
    ...(long !== undefined ? { cacheWrite12hInputTokens: long } : {}),
    ...(reads !== undefined && writes !== undefined ? { uncachedInputTokens: input - reads - writes } : {}),
    ...(serviceTier ? { providerServiceTier: serviceTier } : {}),
  };
  // Responses reports tokens, not invoice USD. Only estimate this documented model/tier/context;
  // negotiated discounts, other tiers, long-context pricing and unknown aliases remain unestimated.
  if (model.replace(/-\d{4}-\d{2}-\d{2}$/, "") === "gpt-5.6-luna" && serviceTier === "default" && input <= 272_000) {
    if (reads !== undefined) usage.estimatedCacheReadCostUsd = reads * 0.02 / 1_000_000;
    if (writes === 0) usage.estimatedCacheWriteCostUsd = 0;
    else if (short !== undefined && long !== undefined) usage.estimatedCacheWriteCostUsd = (short * 0.25 + long * 0.50) / 1_000_000;
    if (usage.estimatedCacheReadCostUsd !== undefined || usage.estimatedCacheWriteCostUsd !== undefined) usage.providerCachePricingVersion = "openai-standard-gpt56luna-2026-12-03";
  }
  return usage;
}
