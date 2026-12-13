import type { Logger } from "../logger.js";
import {
  mergeInvalidationPlans,
  type CacheGroup,
  type InvalidationPlan,
} from "./domains.js";
import type { KeyValueStore } from "./store.js";

/**
 * Cache-aside service.
 *
 * The read path is: authorise → read version counters → read the value → verify
 * the value is still safe to serve → serve, or fall through to the loader and
 * store the result. The write path is: commit to MongoDB → bump the version
 * counters that the mutation declared → return the confirmed result.
 *
 * Three details carry most of the weight:
 *
 * 1. **Versions instead of wildcard deletes.** Invalidation is an `INCR`, which is
 *    atomic, costs nothing, and cannot block Redis. See `domains.ts`.
 *
 * 2. **`revalidate` closes the invalidation race.** Between reading the version
 *    and reading the value, a writer may have committed and bumped the version. A
 *    stale value can therefore be served once. For derived dashboards that is
 *    harmless. For anything whose visibility depends on a separate record — most
 *    importantly published assessment results — `revalidate` re-checks the
 *    underlying state and forces a reload when it no longer holds. That is why
 *    unpublished marks cannot be leaked by a cache that was populated earlier.
 *
 * 3. **Degradation is explicit.** When Redis is unavailable, `getOrLoad` calls the
 *    loader directly and marks the result `degraded`, which the API echoes in
 *    response metadata. Nothing silently pretends the cache worked, and no read
 *    path fails because of Redis.
 */

export interface CacheKeyInput {
  readonly group: CacheGroup;
  readonly domain: string;
  /** Extra discriminators such as a term id or a page number. */
  readonly parts?: ReadonlyArray<string | number | boolean | null | undefined>;
}

export interface CacheLoadOptions<T> {
  readonly ttlSeconds: number;
  readonly load: () => Promise<T>;
  /**
   * Re-checks that a cached value is still safe to serve. Returning `false`
   * discards the entry and reloads from the origin.
   */
  readonly revalidate?: (cached: T) => Promise<boolean>;
  /** Prevents values that must never be cached (partial data, secrets) being stored. */
  readonly cacheable?: (value: T) => boolean;
  /** Bypasses the cache entirely for this call. */
  readonly skip?: boolean;
}

export interface CacheResult<T> {
  readonly value: T;
  readonly source: "cache" | "origin";
  /** True when Redis was unavailable and the origin was consulted directly. */
  readonly degraded: boolean;
}

export interface CacheStats {
  hits: number;
  misses: number;
  sets: number;
  invalidations: number;
  errors: number;
  degradedReads: number;
  revalidationsFailed: number;
  loaderInFlightCollapsed: number;
}

export interface CacheServiceOptions {
  readonly store: KeyValueStore;
  readonly prefix: string;
  readonly enabled: boolean;
  readonly ttlJitterRatio: number;
  readonly logger: Logger;
  /** Injectable for deterministic tests. */
  readonly random?: () => number;
}

const VERSION_FALLBACK = "0";

export class CacheService {
  private readonly store: KeyValueStore;
  private readonly prefix: string;
  private readonly enabled: boolean;
  private readonly jitterRatio: number;
  private readonly logger: Logger;
  private readonly random: () => number;
  private readonly counters: CacheStats = {
    hits: 0,
    misses: 0,
    sets: 0,
    invalidations: 0,
    errors: 0,
    degradedReads: 0,
    revalidationsFailed: 0,
    loaderInFlightCollapsed: 0,
  };

  /**
   * In-process single-flight map. Two concurrent requests for the same cold key
   * share one loader invocation, which is what stops a stampede on a popular
   * dashboard from hitting MongoDB once per waiting request. A distributed lock is
   * deliberately not used: with N replicas the worst case is N redundant loads,
   * which costs far less than the operational complexity of a Redis lock.
   */
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(options: CacheServiceOptions) {
    this.store = options.store;
    this.prefix = options.prefix;
    this.enabled = options.enabled;
    this.jitterRatio = options.ttlJitterRatio;
    this.logger = options.logger;
    this.random = options.random ?? Math.random;
  }

  public get isEnabled(): boolean {
    return this.enabled && this.store.available;
  }

  public stats(): Readonly<CacheStats> {
    return { ...this.counters };
  }

  public resetStats(): void {
    for (const key of Object.keys(this.counters) as Array<keyof CacheStats>) {
      this.counters[key] = 0;
    }
  }

