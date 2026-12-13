import type { KeyValueStore } from "./store.js";

interface MemoryEntry {
  value: string;
  /** Epoch milliseconds, or null for no expiry. */
  expiresAt: number | null;
}

/**
 * In-memory store used for tests and for the documented degraded mode.
 *
 * It is a faithful implementation of the `KeyValueStore` contract — including
 * TTLs, `SET NX` and `GETDEL` — so behaviour verified against Redis is verified
 * against this too. It is explicitly *not* used for sessions in production: an
 * in-process session store would make a multi-replica deployment authenticate a
 * user on one instance and reject them on the next.
 *
 * A periodic sweep removes expired entries so a long-running test process cannot
 * grow without bound.
 */
export class MemoryStore implements KeyValueStore {
  public readonly kind = "memory" as const;
  public readonly available = true;

  private readonly entries = new Map<string, MemoryEntry>();
  private readonly sweepTimer: NodeJS.Timeout | undefined;
  private now: () => number;

  constructor(options: { now?: () => number; sweepIntervalMs?: number } = {}) {
    this.now = options.now ?? (() => Date.now());
    const interval = options.sweepIntervalMs ?? 60_000;
    if (interval > 0) {
      this.sweepTimer = setInterval(() => this.sweep(), interval);
      // Never hold the event loop open just to expire cache entries.
      this.sweepTimer.unref?.();
    }
  }

  private sweep(): void {
    const current = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt !== null && entry.expiresAt <= current) {
        this.entries.delete(key);
      }
    }
  }

  /** Convenience for tests that assert on cache population. */
  public size(): number {
    return this.entries.size;
  }

  public dispose(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.entries.clear();
  }

  private read(key: string): MemoryEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.read(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAt: ttlSeconds === undefined ? null : this.now() + ttlSeconds * 1000,
    });
  }

  async del(keys: readonly string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.entries.delete(key)) removed += 1;
    }
    return removed;
  }

  async mget(keys: readonly string[]): Promise<Array<string | null>> {
    return keys.map((key) => this.read(key)?.value ?? null);
  }

  async incr(key: string): Promise<number> {
    const entry = this.read(key);
    const current = entry ? Number.parseInt(entry.value, 10) : 0;
    const next = (Number.isFinite(current) ? current : 0) + 1;
    this.entries.set(key, { value: String(next), expiresAt: entry?.expiresAt ?? null });
    return next;
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    const entry = this.read(key);
    if (!entry) return;
    entry.expiresAt = this.now() + ttlSeconds * 1000;
  }

  async ttl(key: string): Promise<number> {
    const entry = this.read(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAt - this.now()) / 1000));
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (this.read(key)) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }

  async getAndDelete(key: string): Promise<string | null> {
    const entry = this.read(key);
    if (!entry) return null;
    this.entries.delete(key);
    return entry.value;
  }

  async deleteByPrefix(prefix: string, maxKeys = 10_000): Promise<number> {
    let deleted = 0;
    for (const key of this.entries.keys()) {
      if (deleted >= maxKeys) break;
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  async ping(): Promise<boolean> {
    return true;
  }
}
