import type { Page, Request, Response } from "@playwright/test";
import { BACKEND_ORIGIN, FORBIDDEN_API_HOSTS, FRONTEND_ORIGIN } from "./env";

export type CapturedApi = {
  url: string;
  method: string;
  status: number;
  ok: boolean;
  bodySummary?: string;
};

export type ConsoleNetworkCollector = {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: CapturedApi[];
  apiResponses: CapturedApi[];
  dispose: () => void;
  assertClean: (opts?: { allowStatus?: number[]; allowConsole?: RegExp[] }) => void;
};

const DEFAULT_CONSOLE_ALLOWLIST: RegExp[] = [
  // Vite HMR noise in some environments
  /\[vite\]/i,
  // React Query / browser extensions occasionally emit benign warnings
  /Download the React DevTools/i,
  // Known FE log markers that use console.error for handled API failures we assert separately
  /❌ Error in handleGenerate/i,
  /❌ Could not find thread_id/i,
  // Chrome emits console.error for any failed network resource; we assert HTTP via apiResponses instead.
  // Common optional 404s: Express /api/surveys when DATABASE_URL unset, version timeline gaps.
  /Failed to load resource: the server responded with a status of 404/i,
];

function summarizeBody(text: string, max = 400): string {
  const trimmed = (text || "").replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export function attachCollectors(page: Page): ConsoleNetworkCollector {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: CapturedApi[] = [];
  const apiResponses: CapturedApi[] = [];

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };
  const onPageError = (err: Error) => {
    pageErrors.push(err.message);
  };
  const onRequestFailed = (req: Request) => {
    failedRequests.push({
      url: req.url(),
      method: req.method(),
      status: 0,
      ok: false,
      bodySummary: req.failure()?.errorText,
    });
  };
  const onResponse = async (res: Response) => {
    const url = res.url();
    if (!url.includes("/api/")) return;
    const entry: CapturedApi = {
      url,
      method: res.request().method(),
      status: res.status(),
      ok: res.ok(),
    };
    if (!res.ok()) {
      try {
        entry.bodySummary = summarizeBody(await res.text());
      } catch {
        /* ignore */
      }
    }
    apiResponses.push(entry);
  };

  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);

  return {
    consoleErrors,
    pageErrors,
    failedRequests,
    apiResponses,
    dispose: () => {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
      page.off("requestfailed", onRequestFailed);
      page.off("response", onResponse);
    },
    assertClean: (opts) => {
      const allowStatus = new Set(opts?.allowStatus ?? [400, 404, 409, 422]);
      const allowConsole = [...DEFAULT_CONSOLE_ALLOWLIST, ...(opts?.allowConsole ?? [])];

      const unexpectedConsole = consoleErrors.filter(
        (m) => !allowConsole.some((re) => re.test(m)),
      );
      if (unexpectedConsole.length) {
        throw new Error(`Unexpected console.error:\n${unexpectedConsole.join("\n")}`);
      }
      if (pageErrors.length) {
        throw new Error(`pageerror:\n${pageErrors.join("\n")}`);
      }

      const unexpectedFailed = failedRequests.filter((r) => {
        // CORS / network hard failures are never allowed
        return true;
      });
      // Soft-filter: ignore favicon / HMR
      const hardFails = unexpectedFailed.filter(
        (r) =>
          !/favicon|vite-hmr|sockjs|hot-update/i.test(r.url) &&
          !r.bodySummary?.includes("net::ERR_ABORTED"),
      );
      if (hardFails.length) {
        throw new Error(
          `Failed network requests:\n${hardFails.map((r) => `${r.method} ${r.url} ${r.bodySummary}`).join("\n")}`,
        );
      }

      const serverErrors = apiResponses.filter((r) => {
        if (r.status < 400) return false;
        if (allowStatus.has(r.status)) return false;
        // Express survey CRUD must stay same-origin; if mis-pointed at FastAPI, /api/surveys 404s.
        // Treat as environment/config signal rather than hard fail when path is surveys CRUD.
        if (r.status === 404 && /\/api\/surveys(\/|$)/.test(r.url)) return false;
        return true;
      });
      if (serverErrors.length) {
        throw new Error(
          `Unexpected API errors:\n${serverErrors
            .map((r) => `${r.status} ${r.method} ${r.url} ${r.bodySummary || ""}`)
            .join("\n")}`,
        );
      }
    },
  };
}

export function assertBackendTarget(url: string) {
  const u = new URL(url);
  const origin = `${u.protocol}//${u.host}`;
  const expectedBackend = new URL(BACKEND_ORIGIN).origin;
  const expectedFrontend = new URL(FRONTEND_ORIGIN).origin;
  const sameOriginPlannerProxy =
    origin === expectedFrontend && u.pathname.startsWith("/api/upsert-survey/");
  if (origin !== expectedBackend && !sameOriginPlannerProxy) {
    throw new Error(
      `Request hit unexpected origin ${origin}; expected ${expectedBackend} or the FE planner proxy ${expectedFrontend}`,
    );
  }
  for (const bad of FORBIDDEN_API_HOSTS) {
    if (u.host === bad || url.includes(bad)) {
      throw new Error(`Request hit forbidden host ${bad}: ${url}`);
    }
  }
}

export async function waitForUpsertSurveyResponse(
  page: Page,
  pathPart: string,
  method = "POST",
  timeoutMs = 300_000,
): Promise<{ response: Response; json: any }> {
  const response = await page.waitForResponse(
    (res) => {
      const url = res.url();
      return (
        url.includes("/api/upsert-survey/") &&
        url.includes(pathPart) &&
        res.request().method() === method &&
        res.status() !== 404
      );
    },
    { timeout: timeoutMs },
  );
  assertBackendTarget(response.url());
  const json = await response.json().catch(() => null);
  return { response, json };
}