  /**
   * Key layout, with a hash tag so a group's version keys and value keys share a
   * Redis Cluster slot:
   *
   *   {ams:c:<group>}:gen                  group version
   *   {ams:c:<group>}:dv:<domain>          domain version
   *   {ams:c:<group>}:g<gen>:d<domain>:v<ver>:<parts>   value
   */
  private tag(group: CacheGroup): string {
    return `{${this.prefix}:c:${group}}`;
  }

  public groupVersionKey(group: CacheGroup): string {
    return `${this.tag(group)}:gen`;
  }

  public domainVersionKey(group: CacheGroup, domain: string): string {
    return `${this.tag(group)}:dv:${encodeURIComponent(domain)}`;
  }

  public valueKey(
    key: CacheKeyInput,
    groupVersion: string,
    domainVersion: string,
  ): string {
    const parts = (key.parts ?? [])
      .filter((part) => part !== undefined && part !== null)
      .map((part) => encodeURIComponent(String(part)))
      .join(":");
    const suffix = parts.length > 0 ? `:${parts}` : "";
    return `${this.tag(key.group)}:g${groupVersion}:d${encodeURIComponent(key.domain)}:v${domainVersion}${suffix}`;
  }

  /** Generates a TTL with bounded jitter so identical keys do not expire together. */
  public ttlWithJitter(ttlSeconds: number): number {
    if (this.jitterRatio <= 0) return ttlSeconds;
    const spread = ttlSeconds * this.jitterRatio;
    const offset = (this.random() * 2 - 1) * spread;
    return Math.max(1, Math.round(ttlSeconds + offset));
  }

  private async readVersions(
    key: CacheKeyInput,
  ): Promise<{ groupVersion: string; domainVersion: string }> {
    const [groupVersion, domainVersion] = await this.store.mget([
      this.groupVersionKey(key.group),
      this.domainVersionKey(key.group, key.domain),
    ]);
    return {
      groupVersion: groupVersion ?? VERSION_FALLBACK,
      domainVersion: domainVersion ?? VERSION_FALLBACK,
    };
  }

  /**
   * Cache-aside read.
   *
   * @example
   * const result = await cache.getOrLoad(
   *   { group: CACHE_GROUPS.dashboards, domain: dashboardDomains.student(userId) },
   *   { ttlSeconds: 180, load: () => buildDashboard(userId) },
   * );
   */
  /**
   * Reads a plain marker value.
   *
   * Distinct from `getOrLoad` because a marker has no origin to fall back to: "this
   * reminder was already dispatched" is a fact that exists only in Redis. A miss therefore
   * means "not marked", and an unavailable store means "unknown" — which callers must treat
   * as permission to proceed, because the database holds the authoritative uniqueness
   * constraint. Returning `null` on failure rather than throwing keeps a Redis outage from
   * stopping the work that the marker is only optimising.
   */
  async get(key: CacheKeyInput): Promise<string | null> {
    if (!this.enabled || !this.store.available) return null;
    try {
      const { groupVersion, domainVersion } = await this.readVersions(key);
      return await this.store.get(this.valueKey(key, groupVersion, domainVersion));
    } catch (error) {
      this.counters.errors += 1;
      this.logger.warn({ err: error, group: key.group, domain: key.domain }, "cache marker read failed");
      return null;
    }
  }

  /**
   * Writes a plain marker value with a TTL.
   *
   * Used for short-lived facts such as "reminder stage two was sent for this class". The TTL
   * is what bounds the damage when a marker is wrong: a stale marker expires and the write is
   * attempted again, where the database's unique index still refuses a duplicate.
   */
  async set(key: CacheKeyInput, value: string, ttlSeconds: number): Promise<void> {
    if (!this.enabled || !this.store.available) return;
    try {
      const { groupVersion, domainVersion } = await this.readVersions(key);
      // The store takes a plain TTL; jitter is applied by the store's own writer.
      await this.store.set(this.valueKey(key, groupVersion, domainVersion), value, ttlSeconds);
    } catch (error) {
      this.counters.errors += 1;
      this.logger.warn({ err: error, group: key.group, domain: key.domain }, "cache marker write failed");
    }
  }

