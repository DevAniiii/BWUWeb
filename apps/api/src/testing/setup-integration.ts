import { afterAll, beforeAll } from "vitest";

import { startInfrastructure, stopInfrastructure } from "./harness.js";

beforeAll(async () => {
  await startInfrastructure();
}, 180_000);

afterAll(async () => {
  await stopInfrastructure();
}, 60_000);
