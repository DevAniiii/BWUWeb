import { withTimeout, type AmRedisClient } from "../redis/client.js";
import type { KeyValueStore } from "./store.js";

/**
 * Redis-backed store.
 *
 * Every command is wrapped in a hard timeout. A Redis that accepts TCP
 * connections but stops replying is a realistic failure mode (an overloaded
 * instance, a network partition mid-request), and without a timeout the API would
 * hold request sockets open until the client gave up. On any failure the store
 * reports itself unavailable, which is what switches the application into its
 * documented degraded behaviour.
 */
export class RedisStore implements KeyValueStore {
  public readonly kind = "redis" as const;
  private availableFlag = false;

  constructor(
    private readonly client: AmRedisClient,
    private readonly commandTimeoutMs: number,
  ) {
    this.availableFlag = client.isReady;
    client.on("ready", () => {
      this.availableFlag = true;
    });
    client.on("end", () => {
      this.availableFlag = false;
    });
    client.on("error", () => {
      this.availableFlag = false;
    });
  }

  public get available(): boolean {
    return this.availableFlag && this.client.isReady;
  }

  private async run<T>(label: string, operation: () => Promise<T>): Promise<T> {
    const result = await withTimeout(operation(), this.commandTimeoutMs, `redis ${label}`);
    this.availableFlag = true;
    return result;
  }

  async get(key: string): Promise<string | null> {
    return this.run("get", () => this.client.get(key));
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds === undefined) {
      await this.run("set", () => this.client.set(key, value));
      return;
    }
    // `PX` with a rounded-up millisecond value avoids the "TTL 0 means persist"
    // trap that a floor of a fractional second would introduce.
    const ttlMs = Math.max(1, Math.ceil(ttlSeconds * 1000));
    await this.run("set-ex", () => this.client.set(key, value, { PX: ttlMs }));
  }

  async del(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.run("del", () => this.client.del([...keys]));
  }

  async mget(keys: readonly string[]): Promise<Array<string | null>> {
    if (keys.length === 0) return [];
    const values = (await this.run("mget", () => this.client.mGet([...keys]))) as Array<
      string | null | undefined
    >;
    return values.map((value) => (value === null || value === undefined ? null : String(value)));
  }

  async incr(key: string): Promise<number> {
    return this.run("incr", () => this.client.incr(key));
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    await this.run("expire", () =>
      this.client.expire(key, Math.max(1, Math.ceil(ttlSeconds))),
    );
  }

  async ttl(key: string): Promise<number> {
    return this.run("ttl", () => this.client.ttl(key));
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.run("set-nx", () =>
      this.client.set(key, value, { NX: true, PX: Math.max(1, Math.ceil(ttlSeconds * 1000)) }),
    );
    return result === "OK";
  }

  async getAndDelete(key: string): Promise<string | null> {
    const value = await this.run("getdel", () => this.client.getDel(key));
    return value === null ? null : String(value);
  }

  /**
   * SCAN-based prefix delete.
   *
   * `SCAN` is used rather than `KEYS` because `KEYS` blocks the server for the
   * duration of a full keyspace walk. The cursor count and total key budget are
   * both bounded, and hitting the budget is reported by the caller as a warning
   * rather than silently truncating.
   */
  async deleteByPrefix(prefix: string, maxKeys = 10_000): Promise<number> {
    let cursor = "0";
    let deleted = 0;
    do {
      const reply = (await this.run("scan", () =>
        this.client.scan(cursor, { MATCH: `${prefix}*`, COUNT: 250 }),
      )) as { cursor: number | string; keys: string[] };
      cursor = String(reply.cursor);
      const keys = reply.keys;
      if (keys.length > 0) {
        const budget = keys.slice(0, Math.max(0, maxKeys - deleted));
        if (budget.length > 0) {
          deleted += await this.run("del", () => this.client.del(budget));
        }
        if (deleted >= maxKeys) return deleted;
      }
    } while (cursor !== "0");
    return deleted;
  }

  async ping(): Promise<boolean> {
    try {
      await this.run("ping", () => this.client.ping());
      return true;
    } catch {
      this.availableFlag = false;
      return false;
    }
  }
}
