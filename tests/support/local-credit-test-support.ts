import jwt from "jsonwebtoken";
import { createAuthUser } from "../../src/auth/auth-user.js";
import { InMemoryModelCreditRateRepository, InMemorySubscriberQuotaRepository, SiteCreditBillingService } from "../../src/billing/credit-billing.js";
import type { LocalCreditMock } from "../../src/dev-server/local-draft-billing.js";
export const CREDIT_FIXTURE_USER = "507f1f77bcf86cd799439011";
const key = "local-credit-test-signing-key-not-a-real-credential";
export const creditFixtureAuth = () => createAuthUser({ jwtKey: () => key, identities: { findAdmin: async () => null, findActiveUser: async id => ({ id, status: "active" }) } });
export const creditFixtureHeader = { Authorization: `Bearer ${jwt.sign({ userId: CREDIT_FIXTURE_USER }, key, { expiresIn: 3600 })}` };
export function creditFixture(model = "fixture-ai-edit-v1", balance = 10000, rate = 2) {
  const quotas = new InMemorySubscriberQuotaRepository([{ id: "fixture-quota", user: CREDIT_FIXTURE_USER, userId: CREDIT_FIXTURE_USER, type: "image", count: 0, limit: 0, tokenCredit: balance, tokenCreditUsed: 0, isCreditImplemented: true, chatRequestTokens: 0, chatResponseTokens: 0, modelCreditList: [] }]);
  let service: SiteCreditBillingService;
  const factory: LocalCreditMock = jobs => {
    service = new SiteCreditBillingService(new InMemoryModelCreditRateRepository([{ model, platform: "openai", type: "ai_chat", creditsPer500Tokens: rate }]), quotas, jobs);
    return { service, jobs, readQuota: async () => undefined };
  };
  return { factory, quotas, service: () => service };
}
