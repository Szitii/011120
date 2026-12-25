import { ApiProblemError } from "../api/errors.ts";
import type { OwnerCompanionCollection } from "../contracts.ts";
import type { NewConnection } from "../state/navigation.ts";

/** Deletes a companion. Returns the server's list if that had to be asked whether TA is gone. */
export async function deleteCompanion(companionId: string, remove: (id: string) => Promise<{ deleted: true }>,
  list: () => Promise<OwnerCompanionCollection>): Promise<OwnerCompanionCollection | undefined> {
  try {
    const result = await remove(companionId);
    if (result.deleted !== true) throw new Error("Companion removal was not confirmed.");
    return undefined;
  } catch (error) {
    if (!(error instanceof ApiProblemError) || error.status !== 404) throw error;
    // A prior delete can succeed even when its response was lost. Confirm absence under this owner.
    const answer = await list();
    if (answer.items.some(item => item.companionId === companionId)) throw error;
    return answer;
  }
}

/** What is said once a companion is saved. `publicName`: the one on TA's community page, which does not follow. */
export function savedWords(name: string, { existing, connection, publicName }: {
  existing: boolean;
  connection?: NewConnection;
  publicName?: string;
}): string[] {
  const saved = existing ? `已更新「${name}」`
    : connection === "local-agent" || connection === "community" ? `已保存「${name}」，可继续接入` : `已保存「${name}」`;
  return publicName !== undefined && publicName !== name ? [saved, "社区主页上的名字没有跟着变，可以在「社区公开设置」里改"] : [saved];
}
