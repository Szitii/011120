import { createDmClient, type DmClient } from "../dms/client.ts";
import type { AccountStanding, AiChatImportInput, Covenant, LetterImportInput } from "../../../contracts/chat.ts";
import type { LegalAcceptInput, LegalStatus } from "../../../contracts/legal.ts";
import { chatImageMime, MAX_CHAT_IMAGE_BYTES } from "../chat/chat-images.ts";
import type { ActorContext } from "../../../contracts/community.ts";
import { requestTimeoutMs, RequestTimeoutError, UnreachableError, withRequestDeadline } from "../state/request-deadline.ts";
import { InvalidIdentityContextError, validateIdentityContext } from "./identity-context.ts";
import type { SessionTokenSource } from "../auth/account-session.ts";
import type {
  ActiveIdentityContext,
  ChatLogSpeakersResult,
  ClientApi,
  CompanionIdentity,
  CompanionProfile,
  ControlsPatch,
  ControlsResource,
  IdentityKind,
  ImportReview,
  LifeContinuityCollection,
  LifeEventInboxCollection,
  LifeEventInboxItem,
  OwnerCompanionCollection,
  ProjectionResult,
  WorldCollection,
} from "../contracts.ts";
import { createCommunityClient, InvalidCommunityPayloadError, type CommunityClient } from "../community/client.ts";
import { avatarImageType, avatarObjectPath, MAX_AVATAR_BYTES } from "../components/avatar-upload.ts";
import { createChatClient, type AudioClip, type ChatClient } from "../chat/client.ts";
import { fetchWithConnectionStatus } from "../state/connection-status.ts";
import { holdPolling } from "../state/polling.ts";

import { createDiaryClient, type DiaryClient } from "../diary/client.ts";

