import type { CommunityProfile } from "../../../contracts/community.ts";
import type { DmConversation, DmMessage } from "../../../contracts/dms.ts";
import { createCommunityClient } from "../community/client.ts";
import type { DmClient } from "../dms/client.ts";

// One in-memory friend per mock session. No account, transport or persistent storage.
export function createSocialPreview() {
  const friend: CommunityProfile = {
    id: "preview-friend", kind: "HUMAN", displayName: "小溪", avatar: null, handle: "", bio: "",
    isSelf: false, following: true, followersCount: 1, followingCount: 1, postsCount: 0, canPublish: true,
  };
  const createdAt = new Date().toISOString();
  const community = createCommunityClient(async <T>(method: string, path: string) => {
    const resource = path.split("?")[0].replace("/v0/community/", "");
    const relation = { actor: friend, following: friend.following, since: createdAt };
    switch (resource) {
      case "profile": return { ...friend, id: "owner-preview-1", displayName: "林昼", isSelf: true,
        following: false, followingCount: Number(friend.following) } as T;
      case "profile/preview-friend": return { ...friend } as T;
      case "following/preview-friend":
        friend.following = method === "PUT";
        friend.followersCount = Number(friend.following);
        return { following: friend.following } as T;
      case "followers": case "following":
        return { items: resource === "followers" || friend.following ? [relation] : [], nextCursor: null } as T;
      case "feed": return { items: [], nextCursor: null } as T;
      default: throw new Error("演示模式暂不支持此操作。");
    }
  });
  const messages: DmMessage[] = [];
  let conversation: DmConversation = {
    id: "preview-thread", other: { ...friend, closed: false }, state: "OPEN", requestedByMe: false,
    canSend: true, unread: 0, lastMessage: null, createdAt, updatedAt: createdAt,
  };
  const dms: DmClient = {
    list: async box => ({ items: box === "inbox" && messages.length ? [conversation] : [], next: null }),
    read: async () => ({ conversation, items: [...messages], next: null }),
    markRead: async () => conversation,
    respond: async () => conversation,
    start: async (input, key) => dms.send(conversation.id, input, key),
    send: async (conversationId, { body, share }, id) => {
      const existing = messages.find(item => item.id === id);
      if (existing) return { conversation, message: existing };
      const message: DmMessage = {
        id, conversationId, senderId: "owner-preview-1", mine: true, sentAt: new Date().toISOString(),
        body: body ?? null, share: share ? { ...share, commentId: share.commentId ?? null,
          available: false, author: null, excerpt: null, firstImage: null } : null,
      };
      messages.unshift(message);
      conversation = { ...conversation, lastMessage: message, updatedAt: message.sentAt };
      return { conversation, message };
    },
  };
  return { friend, community, dms };
}
