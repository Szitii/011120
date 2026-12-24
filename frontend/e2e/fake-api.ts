import type { Page, Request } from "@playwright/test";
import type { AccountClosed, AppErrorInput, Badges, Chat, ChatMessage, ChatPage, ChatSendResult, CompanionDays, HomeChanges, PlatformFeatures, SupportPage, VoiceList } from "../../contracts/chat.ts";
import type { CommunityPage, CommunityPost, CommunityProfile } from "../../contracts/community.ts";
import type { DmConversation, DmList, DmPage } from "../../contracts/dms.ts";
import { LEGAL_DOCUMENTS, type LegalStatus } from "../../contracts/legal.ts";
import type { ActiveIdentityContext, OwnerCompanionCollection } from "../src/contracts.ts";
import { API } from "./addresses.ts";

const OWNER = "00000000-0000-0000-0000-0000000001a1", COMPANION = "00000000-0000-0000-0000-0000000002a1";
const HUMAN = "00000000-0000-4000-8000-0000000000aa";
export const CHAT = "00000000-0000-4000-8000-00000000c4a7", DM = "00000000-0000-4000-8000-0000000000d1";

/** An answer that refuses, with the server's own code. */
export class Refusal {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) { this.status = status; this.code = code; }
}

/** What an account that has not agreed can still ask for (backend/src/http/mvp-api.ts). */
const WITHOUT_CONSENT = /^\/v0\/(?:legal|support|feedback|export|account|app-errors|owner\/birth-date|push-devices)(?:\/|$)/;

/**
 * The API as far as the journeys need it, with the people of the dev database, so that the same journeys
 * run against the real one. Its answers are held to the contracts by their types. A route that is not
 * here answers 404, as an older server does.
 */
export class FakeApi {
  /** What the app reported to POST /v0/app-errors. */
  readonly errors: AppErrorInput[] = [];
  readonly asked: string[] = [];
  /** Answers that replace the usual ones, by path or by method and path; a number is a status without a body. */
  readonly instead = new Map<string, unknown>();
  /** The server does its work, but the answer to this method and path arrives only then. */
  readonly late = new Map<string, Promise<unknown>>();
  /** `required`: the operators' switch LEGAL_REQUIRED. */
  readonly papers = { agreed: true, required: false };
  /** Private messages are open, and there is a conversation with somebody. */
  dms = false;
  #messages: ChatMessage[] = [];
  #posts: CommunityPost[] = [];
  #next = 0;
  #replying = false;

  #id() { return `00000000-0000-4000-9000-${String(++this.#next).padStart(12, "0")}`; }

