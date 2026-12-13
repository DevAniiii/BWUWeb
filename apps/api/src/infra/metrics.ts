import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";

import type { CacheStats } from "./cache/cache.js";

/**
 * Prometheus metrics.
 *
 * `prom-client` is used rather than a hand-rolled exposition format: histogram
 * bucketing, label escaping and exposition semantics are easy to get subtly wrong,
 * and a metrics pipeline that lies is worse than none. The metric names are part
 * of the operational contract with the Grafana dashboard in
 * `infrastructure/monitoring`, so they are defined in exactly one place.
 *
 * Cardinality is controlled deliberately: the `route` label is the **matched route
 * pattern** (`/api/v1/attendance/sessions/:id`), never the raw URL. Labelling by
 * raw URL would create one time series per record id and eventually take down the
 * monitoring system — a well-known and self-inflicted outage.
 */

export interface Metrics {
  readonly registry: Registry;
  observeHttpRequest(input: {
    method: string;
    route: string;
    status: number;
    durationSeconds: number;
  }): void;
  recordCacheStats(stats: CacheStats): void;
  setMongoUp(up: boolean): void;
  setRedisUp(up: boolean): void;
  setRateLimitDegraded(total: number): void;
  recordJobProcessed(input: { type: string; status: "succeeded" | "failed" | "retried" }): void;
  setJobQueueDepth(state: { queued: number; running: number; failed: number }): void;
  contentType(): string;
  render(): Promise<string>;
  reset(): void;
}

export function createMetrics(options: { serviceName: string; collectDefaults?: boolean }): Metrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: options.serviceName });

  if (options.collectDefaults !== false) {
    collectDefaultMetrics({ register: registry, prefix: "ams_" });
  }

  const httpRequests = new Counter({
    name: "ams_http_requests_total",
    help: "Total HTTP requests handled, labelled by method, matched route and status class.",
    labelNames: ["method", "route", "status"] as const,
    registers: [registry],
  });

  const httpDuration = new Histogram({
    name: "ams_http_request_duration_seconds",
    help: "HTTP request latency in seconds.",
    labelNames: ["method", "route", "status"] as const,
    // Buckets span the range that matters for this product: a cached dashboard read
    // sits under 80 ms while an uncached report generation can reach a second.
    buckets: [0.01, 0.025, 0.05, 0.08, 0.15, 0.3, 0.5, 1, 2, 5],
    registers: [registry],
  });

  const cacheHits = new Gauge({
    name: "ams_cache_hits_total",
    help: "Cumulative cache hits since process start.",
    registers: [registry],
  });
  const cacheMisses = new Gauge({
    name: "ams_cache_misses_total",
    help: "Cumulative cache misses since process start.",
    registers: [registry],
  });
  const cacheErrors = new Gauge({
    name: "ams_cache_errors_total",
    help: "Cumulative cache operation failures since process start.",
    registers: [registry],
  });
  const cacheDegraded = new Gauge({
    name: "ams_cache_degraded_reads_total",
    help: "Reads served directly from MongoDB because Redis was unavailable.",
    registers: [registry],
  });

  const mongoUp = new Gauge({
    name: "ams_mongo_up",
    help: "1 when the MongoDB ping succeeded during the last health probe.",
    registers: [registry],
  });
  const redisUp = new Gauge({
    name: "ams_redis_up",
    help: "1 when the Redis ping succeeded during the last health probe.",
    registers: [registry],
  });

  const rateLimitDegraded = new Gauge({
    name: "ams_rate_limit_degraded_total",
    help: "Requests limited per-instance because the distributed limiter was unavailable.",
    registers: [registry],
  });

  const jobsProcessed = new Counter({
    name: "ams_jobs_processed_total",
    help: "Background jobs finished, labelled by type and outcome.",
    labelNames: ["type", "status"] as const,
    registers: [registry],
  });

  const jobQueueDepth = new Gauge({
    name: "ams_job_queue_depth",
    help: "Number of background jobs by state.",
    labelNames: ["state"] as const,
    registers: [registry],
  });

  const readinessGauge = new Gauge({
    name: "ams_ready",
    help: "1 when every required dependency is reachable.",
    registers: [registry],
  });

  return {
    registry,

    observeHttpRequest({ method, route, status, durationSeconds }) {
      const statusLabel = String(status);
      httpRequests.inc({ method, route, status: statusLabel });
      httpDuration.observe({ method, route, status: statusLabel }, durationSeconds);
    },

    recordCacheStats(stats) {
      cacheHits.set(stats.hits);
      cacheMisses.set(stats.misses);
      cacheErrors.set(stats.errors);
      cacheDegraded.set(stats.degradedReads);
    },

    setMongoUp(up) {
      mongoUp.set(up ? 1 : 0);
      readinessGauge.set(up ? 1 : 0);
    },
    setRedisUp(up) {
      redisUp.set(up ? 1 : 0);
    },
    setRateLimitDegraded(total) {
      rateLimitDegraded.set(total);
    },
    recordJobProcessed({ type, status }) {
      jobsProcessed.inc({ type, status });
    },
    setJobQueueDepth(state) {
      jobQueueDepth.set({ state: "queued" }, state.queued);
      jobQueueDepth.set({ state: "running" }, state.running);
      jobQueueDepth.set({ state: "failed" }, state.failed);
    },
    contentType() {
      return registry.contentType;
    },
    render() {
      return registry.metrics();
    },
    reset() {
      registry.resetMetrics();
    },
  };
}
