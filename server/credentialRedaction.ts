const credentialName = /(?:^|_)(?:API_KEY|PASSWORD|SECRET|TOKEN|AUTHORIZATION|COOKIE)(?:$|_)/i;
const credentialPattern = /\b(?:sk-[\w-]{16,}|AIza[\w-]{25,}|Bearer\s+[\w.~+/-]{8,}={0,2})/gi;

export function redactCredentials(message: string): string {
  const values = Object.entries(process.env)
    .filter(([name, value]) => credentialName.test(name) && value)
    .map(([, value]) => value!)
    .sort((first, second) => second.length - first.length);
  const safe = message.replace(credentialPattern, "[REDACTED]");
  return values.reduce((text, value) => text.split(value).join("[REDACTED]"), safe);
}

export function redactErrorBody(value: unknown): unknown {
  if (typeof value === "string") return redactCredentials(value);
  if (Array.isArray(value)) return value.map(redactErrorBody);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      redactCredentials(key), credentialName.test(key) ? "[REDACTED]" : redactErrorBody(item),
    ]));
  }
  return value;
}
