import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import type { PersonaTemplate } from "../../../contracts/chat.ts";
import type { ImportReview } from "../contracts.ts";
import { formatChatLogFormatLabel } from "./chat-log-import.ts";
import type { CompanionMode } from "./companion-setup.ts";

export type CompanionCreationKind =
  | "template"
  | "manual"
  | "card"
  | "chat-log"
  | "letter"
  | "ai-chat"
  | "external"
  | "local-agent";

export interface CompanionProvenanceRecord {
  kind: CompanionCreationKind;
  createdAt: string;
  templateId?: string;
  templateTitle?: string;
  templateSummary?: string;
  templateBody?: string;
  templateDialogueExamples?: string;
  chatLogFormatLabel?: string;
}

export type CompanionProvenanceMap = Record<string, CompanionProvenanceRecord>;

const EMPTY_PROVENANCE: CompanionProvenanceMap = {};
const VALID_KINDS = new Set<CompanionCreationKind>(["template", "manual", "card", "chat-log", "letter", "ai-chat", "external", "local-agent"]);
const listeners = new Map<string, Set<(items: CompanionProvenanceMap) => void>>();
const writes = new Map<string, Promise<unknown>>();

export function companionProvenanceStorageKey(ownerId: string): string {
  return `companion:provenance:v1:${ownerId}`;
}

function normalizeTemplateLine(text: string | undefined, companionName: string): string {
  if (!text) return "";
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*<START>[ \t]*$/gim, "")
    .replace(/\{\{char\}\}|<BOT>/gi, () => companionName)
    .replace(/\{\{user\}\}|<USER>/gi, "用户")
    .replace(/\u4e3b\u4eba/g, "用户")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildTemplatePersonaPayload(
  template: PersonaTemplate,
  displayName?: string,
): { body: string; dialogueExamples: string } {
  const { data } = template.card;
  const companionName = (displayName?.trim() || data.name || template.title).trim();
  const description = normalizeTemplateLine(data.description, companionName);
  const personality = normalizeTemplateLine(data.personality, companionName);
  const body = [
    description ? `【简介】\n${description}` : "",
    personality ? `【性格】\n${personality}` : "",
  ].filter(Boolean).join("\n\n");
  const dialogueExamples = normalizeTemplateLine(data.mes_example, companionName);
  return { body, dialogueExamples };
}

/** Where a companion that was just approved came from. `template`: it was made from this one; `method`: how else, when the import itself does not say. */
export function provenanceOfImport(review: Pick<ImportReview, "chatLog" | "aiChat" | "parserVersion">, { template, method }: { template?: PersonaTemplate; method: string }, displayName: string): CompanionProvenanceRecord {
  const createdAt = new Date().toISOString();
  if (template) {
    const { body, dialogueExamples } = buildTemplatePersonaPayload(template, displayName);
    return { kind: "template", createdAt, templateId: template.id, templateTitle: template.title, templateSummary: template.summary,
      ...(body ? { templateBody: body } : {}), ...(dialogueExamples ? { templateDialogueExamples: dialogueExamples } : {}) };
  }
  if (method === "chat-log" || review.chatLog) return { kind: "chat-log", createdAt,
    ...(review.chatLog?.format ? { chatLogFormatLabel: formatChatLogFormatLabel(review.chatLog.format) } : {}) };
  return { kind: review.aiChat || review.parserVersion.startsWith("ai-chat/") ? "ai-chat"
    : review.parserVersion.startsWith("letter/") ? "letter"
    : method === "manual" ? "manual" : "card", createdAt };
}

