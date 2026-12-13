import { randomBytes } from "node:crypto";

import type { Permission, UserRole } from "@ams/contracts";

import type { KeyValueStore } from "../cache/store.js";
import type { Logger } from "../logger.js";
import { dependencyUnavailable } from "../errors/app-error.js";

/**
 * Server-side session storage.
 *
 * Sessions live in Redis and are addressed by an opaque random identifier carried
 * in an HTTP-only cookie. This is a deliberate choice over stateless JWTs:
 *
 *  - **Revocation is immediate.** Suspending an account, changing a role, or
 *    forcing a sign-out takes effect on the next request because the session is
 *    looked up server-side. A JWT remains valid until it expires unless a denylist
 *    is introduced, at which point the JWT has all the costs of a session and none
 *    of the simplicity.
 *  - **No token is readable by JavaScript.** An XSS foothold cannot exfiltrate a
 *    long-lived credential; the cookie is `HttpOnly` and the attacker's script
 *    cannot read it.
 *  - **Role and permission changes propagate** without waiting for a token refresh.
 *
 * The cost is one Redis round trip per authenticated request. On the same network
 * that is well under a millisecond; the trade-off is documented in
 * docs/architecture/authentication.md together with the rejected alternative.
 *
 * Redis failure is fail-closed. When the session store is unreachable, requests
 * that require authentication are rejected with 503 rather than treated as
 * anonymous — an outage must never widen access.
 */

export interface SessionRecord {
  readonly id: string;
  readonly userId: string;
  readonly roles: UserRole[];
  readonly primaryRole: UserRole;
  readonly permissions: Permission[];
  /**
   * Incremented whenever the account's credentials or privileges change. A session
   * whose version is behind the account's is rejected, which is how "sign out of
   * all devices after a password change" is implemented without enumerating
   * sessions.
   */
  readonly tokenVersion: number;
  /** Secret used to derive the CSRF token; never leaves the server. */
  readonly csrfSecret: string;
  readonly createdAt: number;
  lastSeenAt: number;
  readonly expiresAt: number;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly rememberMe: boolean;
  /** Re-authentication marker, set when a sensitive action was last confirmed. */
  readonly privilegeVerifiedAt: number | null;
}

export interface CreateSessionInput {
  readonly userId: string;
  readonly roles: UserRole[];
  readonly primaryRole: UserRole;
  readonly permissions: Permission[];
  readonly tokenVersion: number;
  readonly csrfSecret: string;
  readonly ttlSeconds: number;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly rememberMe: boolean;
}

export interface SessionStore {
  create(input: CreateSessionInput): Promise<SessionRecord>;
  get(sessionId: string): Promise<SessionRecord | null>;
  /** Extends the idle window and records activity. Returns the updated record. */
  touch(sessionId: string, idleTtlSeconds: number, maxAbsoluteExpiryMs: number): Promise<SessionRecord | null>;
  destroy(sessionId: string): Promise<void>;
  /** Revokes every session for an account, used after credential changes. */
  destroyAllForUser(userId: string): Promise<number>;
  listForUser(userId: string): Promise<SessionRecord[]>;
  /** Removes this session's entry from the user index without touching others. */
  isAvailable(): Promise<boolean>;
}

