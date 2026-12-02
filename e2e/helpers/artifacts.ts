import fs from "node:fs";
import path from "node:path";

export const ARTIFACT_ROOT =
  process.env.E2E_ARTIFACT_DIR ||
  path.resolve("D:/khawarizmi/qa-reports/manual-headed-e2e/latest");

export function ensureArtifactDir(): string {
  fs.mkdirSync(ARTIFACT_ROOT, { recursive: true });
  fs.mkdirSync(path.join(ARTIFACT_ROOT, "screenshots"), { recursive: true });
  fs.mkdirSync(path.join(ARTIFACT_ROOT, "api"), { recursive: true });
  fs.mkdirSync(path.join(ARTIFACT_ROOT, "logs"), { recursive: true });
  return ARTIFACT_ROOT;
}

export function saveJson(name: string, data: unknown) {
  ensureArtifactDir();
  fs.writeFileSync(path.join(ARTIFACT_ROOT, "api", name), JSON.stringify(data, null, 2), "utf8");
}

export function appendLog(name: string, line: string) {
  ensureArtifactDir();
  fs.appendFileSync(path.join(ARTIFACT_ROOT, "logs", name), `${line}\n`, "utf8");
}

export function writeManifest(data: Record<string, unknown>) {
  ensureArtifactDir();
  fs.writeFileSync(
    path.join(ARTIFACT_ROOT, "run-manifest.json"),
    JSON.stringify(data, null, 2),
    "utf8",
  );
}

export function screenshotPath(fileName: string): string {
  ensureArtifactDir();
  return path.join(ARTIFACT_ROOT, "screenshots", fileName);
}