export class ApiProblemError extends Error {
  readonly status: number;
  readonly code: string;
  readonly messageClass: string;
  readonly retryHint: string;
  readonly traceId: string;
  readonly field?: string;
  readonly reason?: string;
  /** From `retry-after`: how long the server asks to wait. */
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    code: string,
    messageClass: string,
    retryHint: string,
    traceId: string,
    field?: string,
    reason?: string,
    retryAfterMs?: number,
  ) {
    super(code);
    this.name = "ApiProblemError";
    this.status = status;
    this.code = code;
    this.messageClass = messageClass;
    this.retryHint = retryHint;
    this.traceId = traceId;
    this.field = field;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

type RealApiConfig = {
  baseUrl: string;
  supabaseUrl?: string;
  publishableKey?: string;
  onCovenantRequired?: () => void;
  onLegalRequired?: () => void;
} & ({ bearerToken: string } | { session: SessionTokenSource });

function encodeStoragePath(path: string): string {
  return path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

const FILE_TIMEOUT_MS = 120_000;
const MAX_POLL_HOLD_MS = 300_000;

// Seconds or an HTTP date. A browser hides the header unless the server exposes it: undefined then.
function retryAfterMs(header: string | null): number | undefined {
  if (!header?.trim()) return undefined;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

export function isRateLimited(error: unknown): error is ApiProblemError {
  return error instanceof ApiProblemError && error.code === "RATE_LIMITED";
}

export function createCommandKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

export class RealApiAdapter implements ClientApi {
  private readonly config: RealApiConfig;
  private accountRefusal?: AccountRefusalListener;
  private readonly ownProfiles = new Map<string, Promise<unknown>>();

  /** Told once when a request is refused because of the account itself. Only an established identity should escalate that beyond the request. */
  watchAccountRefusal(listener: AccountRefusalListener) {
    this.accountRefusal = listener;
    return () => {
      if (this.accountRefusal === listener) this.accountRefusal = undefined;
    };
  }

  readonly community: CommunityClient;
  readonly chat: ChatClient;
  readonly diary: DiaryClient;
  readonly dms: DmClient;

  constructor(config: RealApiConfig) {
    this.config = config;
    this.dms = createDmClient((method, path, body, key) => method === "GET"
      ? this.get(path) : this.send(method, path, body, key ? { "Idempotency-Key": key } : {}));
    this.diary = createDiaryClient((method, path, body) => method === "GET"
      ? this.get(path) : this.send(method, path, body));
    const media = this.config.supabaseUrl && this.config.publishableKey ? {
      uploadPostMedia: (path: string, bytes: ArrayBuffer, contentType: string, localUri?: string) =>
        this.uploadStorageObject(path, bytes, contentType, localUri),
      deletePostMedia: (path: string) => this.deleteStorageObject(path),
      postMediaSource: (path: string) => this.storageMediaSource(path),
      readAvatar: (path: string, signal: AbortSignal) => this.readAvatar(path, signal),
    } : undefined;
    this.community = createCommunityClient((method, path, body, key, signal) => method === "GET"
      ? path.startsWith("/v0/community/profile?") ? this.ownProfile(path) : this.get(path, !signal, signal)
      : this.send(method, path, body, key ? { "Idempotency-Key": key } : {}), media);
    this.chat = createChatClient((method, path, body, key) => method === "GET"
      ? this.get(path)
      : this.send(method, path, body, key ? { "Idempotency-Key": key } : {}), path => this.getAudio(path),
      media && "session" in config ? {
        upload: async (path, bytes, mime) => {
          if (chatImageMime(path) !== mime || !bytes.byteLength || bytes.byteLength > MAX_CHAT_IMAGE_BYTES) {
            throw new Error("Invalid chat image upload.");
          }
          await this.uploadStorageObject(path, bytes, mime);
        },
        remove: async path => {
          if (!chatImageMime(path)) throw new Error("Invalid chat image path.");
          await this.storageRequest("DELETE", "", {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prefixes: [path] }),
          });
        },
        read: async (path, signal) => {
          const mime = chatImageMime(path);
          if (!mime) throw new Error("Invalid chat image path.");
          const blob = await this.storageRequest("GET", path, { signal }, response => {
            if (response.headers.get("content-type")?.split(";")[0]?.trim() !== mime
                || Number(response.headers.get("content-length")) > MAX_CHAT_IMAGE_BYTES) {
              throw new Error("Invalid chat image.");
            }
            return response.blob();
          });
          if (signal.aborted || ("session" in config && config.session.signal.aborted)
              || !blob.size || blob.size > MAX_CHAT_IMAGE_BYTES) throw new Error("Chat image unavailable.");
          return blob;
        },
      } : undefined);
  }

  async identityContext(input?: { kind: IdentityKind; id: string }): Promise<ActiveIdentityContext> {
    const query = input ? `?activeSubjectKind=${encodeURIComponent(input.kind)}&activeSubjectId=${encodeURIComponent(input.id)}` : "";
    return validateIdentityContext(await this.get<unknown>(`/v0/identity-context${query}`, true), input);
  }

  exportAccount(): Promise<string> {
    return this.request("GET", "/v0/export", undefined, {}, async response => {
      if (!response.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
        throw new Error("Unexpected export response.");
      }
      return response.text();
    });
  }

  accountStanding(): Promise<AccountStanding> { return this.get("/v0/account/standing", true); }

  getCovenant(): Promise<Covenant> { return this.get("/v0/covenant"); }
  acceptCovenant(version: number): Promise<Covenant> { return this.send("PUT", "/v0/covenant/accept", { version }); }

  getLegal(): Promise<LegalStatus> { return this.get("/v0/legal", true); }
  acceptLegal(documents: LegalAcceptInput["documents"]): Promise<LegalStatus> { return this.send("PUT", "/v0/legal/accept", { documents }); }

  ownerCompanions(): Promise<OwnerCompanionCollection> { return this.get("/v0/companions"); }
  worldItems(): Promise<WorldCollection> { return this.get("/v0/world-items?limit=20"); }
  lifeContinuity(viewer?: { kind: IdentityKind; id: string }): Promise<LifeContinuityCollection> {
    const subject = viewer
      ? `&activeSubjectKind=${encodeURIComponent(viewer.kind)}&activeSubjectId=${encodeURIComponent(viewer.id)}`
      : "&activeSubjectKind=OWNER";
    return this.get(`/v0/life-continuity?limit=30${subject}`);
  }
  companionProfile(id: string, viewer?: { kind: IdentityKind; id: string }): Promise<CompanionProfile> {
    const query = viewer
      ? `?activeSubjectKind=${encodeURIComponent(viewer.kind)}&activeSubjectId=${encodeURIComponent(viewer.id)}`
      : "?activeSubjectKind=OWNER";
    return this.get(`/v0/companions/${encodeURIComponent(id)}/profile${query}`);
  }
  lifeEventInbox(cursor?: NonNullable<LifeEventInboxCollection["nextCursor"]>): Promise<LifeEventInboxCollection> {
    const query = new URLSearchParams({ limit: "20" });
    if (cursor) {
      query.set("beforeCreatedAt", cursor.beforeCreatedAt);
      query.set("beforeId", cursor.beforeId);
    }
    return this.get(`/v0/life-event-inbox?${query}`);
  }
  acknowledgeLifeEvent(itemId: string): Promise<LifeEventInboxItem> {
    return this.send("PUT", `/v0/life-event-inbox/${encodeURIComponent(itemId)}/read`);
  }
  readLifeEventInbox(before: string): Promise<{ read: number }> {
    return this.send("PUT", "/v0/life-event-inbox/read", { before });
  }
  listPersonaTemplates() { return this.get<import("../../../contracts/chat.ts").PersonaTemplateList>("/v0/persona-templates"); }

  getCompanionImport(id: string): Promise<ImportReview> {
    return this.get(`/v0/companion-imports/${encodeURIComponent(id)}`);
  }
  createCompanionImport(payload: Record<string, unknown>, idempotencyKey?: string): Promise<ImportReview> {
    return this.send("POST", "/v0/companion-imports", payload, { "Idempotency-Key": idempotencyKey ?? createCommandKey("import") });
  }
  inspectChatLogSpeakers(text: string): Promise<ChatLogSpeakersResult> {
    return this.send("POST", "/v0/chat-logs/speakers", { text });
  }
  createChatLogImport(
    input: { text: string; speaker: string; name?: string; consent?: true },
    idempotencyKey?: string,
  ): Promise<ImportReview> {
    return this.send(
      "POST",
      "/v0/companion-imports/chat-log",
      { text: input.text, speaker: input.speaker, ...(input.name ? { name: input.name } : {}), ...(input.consent ? { consent: true } : {}) },
      { "Idempotency-Key": idempotencyKey ?? createCommandKey("chat-log-import") },
    );
  }
  letterRequest(): Promise<{ text: string }> {
    return this.get("/v0/companion-imports/letter-request");
  }
  createLetterImport(input: LetterImportInput, idempotencyKey?: string): Promise<ImportReview> {
    return this.send("POST", "/v0/companion-imports/letter", input, { "Idempotency-Key": idempotencyKey ?? createCommandKey("letter-import") });
  }
  createAiChatImport(input: AiChatImportInput, idempotencyKey?: string): Promise<ImportReview> {
    return this.send("POST", "/v0/companion-imports/ai-chat", input, { "Idempotency-Key": idempotencyKey ?? createCommandKey("ai-chat-import") });
  }
  approveCompanionImport(importId: string, approvedCandidateIds: string[], companionId?: string, idempotencyKey?: string): Promise<CompanionIdentity> {
    return this.send(
      "POST",
      `/v0/companion-imports/${encodeURIComponent(importId)}/approve`,
      { approvedCandidateIds, ...(companionId ? { companionId } : {}) },
      { "Idempotency-Key": idempotencyKey ?? createCommandKey("approve") },
    );
  }
  projectSocialPersona(
    companionId: string,
    input: Parameters<ClientApi["projectSocialPersona"]>[1],
    idempotencyKey?: string,
  ): Promise<ProjectionResult> {
    return this.send(
      "PUT",
      `/v0/companions/${encodeURIComponent(companionId)}/social-persona`,
      input,
      { "Idempotency-Key": idempotencyKey ?? createCommandKey("social-persona") },
    );
  }

  controls(companionId: string): Promise<ControlsResource> {
    return this.get(`/v0/controls?companionId=${encodeURIComponent(companionId)}`);
  }
  updateControls(companionId: string, revision: number, patch: ControlsPatch, idempotencyKey?: string): Promise<ControlsResource> {
    return this.send(
      "PATCH",
      `/v0/controls?companionId=${encodeURIComponent(companionId)}`,
      patch,
      { "If-Match": String(revision), "Idempotency-Key": idempotencyKey ?? createCommandKey("controls") },
    );
  }

  private get<T>(path: string, startupRead = false, requestSignal?: AbortSignal): Promise<T> {
    if (!startupRead || requestSignal) return this.request("GET", path, undefined, {}, undefined, requestSignal);
    const sessionSignal = "session" in this.config ? this.config.session.signal : undefined;
    return withRequestDeadline(signal => this.request("GET", path, undefined, {}, undefined, undefined, signal), undefined, sessionSignal);
  }

  private send<T>(
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    this.ownProfiles.clear();
    return this.request<T>(method, path, body, extraHeaders).finally(() => this.ownProfiles.clear());
  }

  /** Several pages ask for the viewer's own profile at the same moment. One answer serves them, unless something was changed since it was asked for. */
  private ownProfile<T>(path: string): Promise<T> {
    const asked = this.ownProfiles.get(path) as Promise<T> | undefined;
    if (asked) return asked;
    const answer: Promise<T> = this.get<T>(path, true).finally(() => {
      if (this.ownProfiles.get(path) === answer) this.ownProfiles.delete(path);
    });
    this.ownProfiles.set(path, answer);
    return answer;
  }

  private getAudio(path: string): Promise<AudioClip> {
    return this.request("GET", path, undefined, { Accept: "audio/*" }, async response => {
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim();
      const maxBytes = 2 * 1024 * 1024;
      if ((mime !== "audio/mpeg" && mime !== "audio/wav" && mime !== "audio/mp4" && mime !== "audio/aac" && mime !== "audio/ogg") || Number(response.headers.get("content-length")) > maxBytes) {
        throw new Error("Unexpected audio response.");
      }
      const bytes = await response.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > maxBytes) throw new Error("Invalid audio length.");
      return { bytes, mime };
    });
  }

  private async storageMediaSource(path: string): Promise<{ uri: string; headers: Record<string, string> } | undefined> {
    if (!this.config.supabaseUrl || !this.config.publishableKey) return undefined;
    const token = await this.getAccessToken();
    return {
      uri: `${this.config.supabaseUrl.replace(/\/$/, "")}/storage/v1/object/authenticated/media/${encodeStoragePath(path)}`,
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: this.config.publishableKey,
      },
    };
  }

  private async uploadStorageObject(path: string, bytes: ArrayBuffer, contentType: string, localUri?: string): Promise<void> {
    if (localUri && typeof navigator !== "undefined" && navigator.product === "ReactNative") {
      const { supabaseUrl, publishableKey } = this.config;
      if (!supabaseUrl || !publishableKey) throw new Error("存储服务配置不可用。");
      const session = "session" in this.config ? this.config.session : undefined;
      if (session?.signal.aborted) throw new Error("上传已取消。");
      const url = `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/media/${encodeStoragePath(path)}`;
      const fs = await import("expo-file-system/legacy");
      const sendNative = (token: string) => withRequestDeadline(async signal => {
        const upload = fs.createUploadTask(url, localUri, {
          httpMethod: "POST",
          uploadType: fs.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: publishableKey,
            "Content-Type": contentType,
          },
        });
        signal.addEventListener("abort", () => { void upload.cancelAsync().catch(() => undefined); }, { once: true });
        const response = await upload.uploadAsync();
        if (!response) throw new Error("上传已取消。");
        return response;
      }, FILE_TIMEOUT_MS, session?.signal);
      let token = await this.getAccessToken();
      let res = await sendNative(token);
      if (session && res.status === 401) {
        token = await session.refreshToken(token);
        res = await sendNative(token);
        if (res.status === 401) session.rejectToken(token);
      }
      if (res.status < 200 || res.status >= 300) {
        let code = "STORAGE_ERROR";
        try {
          const parsed = res.body ? JSON.parse(res.body) as Record<string, unknown> : undefined;
          if (parsed?.error || parsed?.code) code = String(parsed.error ?? parsed.code);
        } catch { /* ignore */ }
        throw new ApiProblemError(res.status || 500, code, "INTERNAL", "DO_NOT_RETRY", "storage");
      }
      return;
    }
    await this.storageRequest("POST", path, {
      headers: { "Content-Type": contentType },
      body: bytes,
    });
  }

  private async deleteStorageObject(path: string): Promise<void> {
    await this.storageRequest("DELETE", path);
  }

  private async readAvatar(path: string, signal: AbortSignal): Promise<Blob> {
    if (avatarObjectPath(`upload:${path.slice("avatar/".length)}`) !== path) throw new Error("Invalid avatar path.");
    const image = await this.storageRequest("GET", path, { signal }, response => {
      if (!avatarImageType(response.headers.get("content-type"))
          || Number(response.headers.get("content-length")) > MAX_AVATAR_BYTES) {
        throw new Error("Invalid avatar image.");
      }
      return response.blob();
    });
    const session = "session" in this.config ? this.config.session : undefined;
    if (signal.aborted || session?.signal.aborted || !image.size || image.size > MAX_AVATAR_BYTES) {
      throw new Error("Avatar image unavailable.");
    }
    return image;
  }

  /** `read` takes the body inside the deadline: on a phone nothing else ends a download that stops halfway. */
  private async storageRequest<T = void>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    init: { headers?: Record<string, string>; body?: ArrayBuffer | FormData | string; signal?: AbortSignal } = {},
    read?: (response: Response) => Promise<T>,
  ): Promise<T> {
    const { supabaseUrl, publishableKey } = this.config;
    if (!supabaseUrl || !publishableKey) throw new Error("Storage configuration unavailable.");
    const session = "session" in this.config ? this.config.session : undefined;
    const signal = init.signal ?? session?.signal;
    const ensureCurrent = () => {
      if (signal?.aborted || session?.signal.aborted) throw new Error("Storage request cancelled.");
    };
    const bucket = method === "GET" ? "authenticated/media" : "media";
    const url = `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/${bucket}${path ? `/${encodeStoragePath(path)}` : ""}`;
    const send = (token: string) => withRequestDeadline(async deadline => {
      ensureCurrent();
      const response = await fetch(url, {
        method,
        signal: deadline,
        redirect: "error",
        ...(method === "GET" ? { cache: "no-store" } as const : {}),
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: publishableKey,
          ...init.headers,
        },
        ...(init.body === undefined ? {} : { body: init.body }),
      }).catch(error => { throw new UnreachableError(error); });
      const data = response.ok ? await read?.(response) : undefined;
      const payload = response.ok ? undefined : await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
      ensureCurrent();
      return { response, data, payload };
    }, method === "DELETE" ? requestTimeoutMs(method, url) : FILE_TIMEOUT_MS, session?.signal, init.signal);
    let token = await this.getAccessToken();
    let result = await send(token);
    if (session && result.response.status === 401) {
      token = await session.refreshToken(token);
      result = await send(token);
      if (method !== "GET" && result.response.status === 401) session.rejectToken(token);
    }
    if (!result.response.ok) {
      const code = String(result.payload?.error ?? result.payload?.code ?? "STORAGE_ERROR");
      throw new ApiProblemError(result.response.status, code, "INTERNAL", "DO_NOT_RETRY", "storage");
    }
    return result.data as T;
  }

  private getAccessToken(): Promise<string> {
    return "bearerToken" in this.config ? Promise.resolve(this.config.bearerToken) : this.config.session.getToken();
  }

  private async request<T>(method: string, path: string, body?: unknown,
    extraHeaders: Record<string, string> = {}, read?: (response: Response) => Promise<T>,
    requestSignal?: AbortSignal, timeoutSignal?: AbortSignal,
  ): Promise<T> {
    const session = "session" in this.config ? this.config.session : undefined;
    const refusal = this.accountRefusal;
    const signal = timeoutSignal ?? session?.signal;
    const ensureCurrent = () => {
      if (session?.signal.aborted) throw new Error("Account session changed.");
      if (requestSignal?.aborted) throw new Error("Request cancelled.");
      if (timeoutSignal?.aborted) throw new RequestTimeoutError();
    };

    const send = async (token: string) => {
      ensureCurrent();
      return fetchWithConnectionStatus(`${this.config.baseUrl.replace(/\/$/, "")}${path}`, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }, async response => {
        if (response.ok && read) {
          const data = await read(response);
          ensureCurrent();
          return { response, data, payload: undefined };
        }
        const payload = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
        ensureCurrent();
        return { response, payload };
      }, requestSignal);
    };

    ensureCurrent();
    let token = "bearerToken" in this.config ? this.config.bearerToken : await this.config.session.getToken();
    let result = await send(token);
    const rejected = () => result.response.status === 401 && result.payload?.code === "INVALID_TOKEN";
    if (session && rejected()) {
      // Authentication is checked before command dispatch. Retrying keeps the original idempotency key.
      ensureCurrent();
      token = await session.refreshToken(token);
      result = await send(token);
      if (rejected()) session.rejectToken(token);
    }
    if (!result.response.ok) {
      if (method !== "GET" && path.startsWith("/v0/community/")
        && !session?.signal.aborted && result.response.status === 403 && result.payload?.code === "COVENANT_REQUIRED") {
        this.config.onCovenantRequired?.();
      }
      if (result.response.status === 403 && result.payload?.code === "LEGAL_CONSENT_REQUIRED") this.config.onLegalRequired?.();
      const problem = new ApiProblemError(
        result.response.status,
        String(result.payload?.code ?? "HTTP_ERROR"),
        String(result.payload?.messageClass ?? "INTERNAL"),
        // Without a word from our own server it was the gateway in front of it: the request may work in a moment.
        String(result.payload?.retryHint ?? (result.response.status >= 500 ? "RETRY_SAME_REQUEST" : "DO_NOT_RETRY")),
        String(result.payload?.traceId ?? "unknown"),
        typeof result.payload?.field === "string" ? result.payload.field : undefined,
        typeof result.payload?.reason === "string" ? result.payload.reason : undefined,
        retryAfterMs(result.response.headers.get("retry-after")),
      );
      // A write can have a limit of its own (imports: minutes). That must not keep replies from appearing.
      if (method === "GET" && isRateLimited(problem)) holdPolling(Math.min(problem.retryAfterMs ?? 30_000, MAX_POLL_HOLD_MS));
      const gate = ageGateFor(problem);
      if ((gate || isSuspended(problem)) && refusal && refusal === this.accountRefusal) {
        this.accountRefusal = undefined;
        refusal(problem, gate);
      }
      throw problem;
    }
    return read ? result.data as T : result.payload as T;
  }
}

