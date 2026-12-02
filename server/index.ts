// Load environment variables from .env file FIRST
// This must happen before any other imports that might use process.env
import "dotenv/config";
import { redactCredentials, redactErrorBody } from "./credentialRedaction";
import { config } from "dotenv";
import { dirname, resolve } from "path";

// Resolve from the launched entry point in both source (server/index.ts) and
// bundled (dist/index.cjs) modes. The production bundle is CommonJS, where
// import.meta.url is unavailable.
const entryPath = resolve(process.argv[1] || process.cwd());
const envPath = resolve(dirname(entryPath), "..", ".env");

// Explicitly load .env file to ensure it's loaded from the correct path
// (dotenv/config already loaded it, but this ensures the path is correct)
const envResult = config({ path: envPath, override: false });

if (envResult.error) {
  console.warn("⚠️  Could not load .env file:", envResult.error.message);
} else {
  const keyCount = Object.keys(envResult.parsed || {}).length;
  if (keyCount > 0) {
    console.log(`✅ Loaded ${keyCount} environment variable(s) from .env file`);
  }
  if (process.env.OPENAI_API_KEY || process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    console.log("✅ OpenAI API key detected");
  }
}

import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { networkInterfaces } from "os";

const app = express();
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

// CORS middleware - allow same-origin, private networks, and configurable extra origins.
// Set CORS_ALLOWED_ORIGINS env var to a comma-separated list of allowed origins for deployment
// e.g. CORS_ALLOWED_ORIGINS=https://survey.company.com,https://admin.company.com
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    // Built-in patterns: localhost, private network IPs (http + https)
    const builtInPatterns = [
      /^https?:\/\/localhost(:\d+)?$/,
      /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
      /^https?:\/\/192\.168\.\d+\.\d+(:\d+)?$/,
      /^https?:\/\/10\.\d+\.\d+\.\d+(:\d+)?$/,
      /^https?:\/\/172\.(1[6-9]|2[0-9]|3[0-1])\.\d+\.\d+(:\d+)?$/,
    ];

    // Extra origins from env var (comma-separated, e.g. "https://survey.company.com")
    const extraOrigins = (process.env.CORS_ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const isAllowed =
      builtInPatterns.some((pattern) => pattern.test(origin)) ||
      extraOrigins.includes(origin);

    if (isAllowed) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    }
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  
  // Handle preflight requests
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  
  next();
});

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

/**
 * Get the local IP address for network access.
 * Returns the first non-internal IPv4 address found.
 */
function getLocalIPAddress(): string {
  const interfaces = networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const nets = interfaces[name];
    if (!nets) continue;
    
    for (const net of nets) {
      // Skip internal (loopback) and non-IPv4 addresses
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  // Fallback to localhost if no network IP found
  return "localhost";
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    const body = res.statusCode >= 400 ? redactErrorBody(bodyJson) : bodyJson;
    return originalResJson.apply(res, [body, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      log(redactCredentials(`${req.method} ${path} ${res.statusCode} in ${duration}ms`));
    }
  });

  next();
});

(async () => {
  await registerRoutes(httpServer, app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = redactCredentials(err.message || "Internal Server Error");

    console.error("Internal Server Error", { status });

    if (res.headersSent) {
      return next(new Error(message));
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  // Listen on 0.0.0.0 to allow network access (not just localhost)
  // This makes the server accessible from other devices on the same network
  const host = process.env.HOST || "0.0.0.0";
  httpServer.listen(
    port,
    host,
    () => {
      log(`serving on http://localhost:${port}`);
      log(`Network access: http://${getLocalIPAddress()}:${port}`);
      log(`Share this URL with others on your network`);
    },
  );
})();