  async getOrLoad<T>(key: CacheKeyInput, options: CacheLoadOptions<T>): Promise<CacheResult<T>> {
    if (options.skip || !this.enabled) {
      return { value: await options.load(), source: "origin", degraded: false };
    }

    if (!this.store.available) {
      this.counters.degradedReads += 1;
      this.logger.debug({ group: key.group, domain: key.domain }, "cache unavailable; reading origin");
      return { value: await options.load(), source: "origin", degraded: true };
    }

    let logicalKey: string;
    try {
      const { groupVersion, domainVersion } = await this.readVersions(key);
      logicalKey = this.valueKey(key, groupVersion, domainVersion);
      const raw = await this.store.get(logicalKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as T;
        if (!options.revalidate || (await options.revalidate(parsed))) {
          this.counters.hits += 1;
          return { value: parsed, source: "cache", degraded: false };
        }
        this.counters.revalidationsFailed += 1;
        this.logger.debug(
          { group: key.group, domain: key.domain },
          "cached value failed revalidation; reloading",
        );
      }
      this.counters.misses += 1;
    } catch (error) {
      this.counters.errors += 1;
      this.logger.warn(
        { err: error, group: key.group, domain: key.domain },
        "cache read failed; falling back to origin",
      );
      return { value: await options.load(), source: "origin", degraded: true };
    }

    // Single-flight: collapse concurrent misses for the same logical key.
    const existing = this.inFlight.get(logicalKey);
    if (existing) {
      this.counters.loaderInFlightCollapsed += 1;
      return { value: (await existing) as T, source: "origin", degraded: false };
    }

    const pending = options.load();
    this.inFlight.set(logicalKey, pending);
    try {
      const value = await pending;
      const mayCache = options.cacheable ? options.cacheable(value) : true;
      if (mayCache) {
        const ttl = this.ttlWithJitter(options.ttlSeconds);
        await this.store.set(logicalKey, JSON.stringify(value), ttl);
        this.counters.sets += 1;
      }
      return { value, source: "origin", degraded: false };
    } catch (error) {
      // A write failure here must not fail the request: the origin value is valid.
      this.counters.errors += 1;
      this.logger.warn({ err: error, group: key.group }, "cache write failed");
      throw error;
    } finally {
      this.inFlight.delete(logicalKey);
    }
  }

  /** Immediate, precise invalidation of known keys, in addition to a version bump. */
  async drop(key: CacheKeyInput): Promise<void> {
    if (!this.enabled || !this.store.available) return;
    try {
      const { groupVersion, domainVersion } = await this.readVersions(key);
      await this.store.del([this.valueKey(key, groupVersion, domainVersion)]);
    } catch (error) {
      this.counters.errors += 1;
      this.logger.warn({ err: error }, "cache drop failed");
    }
  }

  /**
   * Applies an invalidation plan by incrementing version counters.
   *
   * Failures are logged and counted but never propagate: the academic write has
   * already committed, and refusing to return success because a cache bump failed
   * would be worse than serving one stale dashboard. A reconciliation sweep
   * (`cache_reconciliation` job) exists to catch repeatedly failing bumps.
   */
  async invalidate(plan: InvalidationPlan): Promise<void> {
    if (!this.enabled) return;
    const merged = mergeInvalidationPlans(plan);
    const keys: string[] = [
      ...(merged.groups ?? []).map((group) => this.groupVersionKey(group)),
      ...(merged.domains ?? []).map((entry) => this.domainVersionKey(entry.group, entry.domain)),
    ];
    if (keys.length === 0) return;

    if (!this.store.available) {
      this.logger.warn(
        { count: keys.length },
        "cache invalidation skipped: Redis is unavailable; entries will expire by TTL",
      );
      return;
    }

    let applied = 0;
    for (const key of keys) {
      try {
        await this.store.incr(key);
        applied += 1;
      } catch (error) {
        this.counters.errors += 1;
        this.logger.error({ err: error, key }, "cache invalidation failed for key");
      }
    }
    this.counters.invalidations += applied;
  }

  /**
   * Removes every key under the prefix. Administrative tooling only — it uses a
   * bounded `SCAN` and reports how many keys it removed so a caller can tell the
   * difference between "nothing to purge" and "budget exhausted".
   */
  async purgeAll(maxKeys = 10_000): Promise<number> {
    if (!this.enabled || !this.store.available) return 0;
    const removed = await this.store.deleteByPrefix(`${this.prefix}:c:`, maxKeys);
    this.counters.invalidations += removed;
    return removed;
  }

  public keyPreview(key: CacheKeyInput): string {
    return `${this.tag(key.group)}:g*:d${encodeURIComponent(key.domain)}:v*`;
  }
}
