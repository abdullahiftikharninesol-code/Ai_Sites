import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { createAuthUser } from "../../src/auth/auth-user.js";
import type { AuthenticatedUser, IdentityRepository } from "../../src/auth/identity-repository.js";
import type { GetChatlySubscriptionRecord } from "../../src/auth/identity-repository.js";

/** Test-only JWTKEY; production reads process.env.JWTKEY with no fallback. */
export const TEST_JWT_KEY = "sites-auth-test-key";

export interface FakeIdentity {
  readonly _id: Types.ObjectId;
  readonly id: string;
  is_deleted: boolean;
  status?: string;
  subscription?: GetChatlySubscriptionRecord;
  chat_count?: number;
}

/** In-memory stand-in for the GetChatly users/adminusers lookups. */
export class FakeIdentityRepository implements IdentityRepository {
  readonly users = new Map<string, FakeIdentity>();
  readonly admins = new Map<string, FakeIdentity>();
  failWith: Error | undefined;

  addUser(fields: {
    is_deleted?: boolean;
    status?: string;
    subscription?: GetChatlySubscriptionRecord;
    chat_count?: number;
  } = {}): FakeIdentity {
    const _id = new Types.ObjectId();
    const subscription = Object.prototype.hasOwnProperty.call(fields, "subscription")
      ? fields.subscription
      : { plan_type: "monthly", payment_status: "active", is_active: true };
    const user: FakeIdentity = {
      _id,
      id: _id.toString(),
      is_deleted: fields.is_deleted ?? false,
      ...(fields.status ? { status: fields.status } : {}),
      ...(subscription ? { subscription } : {}),
      ...(fields.chat_count !== undefined ? { chat_count: fields.chat_count } : {}),
    };
    this.users.set(user.id, user);
    return user;
  }
  addAdmin(): FakeIdentity {
    const _id = new Types.ObjectId();
    const admin: FakeIdentity = { _id, id: _id.toString(), is_deleted: false };
    this.admins.set(admin.id, admin);
    return admin;
  }
  async findAdmin(userId: string): Promise<AuthenticatedUser | null> {
    if (this.failWith) throw this.failWith;
    return this.admins.get(userId) ?? null;
  }
  async findActiveUser(userId: string) {
    if (this.failWith) throw this.failWith;
    const user = this.users.get(userId);
    return user && !user.is_deleted ? user : null;
  }
}

export const tokenFor = (
  userId: string,
  options: { readonly key?: string; readonly expiresIn?: number | "30d" } = {},
) =>
  jwt.sign({ userId, type: "user" }, options.key ?? TEST_JWT_KEY, {
    expiresIn: options.expiresIn ?? "30d",
  });

export const bearer = (userId: string) => ({ authorization: `Bearer ${tokenFor(userId)}` });

export const testAuthUser = (identities: IdentityRepository) =>
  createAuthUser({ identities, jwtKey: () => TEST_JWT_KEY });
