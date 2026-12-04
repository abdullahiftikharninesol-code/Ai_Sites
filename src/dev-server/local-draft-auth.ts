import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import mongoose, { type Connection } from "mongoose";
import { createAuthUser, type AuthenticatedRequest, type AuthUserMiddleware } from "../auth/auth-user.js";
import { MongoIdentityRepository, type IdentityRepository } from "../auth/identity-repository.js";
import { ownerIdOf } from "../auth/owner-id.js";
import type { LocalProjectStore } from "./local-project-store.js";

const COOKIE = "gc_sites_local_session";
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

/** Guest identities are random per browser. Signed-in identities keep normal JWT/account checks. */
export class LocalDraftAuth {
  private connection: Connection | undefined;
  private identities: MongoIdentityRepository | undefined;
  private connecting: Promise<void> | undefined;
  private readonly authenticate: AuthUserMiddleware;
  constructor(private readonly store: LocalProjectStore, private readonly env: NodeJS.ProcessEnv, auth?: AuthUserMiddleware) {
    const repository = async () => {
      if (!this.env.DATABASE) throw new Error("Account identity verification is not configured");
      this.connection ??= mongoose.createConnection();
      if (this.connection.readyState !== mongoose.STATES.connected) {
        // Identity lookups only: no automatic collection/index creation, migrations or billing recovery.
        this.connecting ??= this.connection.openUri(this.env.DATABASE, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5_000 }).then(() => undefined).finally(() => { this.connecting = undefined; });
        await this.connecting;
      }
      return this.identities ??= new MongoIdentityRepository(this.connection);
    };
    const identities: IdentityRepository = { findAdmin: async id => (await repository()).findAdmin(id), findActiveUser: async id => (await repository()).findActiveUser(id) };
    this.authenticate = auth ?? createAuthUser({ identities, jwtKey: () => env.JWTKEY });
  }
  private token(req: IncomingMessage) {
    const values = (req.headers.cookie ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${COOKIE}=`));
    if (values.length !== 1) return undefined;
    const token = values[0]!.slice(COOKIE.length + 1);
    return /^[a-f0-9]{64}$/.test(token) ? token : undefined;
  }
  async establish(req: IncomingMessage, res: ServerResponse) {
    const token = this.token(req);
    if (token && await this.store.session(digest(token))) return;
    const next = randomBytes(32).toString("hex");
    await this.store.session(digest(next), true);
    res.setHeader("Set-Cookie", `${COOKIE}=${next}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=31536000`);
  }
  async owner(req: AuthenticatedRequest, res: ServerResponse): Promise<string | undefined> {
    // A supplied invalid/blocked JWT NEVER falls back to a guest cookie.
    if (req.headers.authorization !== undefined) {
      let owner: string | undefined;
      await this.authenticate(req, res, () => { const id = ownerIdOf(req); if (id) owner = `account:${id}`; });
      return owner;
    }
    const token = this.token(req);
    return token ? this.store.session(digest(token)) : undefined;
  }
  async close() { if (this.connecting) await this.connecting.catch(() => undefined); await this.connection?.close(); }
}