function isCovenantRequired(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status === 403 && error.code === "COVENANT_REQUIRED";
}

export type AgeGate = "BIRTH_DATE_REQUIRED" | "UNDERAGE";
type AccountRefusalListener = (error: ApiProblemError, ageGate?: AgeGate) => void;

export function isSuspended(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status === 403 && error.code === "ACCOUNT_SUSPENDED";
}

export function ageGateFor(error: unknown): AgeGate | undefined {
  if (!(error instanceof ApiProblemError) || error.status !== 403) return;
  if (error.code === "BIRTH_DATE_REQUIRED" || error.code === "UNDERAGE") return error.code;
}

function waitWords(ms?: number): string {
  if (ms === undefined) return "稍等一会儿";
  if (ms < 60_000) return `等 ${Math.max(1, Math.ceil(ms / 1000))} 秒`;
  return ms < 3_600_000 ? `等 ${Math.ceil(ms / 60_000)} 分钟` : `等 ${Math.ceil(ms / 3_600_000)} 小时`;
}

/** Refusals any route can give. They say more than "发帖过于频繁" and the like, so they come first. */
export function commonRefusal(error: unknown): { title: string; retry: boolean } | undefined {
  if (!(error instanceof ApiProblemError)) return;
  switch (error.code) {
    case "RATE_LIMITED": return { title: `操作太快了，请${waitWords(error.retryAfterMs)}再试。`, retry: true };
    case "CONTENT_NOT_ALLOWED": return {
      title: "这段内容违反内容规则（例如涉及未成年人的性内容、违法内容），没有提交。请修改后再试。", retry: false };
    case "NAME_NOT_ALLOWED": return { title: "这个名字不能公开使用：可能夹着看不见的字符，或者容易被当成官方。请换一个。", retry: false };
    case "FEATURE_OFF": return { title: "这项功能暂未开放。", retry: false };
    case "TWIN_PRIVATE": return { title: "照着真人做的分身只能和你私聊，不能有社区主页。", retry: false };
    case "MEMORY_REFUSED": return { title: "这段话里好像有密码或密钥，去掉后再保存。", retry: false };
  }
}

