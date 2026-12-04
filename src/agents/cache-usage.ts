/** Provider-reported categories and explicitly labelled cost estimates; never customer credit rates. */
export const CACHE_NUMBER_FIELDS = ["uncachedInputTokens", "cacheWriteInputTokens", "cacheWrite30mInputTokens", "cacheWrite12hInputTokens", "estimatedCacheReadCostUsd", "estimatedCacheWriteCostUsd"] as const;
export const CACHE_STRING_FIELDS = ["providerServiceTier", "providerCachePricingVersion"] as const;
export type CacheUsage = Partial<Record<(typeof CACHE_NUMBER_FIELDS)[number], number> & Record<(typeof CACHE_STRING_FIELDS)[number], string>>;
export function reportedCacheUsage(usage: CacheUsage | undefined): CacheUsage {
  return usage ? Object.fromEntries([...CACHE_NUMBER_FIELDS, ...CACHE_STRING_FIELDS].filter(key => usage[key] !== undefined).map(key => [key, usage[key]])) : {};
}
