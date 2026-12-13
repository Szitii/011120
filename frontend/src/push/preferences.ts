import type { PushPreferences } from "../../../contracts/chat.ts";

export const legacyKey = "companion:notification-preferences:v1";
export function preferenceKey(ownerId: string) {
  return legacyKey + ":" + encodeURIComponent(ownerId);
}

export function decodePreferences(raw: string | null): PushPreferences {
  const saved = raw === null ? {} : JSON.parse(raw);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("Invalid preferences");
  function flag(key: keyof PushPreferences) {
    if (saved[key] === undefined) return true;
    if (typeof saved[key] !== "boolean") throw new Error("Invalid notification category");
    return saved[key] as boolean;
  }
  return { messages: flag("messages"), communityInteractions: flag("communityInteractions"), companionActivity: flag("companionActivity") };
}