export function parseCompanionProvenanceMap(raw: string | null): CompanionProvenanceMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = (
      "items" in parsed && parsed.items && typeof parsed.items === "object" && !Array.isArray(parsed.items)
        ? parsed.items
        : parsed
    ) as Record<string, unknown>;
    const next: CompanionProvenanceMap = {};
    for (const [id, value] of Object.entries(record)) {
      if (!id || !value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      if (typeof item.kind !== "string" || !VALID_KINDS.has(item.kind as CompanionCreationKind)) continue;
      const createdAt = typeof item.createdAt === "string" ? item.createdAt : "";
      Object.defineProperty(next, id, {
        value: {
          kind: item.kind as CompanionCreationKind,
          createdAt,
          ...(typeof item.templateId === "string" && item.templateId ? { templateId: item.templateId } : {}),
          ...(typeof item.templateTitle === "string" && item.templateTitle ? { templateTitle: item.templateTitle } : {}),
          ...(typeof item.templateSummary === "string" && item.templateSummary ? { templateSummary: item.templateSummary } : {}),
          ...(typeof item.templateBody === "string" && item.templateBody ? { templateBody: item.templateBody } : {}),
          ...(typeof item.templateDialogueExamples === "string" && item.templateDialogueExamples
            ? { templateDialogueExamples: item.templateDialogueExamples } : {}),
          ...(typeof item.chatLogFormatLabel === "string" && item.chatLogFormatLabel
            ? { chatLogFormatLabel: item.chatLogFormatLabel } : {}),
        },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return next;
  } catch {
    return {};
  }
}

export function serializeCompanionProvenanceMap(items: CompanionProvenanceMap): string {
  return JSON.stringify({ schemaVersion: 1, items });
}

export function resolveCompanionProvenance(
  record?: CompanionProvenanceRecord,
  mode?: CompanionMode,
): Pick<CompanionProvenanceRecord, "kind" | "templateTitle" | "chatLogFormatLabel"> | undefined {
  if (record) return record;
  if (mode?.local) return { kind: "local-agent" };
  if (mode?.base === "EXTERNAL") return { kind: "external" };
  return undefined;
}

export function formatCreationSourceLabel(
  provenance?: Pick<CompanionProvenanceRecord, "kind" | "templateTitle" | "chatLogFormatLabel">,
): string {
  // Kept on the phone it was made on, and cleared with the sign-in: another phone, or the same one later, has none.
  if (!provenance) return "这台手机上没有记录";
  switch (provenance.kind) {
    case "template":
      return provenance.templateTitle ? `平台模板「${provenance.templateTitle}」` : "平台模板创建";
    case "manual":
      return "从零创建";
    case "card":
      return "角色卡导入";
    case "chat-log":
      return provenance.chatLogFormatLabel ? `聊天记录提取（${provenance.chatLogFormatLabel}）` : "聊天记录提取";
    case "letter":
      return "搬家信";
    case "ai-chat":
      return "ChatGPT / Claude 对话整理";
    case "external":
      return "外部 HTTPS 服务";
    case "local-agent":
      return "本地 Agent 接入";
  }
}

export function formatCompactSourceTag(
  provenance?: Pick<CompanionProvenanceRecord, "kind" | "templateTitle">,
): string | undefined {
  if (!provenance) return undefined;
  switch (provenance.kind) {
    case "template":
      return provenance.templateTitle ? `模板「${provenance.templateTitle}」` : "模板创建";
    case "manual":
      return "从零创建";
    case "card":
      return "角色卡";
    case "chat-log":
      return "聊天记录";
    case "letter":
      return "搬家信";
    case "ai-chat":
      return "AI 对话";
    case "external":
      return "外部服务";
    case "local-agent":
      return "本地 Agent";
  }
}

function enqueueWrite(key: string, mutate: (current: CompanionProvenanceMap) => CompanionProvenanceMap) {
  const writing = (writes.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const previous = parseCompanionProvenanceMap(await AsyncStorage.getItem(key));
    const next = mutate(previous);
    if (Object.keys(next).length) await AsyncStorage.setItem(key, serializeCompanionProvenanceMap(next));
    else await AsyncStorage.removeItem(key);
    listeners.get(key)?.forEach(listener => listener(next));
    return next;
  });
  writes.set(key, writing);
  const finish = () => { if (writes.get(key) === writing) writes.delete(key); };
  void writing.then(finish, finish);
  return writing;
}

export function saveCompanionProvenance(ownerId: string, companionId: string, record: CompanionProvenanceRecord) {
  return enqueueWrite(companionProvenanceStorageKey(ownerId), current => ({ ...current, [companionId]: record }));
}

export function removeCompanionProvenance(ownerId: string, companionId: string) {
  return enqueueWrite(companionProvenanceStorageKey(ownerId), current => {
    if (!(companionId in current)) return current;
    const next = { ...current };
    delete next[companionId];
    return next;
  });
}

export function useCompanionProvenance(ownerId?: string) {
  const key = ownerId ? companionProvenanceStorageKey(ownerId) : undefined;
  const [state, setState] = useState<{ key: string; items: CompanionProvenanceMap }>();

  useEffect(() => {
    if (!key) return;
    let active = true;
    let subscribers = listeners.get(key);
    if (!subscribers) listeners.set(key, subscribers = new Set());
    const publish = (items: CompanionProvenanceMap) => {
      if (active) setState({ key, items });
    };
    subscribers.add(publish);
    void (writes.get(key) ?? Promise.resolve()).catch(() => undefined)
      .then(() => AsyncStorage.getItem(key))
      .then(raw => publish(parseCompanionProvenanceMap(raw)))
      .catch(() => publish({}));
    return () => {
      active = false;
      subscribers.delete(publish);
      if (!subscribers.size) listeners.delete(key);
    };
  }, [key]);

  const save = useCallback(async (companionId: string, record: CompanionProvenanceRecord) => {
    if (!ownerId) return;
    await saveCompanionProvenance(ownerId, companionId, record);
  }, [ownerId]);

  const remove = useCallback(async (companionId: string) => {
    if (!ownerId) return;
    await removeCompanionProvenance(ownerId, companionId);
  }, [ownerId]);

  return {
    items: key && state?.key === key ? state.items : EMPTY_PROVENANCE,
    save,
    remove,
  };
}
