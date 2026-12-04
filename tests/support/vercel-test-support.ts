import { InMemoryVercelIntegrationRepository } from "../../src/publishing/in-memory-publishing-repositories.js";
export { InMemoryVercelIntegrationRepository };
import { vi } from "vitest";



import type { VercelIntegrationConfigResult } from "../../src/integrations/vercel/vercel-integration-config.js";
import type { VercelOAuthClient, VercelTokenExchange } from "../../src/integrations/vercel/vercel-oauth-client.js";
import { VercelOAuthError } from "../../src/integrations/vercel/vercel-oauth-client.js";

export const TEST_VERCEL_KEY = Buffer.alloc(32, 7);

export const testVercelConfig = (
  overrides: Partial<Extract<VercelIntegrationConfigResult, { configured: true }>["config"]> = {},
): VercelIntegrationConfigResult => ({
  configured: true,
  config: {
    clientId: "oac_testclient",
    clientSecret: "test-client-secret",
    slug: "ai-sites",
    redirectUri: "http://localhost:4310/api/integrations/vercel/callback",
    returnUrl: "http://127.0.0.1:5173/settings/integrations",
    encryptionKey: TEST_VERCEL_KEY,
    ...overrides,
  },
});

/** Mirrors the Mongo repository semantics (atomic single-use states, unique keys). */


/** Offline stand-in for Vercel; never performs network I/O. */
export class FakeVercelOAuth implements VercelOAuthClient {
  next: VercelTokenExchange | Error = {
    accessToken: "vercel-access-token-1",
    tokenType: "Bearer",
    installationId: "icfg_abc123",
    userId: "vercelUser1",
    teamId: null,
  };
  removeResult = true;
  /** Installations seen by exchangeCode; client_credentials returns the same token value for them. */
  readonly installations = new Map<string, VercelTokenExchange>();
  readonly exchangeCode = vi.fn<VercelOAuthClient["exchangeCode"]>(async () => {
    if (this.next instanceof Error) throw this.next;
    this.installations.set(this.next.installationId, this.next);
    return this.next;
  });
  /** Unknown installations get a transient failure, so the stored token keeps being used (pre-renewal behavior). */
  readonly requestAccessToken = vi.fn<VercelOAuthClient["requestAccessToken"]>(async ({ installationId }) => {
    const installation = this.installations.get(installationId);
    if (!installation) throw new VercelOAuthError(503);
    return { accessToken: installation.accessToken, expiresIn: 3600, installationId, userId: installation.userId, teamId: installation.teamId };
  });
  readonly removeConfiguration = vi.fn<VercelOAuthClient["removeConfiguration"]>(
    async () => this.removeResult,
  );
  failExchange() {
    this.next = new VercelOAuthError(400);
  }
}
