import type { Chat, ChatMember } from "../../../contracts/chat.ts";
import type { ActiveIdentityContext, OwnerCompanionSummary } from "../contracts.ts";

type AuthorProfile = Pick<ChatMember, "displayName" | "avatar">;
type DraftCompanion = Pick<OwnerCompanionSummary, "companionId" | "identityId" | "socialTwinId" | "displayName" | "avatar">;
type KnownAuthor = AuthorProfile & { id: string };

const text = (value: unknown) => typeof value === "string" ? value.trim() || undefined : undefined;
const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? value as Record<string, unknown> : {};
const systemUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function indexDraftAuthors(
  companions: readonly DraftCompanion[],
  chats: readonly Pick<Chat, "members">[] = [],
  subject?: ActiveIdentityContext["activeSubject"],
): ReadonlyMap<string, KnownAuthor> {
  const authors = new Map<string, KnownAuthor>();
  for (const chat of chats) {
    for (const member of chat.members) {
      const previous = authors.get(member.companionId);
      authors.set(member.companionId, {
        id: member.companionId,
        displayName: previous?.displayName || member.displayName,
        avatar: previous?.avatar || member.avatar,
      });
    }
  }
  for (const companion of companions) {
    const previous = authors.get(companion.companionId);
    const profile = {
      id: companion.companionId,
      displayName: text(companion.displayName) ?? previous?.displayName ?? "",
      avatar: text(companion.avatar) ?? previous?.avatar,
    };
    for (const id of [companion.companionId, companion.identityId, companion.socialTwinId]) {
      if (id) authors.set(id, profile);
    }
  }
  if (subject && subject.kind !== "OWNER") {
    const previous = authors.get(subject.id);
    authors.set(subject.id, {
      id: previous?.id ?? subject.id,
      displayName: text(subject.presentation.displayName) ?? previous?.displayName ?? "",
      avatar: text(subject.presentation.avatar) ?? previous?.avatar,
    });
  }
  return authors;
}

export function resolveDraftAuthor(
  draft: unknown,
  authors: ReadonlyMap<string, KnownAuthor>,
  draftBoxId?: string,
): { name: string; avatar?: string; entityId?: string } {
  const data = fields(draft);
  const embedded = [data.author, data.companion, data.agent].map(fields);
  const ids = [
    ...embedded.flatMap(profile => [profile.id, profile.companionId, profile.agentId]),
    data.authorId, data.companionId, data.agentId,
  ].flatMap(value => {
    const id = text(value);
    return id ? [id] : [];
  });
  // Older responses omit attribution. Their list is already scoped to a single housemate.
  const candidates = ids.length ? ids : draftBoxId ? [draftBoxId] : [];
  const known = candidates.map(id => authors.get(id)).find(profile => profile !== undefined);
  const hiddenIds = [...candidates, known?.id, draftBoxId].filter(id => id !== undefined).map(id => id.toLowerCase());
  const name = [
    ...embedded.flatMap(profile => [profile.displayName, profile.nickname, profile.name]),
    data.authorName, data.companionName, data.agentName, known?.displayName,
  ].map(text).find(value => value && !systemUuid.test(value) && !hiddenIds.includes(value.toLowerCase()));
  const avatar = [
    ...embedded.flatMap(profile => [profile.avatar, profile.avatarUrl]),
    data.authorAvatar, data.companionAvatar, data.agentAvatar, known?.avatar,
  ].map(text).find(value => value !== undefined);
  return {
    name: name ?? "家机",
    avatar,
    entityId: name || avatar ? known?.id ?? candidates[0] : undefined,
  };
}
