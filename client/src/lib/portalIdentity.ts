export type PortalIdentity = { srv_id: number; user_id: number };
const KEY = "survey_builder_portal_identity_v1";

function validId(value: unknown): number | null {
  if (!/^[1-9][0-9]*$/.test(String(value ?? ""))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

// Capture before routing removes the portal query parameters. Never invent production IDs.
export function portalIdentity(): PortalIdentity | null {
  if (typeof window === "undefined") return null;
  const query = new URLSearchParams(window.location.search);
  const srvId = validId(query.get("srv_id"));
  const userId = validId(query.get("user_id"));
  if (query.has("srv_id") || query.has("user_id")) {
    sessionStorage.removeItem(KEY);
    if (srvId === null || userId === null) return null;
    const identity = { srv_id: srvId, user_id: userId };
    sessionStorage.setItem(KEY, JSON.stringify(identity));
    return identity;
  }
  const raw = sessionStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw);
    const srv_id = validId(stored.srv_id);
    const user_id = validId(stored.user_id);
    return srv_id !== null && user_id !== null ? { srv_id, user_id } : null;
  } catch {
    return null;
  }
}
