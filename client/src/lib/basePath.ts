export const BASE_PATH = "/survey_builder";

export function withBasePath(path: string): string {
  if (path.startsWith(BASE_PATH)) {
    return path;
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${BASE_PATH}${normalizedPath}`;
}

export function withoutBasePath(path: string): string {
  if (path.startsWith(BASE_PATH)) {
    return path.slice(BASE_PATH.length) || "/";
  }
  return path;
}
