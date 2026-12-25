import type { CompanionIdentity } from "../../contracts";
import type { BringShell } from "./shell";

/** A companion with nothing but a name, or another name for the one that lives here. Undefined: the name was not allowed, and that has been said. */
export async function createNamedIdentity({ api, keys, mounted, say, existingCompanionId }: BringShell, name: string, operation: string): Promise<CompanionIdentity | undefined> {
  const card = { name: name.trim() };
  const draft = await api.createCompanionImport(card, keys.forRequest(`${operation}-import`, card));
  const candidate = draft.draft?.candidates?.find(item => item.field === "displayName" && item.approvable);
  if (!candidate) {
    if (mounted.current) say("家机名称未通过检查，请修改后重试。");
    return;
  }
  return api.approveCompanionImport(draft.id, [candidate.id], existingCompanionId,
    keys.forRequest(`${operation}-approve`, [draft.id, candidate.id]));
}
