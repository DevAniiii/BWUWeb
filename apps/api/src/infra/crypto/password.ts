import { hash, verify } from "@node-rs/argon2";

import type { Env } from "../../config/env.js";

/**
 * Argon2id algorithm identifier.
 *
 * Declared as a plain constant rather than read from the library's `Algorithm`
 * enum: that enum is declared `const enum`, which a project compiled with
 * `isolatedModules` cannot reference at runtime. The numeric value is fixed by the
 * Argon2 specification (0 = Argon2d, 1 = Argon2i, 2 = Argon2id) and is asserted by
 * the test suite, so the constant cannot silently drift.
 */
const ARGON2ID = 2;

/**
 * Password hashing with Argon2id.
 *
 * Argon2id is the current recommendation of OWASP and of the Password Hashing
 * Competition for new applications: the `id` variant is resistant to both
 * GPU/ASIC cracking and side-channel attacks, unlike Argon2d or Argon2i alone.
 * It is chosen over bcrypt because bcrypt silently truncates input at 72 bytes
 * and its memory cost is fixed at 4 KiB, which no longer meaningfully constrains
 * an attacker with commodity hardware.
 *
 * Parameters default to 19 MiB of memory, 2 iterations and parallelism 1, which
 * sits at the OWASP-recommended operating point: roughly 50–100 ms per hash on
 * server hardware — imperceptible during sign-in, ruinous at scale for a cracking
 * rig. They are configurable because the right value depends on the deployment's
 * memory budget, and they are stored alongside the digest by Argon2's PHC string
 * format, so raising them later does not invalidate existing hashes.
 *
 * @see docs/architecture/security-model.md
 */

export interface PasswordHasher {
  hash(plaintext: string): Promise<string>;
  verify(digest: string, plaintext: string): Promise<boolean>;
  /** True when a stored digest was produced with weaker parameters than current. */
  needsRehash(digest: string): boolean;
}

type Argon2Options = NonNullable<Parameters<typeof hash>[1]>;

export function createPasswordHasher(env: Env): PasswordHasher {
  /**
   * Kept as a separate, concretely typed object so the `needsRehash` comparison
   * reads the same values that are handed to the library, without depending on the
   * library's optional-property types.
   */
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

    /**
     * Verification failures are returned as `false` rather than thrown: a malformed
     * digest in the database must not turn a sign-in attempt into a 500, and the
     * caller must not be able to distinguish "no such account" from "wrong
     * password" by response shape or timing class.
     */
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

/** Parses `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. */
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
