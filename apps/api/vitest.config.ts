import { defineConfig } from "vitest/config";

/**
 * Test configuration.
 *
 * Two projects, because the two kinds of test have genuinely different needs:
 *
 *  - **unit** — pure logic only. No I/O, no database, no Redis, no HTTP. These run in
 *    milliseconds and are the tests that should be run constantly while editing.
 *  - **integration** — a real Express application against a real MongoDB replica set
 *    and a real Redis. They are slower and require the harness in
 *    `src/testing/harness.ts` to bring up infrastructure, so they run with a longer
 *    timeout and are not run in watch mode by default.
 *
 * Splitting them is not cosmetic. A unit project that silently depends on a database
 * is a unit project that fails on a laptop with nothing running, and the usual
 * response to that is to skip it — which is how a test suite rots.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    reporters: ["default"],
    // Integration tests start a MongoDB replica set, which needs breathing room on a
    // cold filesystem. A unit test that takes 30s has a bug; an integration test that
    // does is merely starting up.
    testTimeout: 30_000,
    hookTimeout: 90_000,
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts", "src/testing/**"],
        },
      },
      {
        test: {
          name: "integration",
          environment: "node",
          include: ["src/**/*.integration.test.ts"],
          // Integration suites share one replica set and one Redis keyspace, so they
          // must not run concurrently with each other or they will interleave resets.
          fileParallelism: false,
          sequence: { concurrent: false },
          testTimeout: 60_000,
          hookTimeout: 180_000,
          setupFiles: ["src/testing/setup-integration.ts"],
        },
      },
    ],
  },
});