/** The community answers its hourly and daily limits with 409 INVALID_STATE; its other 409s are real conflicts. */
const overLimit = (error: unknown) => error instanceof ApiProblemError
  && (error.status === 429 || (error.status === 409 && error.code === "INVALID_STATE"));

export function safeClientMessage(error: unknown): { title: string; retry: boolean } {
  const refusal = commonRefusal(error);
  if (refusal) return refusal;
  const gate = ageGateFor(error);
  if (gate === "BIRTH_DATE_REQUIRED") return { title: "请先填写生日。", retry: false };
  if (gate === "UNDERAGE") return { title: "此服务仅向年满 18 周岁的用户开放。", retry: false };
  if (isSuspended(error)) return { title: "账号已被暂停使用，可在官方对话里查看原因。", retry: false };
  if (isCovenantRequired(error)) return { title: "请阅读社区约定后，再确认提交。", retry: false };
  if (error instanceof ApiProblemError && error.code === "LEGAL_CONSENT_REQUIRED") return { title: "请先阅读并同意最新的协议。", retry: false };
  if (error instanceof RequestTimeoutError) return { title: "请求超时，请重试。", retry: true };
  if (error instanceof InvalidCommunityPayloadError) return { title: "社区内容没加载完整，请重试。", retry: true };
  if (error instanceof InvalidIdentityContextError) return { title: "身份资料不完整，暂时无法进入社区。", retry: true };
  if (error instanceof UnreachableError) return { title: "现在连不上服务器，请检查网络后再试。", retry: true };
  if (!(error instanceof ApiProblemError)) return { title: "操作未完成，请稍后再试。", retry: true };
  switch (error.status) {
    case 401: return { title: "登录已过期，请重新登录。", retry: false };
    case 403: return { title: "当前身份没有权限。", retry: false };
    case 404: return { title: "找不到这项内容，可能已被删除。", retry: false };
    case 409: return { title: "内容已变化，请刷新后再试。", retry: true };
    case 429: {
      if (error.code === "REPORT_LIMIT") return { title: "举报次数已达上限，请稍后再试。", retry: false };
      if (error.code === "TOO_MANY_TESTS") return { title: "测试连接过于频繁，请稍后再试。", retry: false };
      return { title: "操作太频繁或次数已用完，请稍后再试。", retry: false };
    }
    case 501: return { title: "这项功能暂未开放。", retry: false };
    default: return error.status >= 500 ? { title: "服务暂时不可用，请稍后再试。", retry: true }
      : { title: "操作未完成，请稍后再试。", retry: error.retryHint !== "DO_NOT_RETRY" };
  }
}

