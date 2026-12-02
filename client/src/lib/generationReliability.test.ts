import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  fetchGeneration,
  generationFailureMessage,
  GenerationUncertainError,
  newGenerationRequestId,
  requireGenerationCapability,
} from "./generationReliability";

test("generation request IDs are UUIDs accepted by the API schema", () => {
  assert.match(
    newGenerationRequestId(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
});

test("Generate sends the opaque idempotency key and accepts a response before the deadline", async () => {
  const key = newGenerationRequestId();
  let observed = "";
  const response = await fetchGeneration(
    (async (_input, init) => {
      observed = new Headers(init?.headers).get("idempotency-key") || "";
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch,
    "http://planner.test/generate",
    { method: "POST" },
    key,
  );
  assert.equal(response.status, 200);
  assert.equal(observed, key);
});

test("a stalled backend aborts and reports an honest recoverable outcome", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let timeout = 0;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number) => {
    timeout = delay ?? 0;
    queueMicrotask(() => (callback as () => void)());
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = (() => undefined) as typeof clearTimeout;
  const key = newGenerationRequestId();
  try {
    await assert.rejects(
      fetchGeneration(
        (async (_input, init) => new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        })) as typeof fetch,
        "http://planner.test/hang",
        { method: "POST" },
        key,
        300,
      ),
      (error: unknown) => error instanceof GenerationUncertainError
        && error.generationRequestId === key
        && /may still have completed/i.test(error.message),
    );
    assert.equal(timeout, 310_000);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test("backend and proxy timeout responses surface honest copy without dumping raw bodies", () => {
  assert.equal(
    generationFailureMessage(
      "Planner",
      504,
      JSON.stringify({
        error: {
          code: "GENERATION_TIMEOUT",
          message: "Generation may still have completed. Retry safely.",
        },
      }),
    ),
    "Generation may still have completed. Retry safely.",
  );
  assert.equal(
    generationFailureMessage("Planner", 502, "<html>secret diagnostic</html>"),
    "Planner request failed (502). Please try again.",
  );
});

test("new frontend fails safely when the backend lacks durable recovery capability", async () => {
  const calls: string[] = [];
  await assert.rejects(
    requireGenerationCapability(
      (async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ generation_idempotency: "none" }), { status: 200 });
      }) as typeof fetch,
      ["http://old-backend.test/capabilities"],
    ),
    /Generation was not started/,
  );
  assert.deepEqual(calls, ["http://old-backend.test/capabilities"]);
});

test("capability probes use the same local authentication as Generate", () => {
  const planner = readFileSync(new URL("./plannerBackend.ts", import.meta.url), "utf8");
  const anomaly = readFileSync(new URL("./anomalyBackend.ts", import.meta.url), "utf8");
  assert.match(
    planner,
    /requireGenerationCapability\(\s*fetch,\s*Array\.from/,
  );
  assert.doesNotMatch(
    planner,
    /requireGenerationCapability\(\s*nativeFetch,\s*Array\.from/,
  );
  assert.match(anomaly, /const capabilityFetch:[\s\S]*plannerRequestHeaders\(headers\)/);
  assert.match(anomaly, /requireGenerationCapability\(\s*capabilityFetch,\s*Array\.from/);
});

test("same-prompt retry keeps its key while changed prompts and completed actions rotate it", () => {
  const config = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  assert.match(config, /generationAttemptRef\.current\.fingerprint !== generationFingerprint/);
  assert.match(config, /const generationRequestId = generationAttemptRef\.current\.requestId/);
  assert.match(config, /generationAttemptRef\.current = null/);
  assert.match(config, /generation_request_id: generationRequestId/g);
  assert.doesNotMatch(config, /(localStorage|sessionStorage)\.setItem\([^\n]*generation/i);
});

test("refresh recovery is server-capable but not automatic in the current request-local UI", () => {
  const config = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  assert.match(config, /generationAttemptRef = useRef/);
  assert.doesNotMatch(config, /(localStorage|sessionStorage)\.(setItem|getItem)\([^\n]*generation/i);
});

test("proxy and client deadlines remain ordered outside the application deadline", () => {
  const proxy = readFileSync(new URL("../../../server/plannerProxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /PLANNER_PROXY_TIMEOUT_MS[\s\S]*600000/);
  assert.match(proxy, /new AbortController\(\)/);
  assert.match(proxy, /idempotency-key/);
  assert.match(proxy, /x-request-id/);
  assert.match(proxy, /PLANNER_PROXY_TIMEOUT/);
});
