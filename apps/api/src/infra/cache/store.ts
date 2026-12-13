
export interface KeyValueStore {
  readonly kind: "redis" | "memory";
  readonly available: boolean;

  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(keys: readonly string[]): Promise<number>;
  mget(keys: readonly string[]): Promise<Array<string | null>>;

  incr(key: string): Promise<number>;
  expire(key: string, ttlSeconds: number): Promise<void>;
  ttl(key: string): Promise<number>;

  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  getAndDelete(key: string): Promise<string | null>;

  deleteByPrefix(prefix: string, maxKeys?: number): Promise<number>;

  ping(): Promise<boolean>;
}

export type AvailabilityListener = (available: boolean) => void;
