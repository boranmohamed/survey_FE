import type { Express, Request, Response, NextFunction } from "express";

const PLANNER_API_BASE_URL = (
  process.env.PLANNER_API_BASE_URL || "http://127.0.0.1:8001"
).replace(/\/+$/, "");
const PLANNER_PROXY_TIMEOUT_MS = (() => {
  // Qwen3:32B can take several minutes for a full plan. Keep the proxy
  // deadline above the backend's configured generation deadline so a valid
  // response is not discarded while the planner is still working.
  const defaultTimeoutMs = 600000;
  const parsed = Number(process.env.PLANNER_PROXY_TIMEOUT_MS || defaultTimeoutMs);
  const minimum = process.env.NODE_ENV === "test" ? 10 : 30000;
  return Number.isFinite(parsed) ? Math.max(minimum, Math.min(parsed, 900000)) : defaultTimeoutMs;
})();

/**
 * Dev proxy: forward planner API calls to the Python backend on the same origin
 * so the browser avoids cross-origin CORS issues (FE on :5000, API on :8001).
 */
export function registerPlannerProxy(app: Express): void {
  app.use(
    [
      "/api/upsert-survey",
      "/api/generate-rules",
      "/api/rules",
      "/api/rules-history",
      "/api/rules-prompts",
      /^\/api\/agentic-survey\/[^/]+\/rules(?=\/|$)/,
    ],
    async (req: Request, res: Response, next: NextFunction) => {
      if (
        req.method === "POST" &&
        req.baseUrl === "/api/upsert-survey" &&
        req.path === "/prompt/rewrite"
      ) {
        return next();
      }

      const targetUrl = `${PLANNER_API_BASE_URL}${req.originalUrl}`;

      try {
        const headers = new Headers();
        const contentType = req.headers["content-type"];
        if (typeof contentType === "string") {
          headers.set("content-type", contentType);
        }
        const accept = req.headers["accept"];
        if (typeof accept === "string") {
          headers.set("accept", accept);
        }
        const authorization = req.headers["authorization"];
        if (typeof authorization === "string") {
          headers.set("authorization", authorization);
        }
        const cookie = req.headers["cookie"];
        if (typeof cookie === "string") {
          headers.set("cookie", cookie);
        }
        const idempotencyKey = req.headers["idempotency-key"];
        if (typeof idempotencyKey === "string") {
          headers.set("idempotency-key", idempotencyKey);
        }
        const requestId = req.headers["x-request-id"];
        if (typeof requestId === "string") {
          headers.set("x-request-id", requestId);
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), PLANNER_PROXY_TIMEOUT_MS);
        const abortUpstream = () => controller.abort();
        req.once("aborted", abortUpstream);
        res.once("close", () => {
          if (!res.writableEnded) abortUpstream();
        });
        const init: RequestInit = { method: req.method, headers, signal: controller.signal };

        if (
          req.method !== "GET" &&
          req.method !== "HEAD" &&
          req.method !== "OPTIONS" &&
          req.body !== undefined
        ) {
          init.body = JSON.stringify(req.body);
        }

        let upstream: globalThis.Response;
        let body: ArrayBuffer;
        try {
          upstream = await fetch(targetUrl, init);
          body = await upstream.arrayBuffer();
        } finally {
          clearTimeout(timeout);
          req.removeListener("aborted", abortUpstream);
        }

        res.status(upstream.status);
        upstream.headers.forEach((value, key) => {
          const lower = key.toLowerCase();
          if (
            lower === "transfer-encoding" ||
            lower === "connection" ||
            lower === "content-encoding"
          ) {
            return;
          }
          res.setHeader(key, value);
        });
        res.send(Buffer.from(body));
      } catch (err) {
        if (res.headersSent) return;
        const timedOut = err instanceof Error && err.name === "AbortError";
        if (timedOut) {
          console.warn("Planner proxy deadline exceeded", {
            timeoutLayer: "express_proxy",
            requestId: req.headers["x-request-id"] || null,
            hasIdempotencyKey: typeof req.headers["idempotency-key"] === "string",
          });
        } else {
          console.error("Planner proxy upstream failure", {
            errorType: err instanceof Error ? err.name : "UnknownError",
            requestId: req.headers["x-request-id"] || null,
          });
        }
        res.status(timedOut ? 504 : 502).json({
          status: {
            code: "error",
            message: timedOut ? "Planner request timed out" : "Planner backend unreachable",
          },
          error: {
            code: timedOut ? "PLANNER_PROXY_TIMEOUT" : "PLANNER_BACKEND_UNREACHABLE",
            message: timedOut
              ? "Generation is taking longer than expected. It may still have completed; retry with the same request ID."
              : "The planner backend could not be reached.",
          },
        });
      }
    },
  );

  console.log(
    `✅ Planner and Rules API proxy -> ${PLANNER_API_BASE_URL}`,
  );
}
