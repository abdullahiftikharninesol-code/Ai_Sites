/**
 * Server-side calls to the Vercel REST API used by the connection flow.
 * https://vercel.com/docs/integrations/create-integration/vercel-api-integrations
 */
export const VERCEL_API_BASE_URL = "https://api.vercel.com";
const REQUEST_TIMEOUT_MS = 10_000;

export interface VercelTokenExchange {
  readonly accessToken: string;
  readonly tokenType: string;
  readonly installationId: string;
  readonly userId: string;
  readonly teamId: string | null;
  /** Seconds until the exchanged token expires; absent for a long-lived token. */
  readonly expiresIn?: number;
}

/**
 * A short-lived installation token from the `client_credentials` grant.
 * Vercel issues no refresh tokens: a new token is requested the same way.
 * https://vercel.com/docs/integrations/create-integration/short-lived-access-tokens
 */
export interface VercelAccessTokenGrant {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly installationId: string;
  readonly userId?: string;
  readonly teamId: string | null;
}

export interface VercelOAuthClient {
  exchangeCode(input: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly code: string;
    readonly redirectUri: string;
  }): Promise<VercelTokenExchange>;
  /** Requests a new short-lived token for one installation (`grant_type=client_credentials`). */
  requestAccessToken(input: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly installationId: string;
  }): Promise<VercelAccessTokenGrant>;
  /** Removes the integration configuration; true when it is gone on Vercel. */
  removeConfiguration(input: {
    readonly accessToken: string;
    readonly configurationId: string;
    readonly teamId: string | null;
  }): Promise<boolean>;
}

/** Documented token-endpoint error codes; anything else is reported as undefined. */
const TOKEN_ERROR_CODES = new Set([
  "invalid_request", "invalid_client", "unauthorized_client", "unsupported_grant_type", "invalid_scope", "invalid_grant", "rate_limit_exceeded",
]);

const VERCEL_OAUTH_ERROR = Symbol.for("ai-sites.VercelOAuthError");

export class VercelOAuthError extends Error {
  readonly [VERCEL_OAUTH_ERROR] = true;
  /** Brand check: token-renewal classification must not depend on module identity. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this !== VercelOAuthError) return Function.prototype[Symbol.hasInstance].call(this, value);
    return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[VERCEL_OAUTH_ERROR] === true;
  }
  constructor(
    readonly status: number | undefined,
    /** Vercel's documented error code (never a free-form message). */
    readonly code?: string,
  ) {
    super("Vercel token exchange failed");
    this.name = "VercelOAuthError";
  }
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const lifetime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const bearer = (value: unknown) => value === undefined || (typeof value === "string" && /^bearer$/i.test(value));

const errorCode = async (response: Response) => {
  const body = (await response.json().catch(() => undefined)) as { error?: { code?: unknown } } | undefined;
  const code = body?.error?.code;
  return typeof code === "string" && TOKEN_ERROR_CODES.has(code) ? code : undefined;
};

export function createVercelOAuthClient(
  fetchImpl: typeof fetch = globalThis.fetch,
  baseUrl = VERCEL_API_BASE_URL,
): VercelOAuthClient {
  return {
    async exchangeCode({ clientId, clientSecret, code, redirectUri }) {
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/v2/oauth/access_token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri,
          }).toString(),
          redirect: "error",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new VercelOAuthError(undefined);
      }
      if (!response.ok) throw new VercelOAuthError(response.status);
      const body = (await response.json().catch(() => undefined)) as
        Record<string, unknown> | undefined;
      if (
        !body ||
        !nonEmpty(body.access_token) ||
        !nonEmpty(body.installation_id) ||
        !nonEmpty(body.user_id) ||
        !(body.team_id === null || body.team_id === undefined || nonEmpty(body.team_id)) ||
        !bearer(body.token_type)
      )
        throw new VercelOAuthError(response.status);
      // The exchanged token is not cached for API calls (Vercel: request a
      // client_credentials token instead); its lifetime is informational.
      return {
        accessToken: body.access_token,
        tokenType: "Bearer",
        installationId: body.installation_id,
        userId: body.user_id,
        teamId: nonEmpty(body.team_id) ? body.team_id : null,
        ...(lifetime(body.expires_in) ? { expiresIn: body.expires_in } : {}),
      };
    },
    async requestAccessToken({ clientId, clientSecret, installationId }) {
      let response: Response;
      try {
        // Body credentials (not HTTP Basic too: Vercel rejects both); no `scope`.
        response = await fetchImpl(`${baseUrl}/v2/oauth/access_token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            installation_id: installationId,
            client_id: clientId,
            client_secret: clientSecret,
          }).toString(),
          redirect: "error",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new VercelOAuthError(undefined);
      }
      if (!response.ok) throw new VercelOAuthError(response.status, await errorCode(response));
      const body = (await response.json().catch(() => undefined)) as
        Record<string, unknown> | undefined;
      if (
        !body ||
        !nonEmpty(body.access_token) ||
        !lifetime(body.expires_in) ||
        !nonEmpty(body.installation_id) ||
        !(body.user_id === undefined || nonEmpty(body.user_id)) ||
        !(body.team_id === null || body.team_id === undefined || nonEmpty(body.team_id)) ||
        !bearer(body.token_type)
      )
        throw new VercelOAuthError(response.status);
      return {
        accessToken: body.access_token,
        expiresIn: body.expires_in,
        installationId: body.installation_id,
        ...(nonEmpty(body.user_id) ? { userId: body.user_id } : {}),
        teamId: nonEmpty(body.team_id) ? body.team_id : null,
      };
    },
    async removeConfiguration({ accessToken, configurationId, teamId }) {
      const url = new URL(
        `${baseUrl}/v1/integrations/configuration/${encodeURIComponent(configurationId)}`,
      );
      if (teamId) url.searchParams.set("teamId", teamId);
      try {
        const response = await fetchImpl(url, {
          method: "DELETE",
          headers: { authorization: `Bearer ${accessToken}` },
          redirect: "error",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        // 404: already removed on Vercel (e.g. uninstalled from the dashboard).
        return response.ok || response.status === 404;
      } catch {
        return false;
      }
    },
  };
}
