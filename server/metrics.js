import client from "prom-client";

export const register = new client.Registry();

// CPU, memory, event loop lag, GC and so on, for free
client.collectDefaultMetrics({ register });

const httpRequests = new client.Counter({
  name: "http_requests_total",
  help: "Total HTTP requests",
  labelNames: ["method", "route", "status"],
  registers: [register],
});

const httpDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request latency in seconds",
  labelNames: ["method", "route"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2.5, 5],
  registers: [register],
});

// Paths we do not want in the stats (probes and the scrape itself would
// drown out real traffic)
const IGNORED = new Set(["/metrics", "/healthz"]);

export function metricsMiddleware(req, res, next) {
  if (IGNORED.has(req.path)) return next();

  const stopTimer = httpDuration.startTimer();
  res.on("finish", () => {
    // Use the route pattern, never the raw URL, so labels stay few
    const route =
      req.route?.path ?? (req.path.startsWith("/api/") ? "unmatched_api" : "static_or_spa");
    stopTimer({ method: req.method, route });
    httpRequests.inc({ method: req.method, route, status: String(res.statusCode) });
  });
  next();
}

export async function metricsHandler(req, res) {
  res.set("Content-Type", register.contentType);
  res.end(await register.metrics());
}
