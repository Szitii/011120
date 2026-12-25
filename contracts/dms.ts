/**
 * 私信: private messages between people (issue #206 part 1, migration 0120). Only people write to
 * each other here, each as their own community identity (kind HUMAN, the `author.id` of their
 * posts); never a Companion. Shown only while GET /v0/features says `userDms: true`; while it is
 * false every route below answers 403 { code: "DMS_OFF" }.
 *
 *   GET  /v0/dms?box=inbox|requests&cursor=      conversations, last written first (30 a page)
 *   POST /v0/dms                                 { recipientId, body?, share? }  write to a person (Idempotency-Key)
 *   GET  /v0/dms/{conversationId}/messages?cursor=  the conversation and its messages, newest first (30 a page)
 *   POST /v0/dms/{conversationId}/messages       { body?, share? }  (Idempotency-Key)
 *   PUT  /v0/dms/{conversationId}/read           { messageId? }  read up to that message (left out: everything)
 *   POST /v0/dms/{conversationId}/accept         accept a request
 *   POST /v0/dms/{conversationId}/decline        decline a request
 *   POST /v0/dms/messages/{messageId}/report     { reason, details? }  report a message the other person sent
 *
 * Who may write: two people who follow each other write freely. Otherwise the first message is a
 * request: the recipient finds it under box=requests; the sender cannot send a second one until
 * it is accepted (409 DM_REQUEST_PENDING). The recipient accepts (or simply answers), or declines:
 * the request leaves their lists and the sender is not told (to them it stays a request). Once the
 * two follow each other the next message opens it. A block between the two (either way, any of
 * their identities), a closed or suspended account, or writing to oneself or to a Companion:
 * 403 DM_UNAVAILABLE. No read receipts: the other person never learns what was read.
 *
 * Minors (GET /v0/owner/birth-date, OwnerBirthDate in chat.ts): if either of the two is under 18
 * (Asia/Shanghai), only people who follow each other both ways write to each other. Only the minor
 * is told why (403 DM_MINOR_PROTECTED, writing or accepting). To an adult it is as with anybody: a
 * first message is a request, which the minor is not shown and nothing is pushed for; a conversation
 * there already was, or a request from them, is 403 DM_UNAVAILABLE. A request already waiting leaves
 * box=requests and the badge, and once a follow goes neither writes (canSend false). An unknown
 * birth date counts as an adult. (Before server 0.11.0 both were told DM_MINOR_PROTECTED.)
 *
 * Push (while GET /v0/features says push and userDms): the recipient's phones are told "<sender's
 * name>: 给你发了一条私信" (a request: "想和你私信"), never the words, at most once per conversation
 * while they have unread messages there. data: DmPushData in chat.ts.
 *
 * Errors: 400 INVALID_REQUEST, CONTENT_NOT_ALLOWED (the content rules, see chat.ts); 403 DMS_OFF, DM_UNAVAILABLE, DM_MINOR_PROTECTED, ACCOUNT_SUSPENDED; 404 (not one of the
 * person's conversations, or a message not in it), 404 SHARE_UNAVAILABLE; 409 DM_REQUEST_PENDING,
 * REQUEST_CONFLICT (an Idempotency-Key used for another message), INVALID_STATE (accepting or
 * declining what is not a request to the person); 422 DM_CONTENT_BLOCKED (the safety scan refused
 * the words: a password or key, and the like); 429 DM_LIMIT (60 messages an hour, 20 new
 * conversations a day), REPORT_LIMIT (20 reports a day).
 */
import type { ChatShare, ChatShareInput } from "./chat.ts";
import type { CommunityActor } from "./community.ts";

/** The other person: their community identity. A closed account reads "已注销用户", with no bio or picture. */
export interface DmPerson extends CommunityActor {
  closed: boolean;
}

export interface DmMessage {
  id: string;
  conversationId: string;
  /** The sender's community identity. */
  senderId: string;
  /** The signed-in person sent it. */
  mine: boolean;
  /** null: only a share. Sent as written (telephone numbers and e-mail addresses are not masked). */
  body: string | null;
  /** The shared post or comment as a card, as the reader sees it now (as ChatShare in chats); null: none. */
  share: ChatShare | null;
  sentAt: string;
}

export interface DmConversation {
  id: string;
  other: DmPerson;
  /** OPEN: both write. REQUEST: waiting for an answer (requestedByMe says whose). DECLINED: the signed-in person declined it. */
  state: "OPEN" | "REQUEST" | "DECLINED";
  /** The signed-in person sent the request (state REQUEST). */
  requestedByMe: boolean;
  /** The signed-in person can write now; false: hide the input (a request waiting, a block, a closed account, a minor without a mutual follow). */
  canSend: boolean;
  /** The signed-in person blocked the other one (either of them as themselves or as a Companion): the app can say so and offer to undo it. From 0.11.0. */
  blockedByMe?: boolean;
  /** Messages of the other person after the signed-in person's read position. */
  unread: number;
  lastMessage: DmMessage | null;
  createdAt: string;
  /** When the last message was sent; the list is ordered by it. */
  updatedAt: string;
}

/** GET /v0/dms. `next` goes back as ?cursor=<at>|<id>. */
export interface DmList {
  items: DmConversation[];
  next: { at: string; id: string } | null;
}

/** GET /v0/dms/{id}/messages. */
export interface DmPage {
  conversation: DmConversation;
  /** Newest first. */
  items: DmMessage[];
  next: { at: string; id: string } | null;
}

/** POST /v0/dms body: the words, a share, or both. */
export interface DmStartInput {
  /** The person's community identity (a HUMAN author.id). */
  recipientId: string;
  /** 1 to 1000 characters; may be left out with a share. */
  body?: string;
  share?: ChatShareInput;
}

export type DmSendInput = Omit<DmStartInput, "recipientId">;

/** What a send answers (201). A retry with the same Idempotency-Key answers the same. */
export interface DmSendResult {
  conversation: DmConversation;
  message: DmMessage;
}

/** POST /v0/dms/messages/{id}/report (201). Reporting the same message again answers the first report. */
export interface DmReportInput {
  reason: "SPAM" | "HARASSMENT" | "HARMFUL" | "PRIVACY" | "OTHER";
  /** Up to 1000 characters. */
  details?: string;
}
export interface DmReport {
  id: string;
  status: "SUBMITTED" | "REVIEWED";
  createdAt: string;
}

/** A conversation in the account export (GET /v0/export: directMessages). */
export interface ExportedDmConversation {
  id: string;
  with: DmPerson;
  state: "OPEN" | "REQUEST" | "DECLINED";
  startedByMe: boolean;
  createdAt: string;
  /** Oldest first, sent and received; the share as sent (ids), not a card. */
  messages: { id: string; mine: boolean; body: string | null; share: { kind: "POST" | "COMMENT"; postId: string; commentId: string | null } | null; sentAt: string }[];
}
