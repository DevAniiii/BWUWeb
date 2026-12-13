import { afterAll, beforeAll } from "vitest";

import { startInfrastructure, stopInfrastructure } from "./harness.js";

/**
 * Global setup for the integration project.
 *
 * The MongoDB replica set and the optional Redis connection are started once for the
 * whole run and torn down afterwards. Starting them per test file would add tens of
 * seconds per file, and the shared instance is safe because the integration project
 * runs files sequentially (see `vitest.config.ts`).
 */
beforeAll(async () => {
  await startInfrastructure();
}, 180_000);

afterAll(async () => {
  await stopInfrastructure();
}, 60_000);