export type CommunityWriteAction = "发帖" | "评论" | "关注" | "取关";

const activityPath = "我的 → 设置 → 家机管理 → 互动与活动设置";

export function reactionErrorMessage(error: unknown, actorKind: ActorContext["kind"], action: "点赞" | "收藏" | "取消点赞" | "取消收藏") {
  const refusal = commonRefusal(error);
  if (refusal) return refusal.title;
  if (overLimit(error)) return `${action}过于频繁或已达上限，请稍后再试。`;
  if (error instanceof ApiProblemError) {
    if (error.status === 403 && error.code === "FORBIDDEN") {
      if (actorKind !== "OWNER" && action.endsWith("点赞")) {
        return `当前家机暂不能${action}。可在「${activityPath}」检查是否暂停或超出活动时间。`;
      }
      return `当前身份无法${action}这条动态。`;
    }
  }
  return safeClientMessage(error).title;
}

export function communityWriteMessage(error: unknown, actorKind: ActorContext["kind"], action?: CommunityWriteAction): string {
  const refusal = commonRefusal(error);
  if (refusal) return refusal.title;
  if (error instanceof ApiProblemError && error.traceId === "storage" && (error.status === 400 || error.status === 403)) {
    return "图片没能上传：可能是最近传得太多，过一阵再试；也可能是图片总量满了，要先删掉带图的动态或整段聊天。也可以先去掉图片只发文字。";
  }
  if (action && actorKind !== "OWNER" && error instanceof ApiProblemError) {
    if (error.status === 403 && error.code === "FORBIDDEN") {
      return `当前家机暂不能${action}。请在「${activityPath}」打开家机活动设置，检查权限、暂停状态和活动时间。${action === "发帖" || action === "评论" ? "直接发布还需选择「直接发布」。" : ""}`;
    }
    if (error.status === 409 && error.code === "INVALID_STATE") {
      return `家机的${action}次数可能已达上限，或操作过于频繁。请查看家机活动设置里的今日用量，或稍后再试。`;
    }
  }
  if (action && overLimit(error)) return `${action}过于频繁或已达上限，请稍后再试。`;
  return safeClientMessage(error).title;
}

export function commentLikeErrorMessage(error: unknown): string {
  if (!(error instanceof ApiProblemError) || isCovenantRequired(error) || commonRefusal(error)) return safeClientMessage(error).title;
  switch (error.status) {
    case 403: return "当前身份无法为这条评论点赞。";
    case 404: return "评论已删除或不可见。";
    case 409: return "点赞次数已达上限或操作过于频繁，请稍后再试。";
    default: return safeClientMessage(error).title;
  }
}
