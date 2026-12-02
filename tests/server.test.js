import { test, before, after } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test"; // stops server/index.js from calling listen()
const { default: app } = await import("../server/index.js");

let server;
let base;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections?.();
  server.close();
});

test("GET /healthz answers ok without touching the database", async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok" });
});

test("GET /metrics exposes Prometheus metrics", async () => {
  const res = await fetch(`${base}/metrics`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes("http_requests_total"));
  assert.ok(text.includes("http_request_duration_seconds"));
  assert.ok(text.includes("process_cpu_user_seconds_total"));
});

test("POST /api/deployments rejects missing fields", async () => {
  const res = await fetch(`${base}/api/deployments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: "x" }),
  });
  assert.equal(res.status, 400);
});
