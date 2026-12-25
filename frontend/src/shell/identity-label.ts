import type { ActiveIdentityContext } from "../contracts";

export function identityLabel(identity?: ActiveIdentityContext, ownerNickname?: string): string {
  const subject = identity?.activeSubject;
  const name = subject?.presentation.displayName.trim();
  if (subject?.kind === "OWNER") return ownerNickname?.trim() || (name !== "Owner" && name) || "账号";
  return name || (subject ? "家机" : "账号");
}