/** Redis-backed implementation; the only one used outside tests. */
export class RedisSessionStore implements SessionStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly prefix: string,
    private readonly logger: Logger,
  ) {}

  private sessionKey(sessionId: string): string {
    return `{${this.prefix}:sess}:${sessionId}`;
  }

  private userIndexKey(userId: string): string {
    return `{${this.prefix}:sess}:u:${userId}`;
  }

  async isAvailable(): Promise<boolean> {
    return this.store.available;
  }

  private assertAvailable(): void {
    if (!this.store.available) {
      throw dependencyUnavailable("session");
    }
  }

  async create(input: CreateSessionInput): Promise<SessionRecord> {
    this.assertAvailable();
    const now = Date.now();
    const record: SessionRecord = {
      id: randomSessionId(),
      userId: input.userId,
      roles: input.roles,
      primaryRole: input.primaryRole,
      permissions: input.permissions,
      tokenVersion: input.tokenVersion,
      csrfSecret: input.csrfSecret,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + input.ttlSeconds * 1000,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      rememberMe: input.rememberMe,
      privilegeVerifiedAt: null,
    };

    await this.store.set(this.sessionKey(record.id), JSON.stringify(record), input.ttlSeconds);
    // The index lets a password change revoke every device without a keyspace scan.
    await this.addToUserIndex(input.userId, record.id, input.ttlSeconds);
    return record;
  }

  /**
   * The user index is a Redis set. `KeyValueStore` deliberately exposes no set
   * primitives, so the index is modelled as a JSON array under a single key with a
   * bounded length. At realistic session counts per account (single digits) the
   * read-modify-write cost is irrelevant, and it keeps the store contract minimal.
   */
  private async addToUserIndex(userId: string, sessionId: string, ttlSeconds: number): Promise<void> {
    const key = this.userIndexKey(userId);
    const existing = await this.store.get(key);
    const ids: string[] = existing ? (JSON.parse(existing) as string[]) : [];
    if (!ids.includes(sessionId)) ids.push(sessionId);
    // Bound the index so an attacker cannot grow it without limit by signing in
    // repeatedly; the oldest entries are dropped and simply expire on their own.
    const bounded = ids.slice(-50);
    await this.store.set(key, JSON.stringify(bounded), Math.max(ttlSeconds, 86_400));
  }

  private async removeFromUserIndex(userId: string, sessionId: string): Promise<void> {
    const key = this.userIndexKey(userId);
    const existing = await this.store.get(key);
    if (!existing) return;
    const ids = (JSON.parse(existing) as string[]).filter((id) => id !== sessionId);
    await this.store.set(key, JSON.stringify(ids), 86_400);
  }

  async get(sessionId: string): Promise<SessionRecord | null> {
    this.assertAvailable();
    const raw = await this.store.get(this.sessionKey(sessionId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SessionRecord;
    } catch {
      // A corrupt record is treated as absent and removed, so it cannot wedge a
      // client into a permanent error loop.
      this.logger.warn({ sessionId }, "discarding corrupt session record");
      await this.store.del([this.sessionKey(sessionId)]);
      return null;
    }
  }

  async touch(
    sessionId: string,
    idleTtlSeconds: number,
    maxAbsoluteExpiryMs: number,
  ): Promise<SessionRecord | null> {
    const record = await this.get(sessionId);
    if (!record) return null;

    const now = Date.now();
    // The absolute lifetime is a hard ceiling; activity cannot extend past it.
    const remainingMs = Math.min(maxAbsoluteExpiryMs - now, idleTtlSeconds * 1000);
    if (remainingMs <= 0) {
      await this.destroy(sessionId);
      return null;
    }

    record.lastSeenAt = now;
    await this.store.set(this.sessionKey(sessionId), JSON.stringify(record), Math.ceil(remainingMs / 1000));
    return record;
  }

  async destroy(sessionId: string): Promise<void> {
    const record = await this.get(sessionId).catch(() => null);
    await this.store.del([this.sessionKey(sessionId)]);
    if (record) await this.removeFromUserIndex(record.userId, sessionId);
  }

  async destroyAllForUser(userId: string): Promise<number> {
    this.assertAvailable();
    const raw = await this.store.get(this.userIndexKey(userId));
    const ids: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    if (ids.length === 0) return 0;
    const removed = await this.store.del(ids.map((id) => this.sessionKey(id)));
    await this.store.del([this.userIndexKey(userId)]);
    return removed;
  }

  async listForUser(userId: string): Promise<SessionRecord[]> {
    const raw = await this.store.get(this.userIndexKey(userId));
    const ids: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    if (ids.length === 0) return [];
    const values = await this.store.mget(ids.map((id) => this.sessionKey(id)));
    return values
      .map((value) => (value ? (JSON.parse(value) as SessionRecord) : null))
      .filter((record): record is SessionRecord => record !== null);
  }
}

/**
 * In-memory store for tests only.
 *
 * It is never selected in production: an in-process session store would make a
 * multi-replica deployment authenticate a user on one instance and reject them on
 * the next. The application refuses to start with this store outside
 * `NODE_ENV=test` or an explicit development override.
 */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly byUser = new Map<string, Set<string>>();

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async create(input: CreateSessionInput): Promise<SessionRecord> {
    const now = Date.now();
    const record: SessionRecord = {
      id: randomSessionId(),
      userId: input.userId,
      roles: input.roles,
      primaryRole: input.primaryRole,
      permissions: input.permissions,
      tokenVersion: input.tokenVersion,
      csrfSecret: input.csrfSecret,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + input.ttlSeconds * 1000,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      rememberMe: input.rememberMe,
      privilegeVerifiedAt: null,
    };
    this.sessions.set(record.id, record);
    const set = this.byUser.get(input.userId) ?? new Set<string>();
    set.add(record.id);
    this.byUser.set(input.userId, set);
    return record;
  }

  async get(sessionId: string): Promise<SessionRecord | null> {
    const record = this.sessions.get(sessionId);
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      await this.destroy(sessionId);
      return null;
    }
    return record;
  }

  async touch(
    sessionId: string,
    idleTtlSeconds: number,
    maxAbsoluteExpiryMs: number,
  ): Promise<SessionRecord | null> {
    const record = await this.get(sessionId);
    if (!record) return null;
    const now = Date.now();
    const idleExpiry = now + idleTtlSeconds * 1000;
    record.lastSeenAt = now;
    (record as { expiresAt: number }).expiresAt = Math.min(idleExpiry, maxAbsoluteExpiryMs);
    return record;
  }

  async destroy(sessionId: string): Promise<void> {
    const record = this.sessions.get(sessionId);
    this.sessions.delete(sessionId);
    if (record) this.byUser.get(record.userId)?.delete(sessionId);
  }

  async destroyAllForUser(userId: string): Promise<number> {
    const set = this.byUser.get(userId);
    if (!set) return 0;
    const count = set.size;
    for (const id of set) this.sessions.delete(id);
    this.byUser.delete(userId);
    return count;
  }

  async listForUser(userId: string): Promise<SessionRecord[]> {
    const set = this.byUser.get(userId);
    if (!set) return [];
    return [...set]
      .map((id) => this.sessions.get(id))
      .filter((record): record is SessionRecord => record !== undefined);
  }
}

/** 256 bits of entropy, URL-safe. Session ids are never guessable or sequential. */
function randomSessionId(): string {
  return randomBytes(32).toString("base64url");
}