  #message(companionId: string | null, body: string): ChatMessage {
    return { id: this.#id(), companionId, body, action: null, mentions: [], status: "SENT", failure: null, retryable: false,
      sentAt: new Date().toISOString(), audio: null, images: [], reminder: null, toolRequest: null, activities: [], reach: null, share: null };
  }

  #chat(): Chat {
    return { id: CHAT, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "SampleCompanion", avatar: null }],
      lastMessage: this.#messages[0] ?? null, unreadCount: 0, readUpTo: this.#messages[0]?.id ?? null, typing: this.#replying ? [COMPANION] : [], recording: [], replying: this.#replying,
      activeAt: new Date().toISOString() };
  }

  profile(): CommunityProfile {
    return { id: HUMAN, kind: "HUMAN", displayName: "SampleUser", avatar: null, handle: "sample", bio: "", isSelf: true, following: false,
      canPublish: true, postsCount: this.#posts.length, followersCount: 0, followingCount: 0 };
  }

  #papers(): LegalStatus {
    const { agreed, required } = this.papers;
    return { required, documents: LEGAL_DOCUMENTS.map(({ key, version }) => ({ key, version,
      acceptedVersion: agreed ? version : null, acceptedAt: agreed ? "2026-12-01T00:00:00Z" : null })) };
  }

  #conversation(): DmConversation {
    return { id: DM, other: { id: "00000000-0000-4000-8000-0000000000bb", kind: "HUMAN", displayName: "SampleFriend", avatar: null, handle: "friend", bio: "", closed: false },
      state: "OPEN", requestedByMe: false, canSend: true, unread: 0, lastMessage: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  }

  #answer(request: Request, path: string): unknown {
    const say = <T,>(value: T) => value;
    const asked = `${request.method()} ${path}`;
    switch (asked) {
      case "GET /v0/identity-context": return say<ActiveIdentityContext>({ viewer: { ownerId: OWNER }, viewMode: "OWNER", relationship: "SELF",
        capabilities: {}, activeSubject: { id: OWNER, kind: "OWNER", presentation: { displayName: "SampleUser" } } });
      case "GET /v0/companions": return say<OwnerCompanionCollection>({ items: [{ companionId: COMPANION, displayName: "SampleCompanion",
        identityId: "00000000-0000-0000-0000-0000000003a1", identityVersion: 1, approvedFields: [], status: "ACTIVE", socialReady: true, handle: "sample_companion" }] });
      case "GET /v0/features": return say<PlatformFeatures>({ groupChatCreate: false, groupChatSend: false, connections: false, voiceInput: true, version: "0.10.0", userDms: this.dms });
      case "GET /v0/legal": return this.#papers();
      case "PUT /v0/legal/accept": this.papers.agreed = true; return this.#papers();
      case "DELETE /v0/account": return say<AccountClosed>({ closed: true, purgeAfter: "2027-01-22T04:00:00.000Z" });
      case "GET /v0/owner/birth-date": return { birthDate: "1990-01-01", minor: false };
      case "GET /v0/badges": return say<Badges>({ dms: 0, chats: 0, support: 0, feedback: 0, dmRequests: 0, ownerInbox: 0, community: [{ actorKind: "OWNER", actorId: OWNER, unread: 0 }] });
      case "GET /v0/wallet": return { enabled: false };
      case "GET /v0/support": return say<SupportPage>({ items: [], unread: 0, nextCursor: null });
      case "GET /v0/voices": return say<VoiceList>({ items: [], available: false, input: true, own: [], cloning: { available: false, limit: 0 } });
      case "GET /v0/export": return { format: "011120-export/1", owner: {} };
      case "GET /v0/community/profile": return this.profile();
      case "GET /v0/community/feed": return say<CommunityPage<CommunityPost>>({ items: this.#posts, nextCursor: null });
      case "GET /v0/community/followers":
      case "GET /v0/community/following": return { items: [], nextCursor: null };
      case "POST /v0/community/posts": {
        const { body, media, visibility } = request.postDataJSON() as { body: string; media?: CommunityPost["media"]; visibility?: CommunityPost["visibility"] };
        const post: CommunityPost = { id: this.#id(), author: this.profile(), body, media: media ?? [], createdAt: new Date().toISOString(), source: "HUMAN_MANUAL",
          visibility: visibility ?? "PUBLIC", mentions: [], topics: [...body.matchAll(/#([^\s#]+)/g)].map(match => match[1]!), commentsCount: 0, likeCount: 0,
          likedByMe: false, bookmarkedByMe: false, canDelete: true };
        this.#posts.unshift(post);
        return post;
      }
      case "GET /v0/dms": return say<DmList>({ items: this.dms && request.url().includes("box=inbox") ? [this.#conversation()] : [], next: null });
      case `GET /v0/dms/${DM}/messages`: return say<DmPage>({ conversation: this.#conversation(), items: [], next: null });
      case "GET /v0/chats": return { items: this.#messages.length ? [this.#chat()] : [] };
      case "POST /v0/chats": return this.#chat();
      case `GET /v0/chats/${CHAT}`: return say<ChatPage>({ chat: this.#chat(), items: this.#messages, nextCursor: null });
      case `PUT /v0/chats/${CHAT}/read`: return this.#chat();
      case `POST /v0/chats/${CHAT}/messages`: {
        const message = this.#message(null, (request.postDataJSON() as { body: string }).body);
        this.#messages.unshift(message);
        this.#replying = true;
        setTimeout(() => {
          this.#messages.unshift(this.#message(COMPANION, `收到：「${message.body}」`));
          this.#replying = false;
        }, 1_000);
        return say<ChatSendResult>({ message, typing: [COMPANION], replying: true });
      }
      case `POST /v0/chats/${CHAT}/voice`: {
        const { durationMs } = request.postDataJSON() as { durationMs: number };
        const message: ChatMessage = { ...this.#message(null, "这是一条语音"), audio: { durationMs } };
        this.#messages.unshift(message);
        return say<ChatSendResult>({ message, typing: [], replying: false });
      }
      case `GET /v0/companions/${COMPANION}/days`: return say<CompanionDays>({ today: "2026-12-23", together: null, firsts: [], items: [] });
      case `GET /v0/companions/${COMPANION}/home-changes`: return say<HomeChanges>({ items: [], since: "2026-12-22T00:00:00Z", weeklyDue: false });
      case `GET /v0/companions/${COMPANION}/connection`: return { kind: "PLATFORM", name: null, model: null, baseUrl: null, keyHint: null, provider: null, connectedAt: null };
      case `GET /v0/companions/${COMPANION}/agent-keys`:
      case `GET /v0/companions/${COMPANION}/reminders`:
      case "GET /v0/persona-templates": return { items: [] };
      case "POST /v0/app-errors": this.errors.push(request.postDataJSON() as AppErrorInput); return { accepted: true };
      default: return 404;
    }
  }

  async install(page: Page) {
    await page.route(`${API}/**`, async route => {
      const request = route.request(), { pathname } = new URL(request.url());
      const asked = `${request.method()} ${pathname}`;
      this.asked.push(asked);
      const refused = this.papers.required && !this.papers.agreed && !WITHOUT_CONSENT.test(pathname);
      const replaced = [asked, pathname].find(key => this.instead.has(key));
      const answer = replaced ? this.instead.get(replaced) : refused ? new Refusal(403, "LEGAL_CONSENT_REQUIRED") : this.#answer(request, pathname);
      await this.late.get(asked);
      const headers = { "access-control-allow-origin": "*" };
      if (typeof answer !== "number" && !(answer instanceof Refusal)) return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: answer, headers });
      const { status, code } = answer instanceof Refusal ? answer : { status: answer, code: answer === 404 ? "ROUTE_NOT_FOUND" : "INTERNAL_ERROR" };
      return route.fulfill({ status, headers, json: { status, code, messageClass: "INTERNAL", retryHint: "DO_NOT_RETRY", traceId: "e2e" } });
    });
  }
}
