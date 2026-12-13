import type { Logger } from "../logger.js";
import {
  mergeInvalidationPlans,
  type CacheGroup,
  type InvalidationPlan,
} from "./domains.js";
import type { KeyValueStore } from "./store.js";


export interface CacheKeyInput {
  readonly group: CacheGroup;
  readonly domain: string;
  readonly parts?: ReadonlyArray<string | number | boolean | null | undefined>;
}

export interface CacheLoadOptions<T> {
  readonly ttlSeconds: number;
  readonly load: () => Promise<T>;
  readonly revalidate?: (cached: T) => Promise<boolean>;
  readonly cacheable?: (value: T) => boolean;
  readonly skip?: boolean;
}

export interface CacheResult<T> {
  readonly value: T;
  readonly source: "cache" | "origin";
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

  async set(key: CacheKeyInput, value: string, ttlSeconds: number): Promise<void> {
    if (!this.enabled || !this.store.available) return;
    try {
      const { groupVersion, domainVersion } = await this.readVersions(key);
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
      this.counters.errors += 1;
      this.logger.warn({ err: error, group: key.group }, "cache write failed");
      throw error;
    } finally {
      this.inFlight.delete(logicalKey);
    }
  }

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
