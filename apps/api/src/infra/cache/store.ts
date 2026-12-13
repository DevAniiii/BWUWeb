/**
 * The key/value contract behind both Redis and the in-memory fallback.
 *
 * Keeping the surface this small is what makes the fallback trustworthy: the
 * in-memory implementation is exercised by the same tests as the Redis one, so
 * "works when Redis is down" is verified rather than assumed. The interface
 * intentionally omits anything the application does not need — no pub/sub, no
 * scripting, no streams — because every extra method is another behaviour that
 * would have to be reimplemented correctly in the fallback.
 */

export interface KeyValueStore {
  readonly kind: "redis" | "memory";
  /** False while the backing store is unreachable. */
  readonly available: boolean;

  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(keys: readonly string[]): Promise<number>;
  mget(keys: readonly string[]): Promise<Array<string | null>>;

  /** Atomic increment, used for cache versions and rate-limit counters. */
  incr(key: string): Promise<number>;
  expire(key: string, ttlSeconds: number): Promise<void>;
  ttl(key: string): Promise<number>;

  /** SET NX with a TTL. Returns false when the key already existed. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  /** GETDEL. Used for single-use reset tokens and idempotency records. */
  getAndDelete(key: string): Promise<string | null>;

  /**
   * Deletes keys under a prefix using a bounded SCAN.
   *
   * Exposed for administrative purges only. Application invalidation uses version
   * counters instead, because a wildcard delete on a large keyspace blocks Redis
   * for every other tenant.
   */
  deleteByPrefix(prefix: string, maxKeys?: number): Promise<number>;

  ping(): Promise<boolean>;
}

/** Callback an implementation invokes when its availability changes. */
export type AvailabilityListener = (available: boolean) => void;
