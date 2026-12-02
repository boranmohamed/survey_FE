import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Serve static assets from the dist/public directory
  app.use(express.static(distPath));

  // Serve the app at /survey_builder base path
  // This ensures all routes under /survey_builder/* are handled by the React app
  app.use("/survey_builder", express.static(distPath));

  // Fall through to index.html for /survey_builder and all sub-routes
  app.use("/survey_builder", (_req, res) => {
    res.sendFile("index.html", { root: distPath });
  });

  // Also handle root path for backward compatibility (optional)
  // fall through to index.html if the file doesn't exist
  app.use("/{*path}", (_req, res) => {
    res.sendFile("index.html", { root: distPath });
  });
}
