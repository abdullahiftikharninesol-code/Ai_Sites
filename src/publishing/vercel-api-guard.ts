import { VercelApiError, type VercelAuth } from "../integrations/vercel/vercel-projects-client.js";
import type { VercelDeploymentsClient } from "../integrations/vercel/vercel-deployments-client.js";
import { PublishingError } from "./publishing-errors.js";
import type { VercelRequestStats } from "./publish-diagnostics.js";

export interface VercelApiGuardOptions {
  /** Hard cap on Vercel requests for one attempt (every retry counts). */
  readonly budget: number;
  /** Extra attempts for idempotent reads after 429 / 5xx / network failures. */
  readonly readRetries: number;
  /** Longest wait honored from Retry-After (longer waits fail instead). */
  readonly maxRetryAfterMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Runs before requests (also cancel when checkCancellation is set); throws when the connection cannot be used. */
  readonly beforeRequest?: (auth: VercelAuth) => Promise<void>;
  /** Background reconciliation must also authorize cancellation against its pinned connection. */
  readonly checkCancellation?: boolean;
  /**
   * The token to send for the session's `auth` (renewed short-lived tokens).
   * Called again with the rejected token after a 401: when that yields a
   * different token the request is retried once (a 401 means Vercel did not
   * act on it, so this is safe for writes too). Must keep the same connection.
   */
  readonly resolveAuth?: (auth: VercelAuth, rejectedAccessToken?: string) => Promise<VercelAuth>;
}

/** The request budget of one attempt ran out: stop and leave the outcome to reconciliation. */
export class VercelRequestBudgetError extends PublishingError {
  constructor(budget: number) {
    super("PUBLISH_REQUEST_BUDGET_EXCEEDED", `Publishing stopped after ${budget} Vercel requests without a final answer. Publish again to check; nothing will be deployed twice.`);
  }
}

const transient = (error: unknown) =>
  error instanceof VercelApiError && (error.status === undefined || error.status === 429 || error.status >= 500);

/**
 * A per-attempt view of the deployments client:
 *   - every request except file uploads (bounded by the artifact) counts
 *     against a fixed budget (no unbounded polling);
 *   - only idempotent reads are retried, a bounded number of times, waiting
 *     for Retry-After (capped) or a short backoff;
 *   - writes (upload, create, promote, rollback, cancel) are never retried
 *     here: their callers reconcile instead of repeating them blindly.
 */
export function guardVercelDeployments(
  client: VercelDeploymentsClient,
  options: VercelApiGuardOptions,
): VercelDeploymentsClient & { readonly used: () => number; readonly stats: () => VercelRequestStats } {
  let used = 0;
  // Diagnostics only: fixed counters, never request details.
  const counts = { uploads: 0, retries: 0, rateLimited: 0, serverErrors: 0, timeouts: 0, networkErrors: 0, retryWaitMs: 0 };
  const observe = (error: unknown) => {
    if (!(error instanceof VercelApiError)) return;
    if (error.status === 429) counts.rateLimited++;
    else if (error.status !== undefined && error.status >= 500) counts.serverErrors++;
    else if (error.status === undefined) {
      if (error.timedOut) counts.timeouts++;
      else counts.networkErrors++;
    }
  };
  const observed = async <R>(call: () => Promise<R>): Promise<R> => {
    try {
      return await call();
    } catch (error) {
      observe(error);
      throw error;
    }
  };
  const spend = () => {
    if (used >= options.budget) throw new VercelRequestBudgetError(options.budget);
    used++;
  };
  /** Sends with the current token; after a 401, at most one retry with a renewed one. */
  const send = async <A extends [VercelAuth, ...unknown[]], R>(call: (...args: A) => Promise<R>, args: A, count: () => void, checked = true): Promise<R> => {
    const resolveAuth = options.resolveAuth;
    if (!resolveAuth) {
      count();
      return call(...args);
    }
    const [given, ...rest] = args;
    // An unchecked request (foreground safety cancellation) is still sent if no newer token can be had.
    const resolve = checked ? resolveAuth : (auth: VercelAuth, rejected?: string) => resolveAuth(auth, rejected).catch(() => rejected ? { ...auth, accessToken: rejected } : auth);
    const auth = await resolve(given);
    count();
    try {
      return await call(...([auth, ...rest] as unknown as A));
    } catch (error) {
      if (!(error instanceof VercelApiError) || error.status !== 401) throw error;
      // A renewal outage keeps Vercel's definite 401 as the answer; a changed connection still wins.
      const renewed = await resolve(given, auth.accessToken).catch((cause: unknown) => {
        throw cause instanceof PublishingError && cause.code === "VERCEL_UNAVAILABLE" ? error : cause;
      });
      if (renewed.accessToken === auth.accessToken) throw error;
      count();
      return call(...([renewed, ...rest] as unknown as A));
    }
  };
  const write = <A extends [VercelAuth, ...unknown[]], R>(call: (...args: A) => Promise<R>, checked = true) => async (...args: A) => {
    if (checked) await options.beforeRequest?.(args[0]);
    return observed(() => send(call, args, spend, checked));
  };
  const read = <A extends [VercelAuth, ...unknown[]], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    for (let attempt = 0; ; attempt++) {
      await options.beforeRequest?.(args[0]);
      try {
        return await send(call, args, spend);
      } catch (error) {
        if (error instanceof VercelRequestBudgetError) throw error;
        observe(error);
        if (!transient(error) || attempt >= options.readRetries) throw error;
        const hinted = (error as VercelApiError).retryAfterMs;
        if (hinted !== undefined && hinted > options.maxRetryAfterMs) throw error;
        const wait = hinted ?? 1_000 * 2 ** attempt;
        counts.retries++;
        counts.retryWaitMs += wait;
        await options.sleep(wait);
      }
    }
  };
  return {
    // Uploads are bounded by the artifact's file count and per-file retries, not by this budget.
    uploadFile: async (...args: Parameters<VercelDeploymentsClient["uploadFile"]>) => {
      await options.beforeRequest?.(args[0]);
      counts.uploads++;
      return observed(() => send((...a: Parameters<VercelDeploymentsClient["uploadFile"]>) => client.uploadFile(...a), args, () => undefined));
    },
    createDeployment: write((...args: Parameters<VercelDeploymentsClient["createDeployment"]>) => client.createDeployment(...args)),
    promoteDeployment: write((...args: Parameters<VercelDeploymentsClient["promoteDeployment"]>) => client.promoteDeployment(...args)),
    rollbackDeployment: write((...args: Parameters<VercelDeploymentsClient["rollbackDeployment"]>) => client.rollbackDeployment(...args)),
    // Foreground safety cancellation keeps its existing policy; reconciliation explicitly rechecks its connection.
    cancelDeployment: write((...args: Parameters<VercelDeploymentsClient["cancelDeployment"]>) => client.cancelDeployment(...args), options.checkCancellation ?? false),
    getDeployment: read((...args: Parameters<VercelDeploymentsClient["getDeployment"]>) => client.getDeployment(...args)),
    listProjectDeployments: read((...args: Parameters<VercelDeploymentsClient["listProjectDeployments"]>) => client.listProjectDeployments(...args)),
    getProductionDeploymentId: read((...args: Parameters<VercelDeploymentsClient["getProductionDeploymentId"]>) => client.getProductionDeploymentId(...args)),
    getAliasDeploymentId: read((...args: Parameters<VercelDeploymentsClient["getAliasDeploymentId"]>) => client.getAliasDeploymentId(...args)),
    used: () => used,
    stats: () => ({ requests: used, ...counts }),
  };
}
