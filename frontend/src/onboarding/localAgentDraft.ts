import AsyncStorage from "@react-native-async-storage/async-storage";

export type LocalAgentDraft = { companionId: string } | { name: string; importKey: string; approvalKey: string };

export function localAgentDraftKey(ownerId: string) {
  return `companion:local-agent-draft:v1:${ownerId}`;
}

export async function readLocalAgentDraft(ownerId: string): Promise<LocalAgentDraft | undefined> {
  const raw = await AsyncStorage.getItem(localAgentDraftKey(ownerId));
  if (!raw) return;
  const draft = JSON.parse(raw);
  if (typeof draft?.companionId === "string") return { companionId: draft.companionId };
  if (typeof draft?.name === "string" && typeof draft.importKey === "string" && typeof draft.approvalKey === "string") return draft;
}

export function saveLocalAgentDraft(ownerId: string, draft: LocalAgentDraft) {
  return AsyncStorage.setItem(localAgentDraftKey(ownerId), JSON.stringify(draft));
}

export function clearLocalAgentDraft(ownerId: string) {
  return AsyncStorage.removeItem(localAgentDraftKey(ownerId));
}
