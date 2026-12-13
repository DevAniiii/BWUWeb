import { hash, verify } from "@node-rs/argon2";

import type { Env } from "../../config/env.js";

const ARGON2ID = 2;


export interface PasswordHasher {
  hash(plaintext: string): Promise<string>;
  verify(digest: string, plaintext: string): Promise<boolean>;
  needsRehash(digest: string): boolean;
}

type Argon2Options = NonNullable<Parameters<typeof hash>[1]>;

export function createPasswordHasher(env: Env): PasswordHasher {
  const params = {
    memoryCost: env.ARGON2_MEMORY_KIB,
    timeCost: env.ARGON2_TIME_COST,
    parallelism: env.ARGON2_PARALLELISM,
  };

  const options = {
    algorithm: ARGON2ID,
    ...params,
    outputLen: 32,
  } as unknown as Argon2Options;

  return {
    async hash(plaintext: string): Promise<string> {
      return hash(plaintext, options);
    },

    async verify(digest: string, plaintext: string): Promise<boolean> {
      try {
        return await verify(digest, plaintext, options);
      } catch {
        return false;
      }
    },

    needsRehash(digest: string): boolean {
      const parsed = parseArgon2Params(digest);
      if (!parsed) return true;
      return (
        parsed.memoryCost < params.memoryCost ||
        parsed.timeCost < params.timeCost ||
        parsed.parallelism !== params.parallelism
      );
    },
  };
}

interface Argon2Params {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

export function parseArgon2Params(digest: string): Argon2Params | null {
  const parts = digest.split("$");
  if (parts.length < 4 || parts[1] !== "argon2id") return null;
  const params = new Map<string, number>();
  for (const pair of (parts[3] ?? "").split(",")) {
    const [key, value] = pair.split("=");
    if (key && value !== undefined) params.set(key, Number.parseInt(value, 10));
  }
  const memoryCost = params.get("m");
  const timeCost = params.get("t");
  const parallelism = params.get("p");
  if (memoryCost === undefined || timeCost === undefined || parallelism === undefined) return null;
  return { memoryCost, timeCost, parallelism };
}
