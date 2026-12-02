import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";

import express from "express";

test("Express planner proxy aborts a hung upstream and returns a bounded sanitized response", async () => {
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTimeout = process.env.PLANNER_PROXY_TIMEOUT_MS;
  process.env.NODE_ENV = "test";
  process.env.PLANNER_PROXY_TIMEOUT_MS = "20";
  let upstreamAborted = false;
  let observedKey = "";
  let observedRequestId = "";

  globalThis.fetch = (async (_input, init) => {
    const headers = new Headers(init?.headers);
    observedKey = headers.get("idempotency-key") || "";
    observedRequestId = headers.get("x-request-id") || "";
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        upstreamAborted = true;
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    });
  }) as typeof fetch;

  const { registerPlannerProxy } = await import("./plannerProxy");
  const app = express();
  app.use(express.json());
  registerPlannerProxy(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  const key = "123e4567-e89b-42d3-a456-426614174000";
  const started = performance.now();

  try {
    const response = await originalFetch(
      `http://127.0.0.1:${port}/api/upsert-survey/survey-plan`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": key,
          "x-request-id": "correlation-7",
        },
        body: JSON.stringify({ prompt: "not logged" }),
      },
    );
    const payload = await response.json();
    assert.equal(response.status, 504);
    assert.equal(payload.error.code, "PLANNER_PROXY_TIMEOUT");
    assert.match(payload.error.message, /may still have completed/);
    assert.equal(observedKey, key);
    assert.equal(observedRequestId, "correlation-7");
    assert.equal(upstreamAborted, true);
    assert.ok(performance.now() - started < 1_000);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalTimeout === undefined) delete process.env.PLANNER_PROXY_TIMEOUT_MS;
    else process.env.PLANNER_PROXY_TIMEOUT_MS = originalTimeout;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("Express planner proxy forwards Rules requests and leaves other routes local", async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string | undefined; body: BodyInit | null | undefined }[] = [];
  globalThis.fetch = (async (input, init) => {
    const { pathname, search } = new URL(String(input));
    calls.push({ url: pathname + search, method: init?.method, body: init?.body });
    return Response.json({ survey_rules: [] }, { status: 200 });
  }) as typeof fetch;

  const { registerPlannerProxy } = await import("./plannerProxy");
  const app = express();
  app.use(express.json());
  registerPlannerProxy(app);
  app.use((_req, res) => { res.sendStatus(404); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const prompt = JSON.stringify({ prompt: "Hide the target when the answer is Never" });

  try {
    for (const path of [
      "/api/rules/thread?version=2",
      "/api/agentic-survey/thread/rules",
      "/api/rules-history/thread",
      "/api/rules-prompts/thread",
    ]) {
      const response = await originalFetch(origin + path);
      assert.deepEqual(await response.json(), { survey_rules: [] });
      assert.deepEqual(calls.at(-1), { url: path, method: "GET", body: undefined });
    }
    for (const path of ["/api/agentic-survey/thread/rules/generate", "/api/generate-rules/thread"]) {
      const response = await originalFetch(origin + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: prompt,
      });
      assert.equal(response.status, 200);
      assert.deepEqual(calls.at(-1), { url: path, method: "POST", body: prompt });
    }
    const deletion = await originalFetch(origin + "/api/rules/thread/rule", { method: "DELETE" });
    assert.equal(deletion.status, 200);
    assert.equal(calls.at(-1)?.method, "DELETE");
    for (const path of ["/api/agentic-survey/thread/rules-extra", "/api/agentic-survey/thread/questions"]) {
      assert.equal((await originalFetch(origin + path)).status, 404);
    }
    assert.equal((await originalFetch(origin + "/api/upsert-survey/prompt/rewrite", { method: "POST" })).status, 404);
    assert.equal(calls.length, 7);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
