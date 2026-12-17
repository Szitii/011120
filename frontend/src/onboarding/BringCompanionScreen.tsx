import { MEMORY_LIMIT, WORLD_LIMIT } from "../chat/settings-details";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { templatePreview } from "./template-preview";
import { PersonaSettings } from "../chat/PersonaSettings";
import { useSettingsResource } from "../chat/useSettingsResource";
import { BottomSheet } from "../components/BottomSheet";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as DocumentPicker from "expo-document-picker";
import type { PersonaTemplate } from "../../../contracts/chat";
import { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import {
  AppState, BackHandler, Keyboard,
  ScrollView, Text, View,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import { ApiProblemError, createCommandKey, safeClientMessage } from "../adapters/real-api";
import { StableAvatar } from "../components/StableAvatar";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { companionModeLabel, hasSetupChanges, resolveOwnedCompanion, setupExit, type CompanionModes } from "./companion-setup";
import { buildTemplatePersonaPayload, saveCompanionProvenance, type CompanionProvenanceRecord } from "./companion-provenance";
import { DewdropLoader } from "../components/DewdropLoader";
import type { ChatLogSpeakersResult, ClientApi, CompanionIdentity, ImportReview, OwnerCompanionSummary } from "../contracts";
import {
  CHAT_LOG_MIN_MESSAGES, CHAT_LOG_SIZE_MESSAGE, canSubmitChatLog, importReviewDefaults, chatLogErrorMessage,
  type ImportReviewSource,
  formatChatLogFormatLabel,
  isOversizedChatLog,
  pickDefaultChatLogSpeaker,
} from "./chat-log-import";
import { useCommandKeys } from "../state/useCommandKeys";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { BringButton, BringField, Check, Choice, GlassCard, GlassIcon, createStyles } from "./BringControls";
import { CARD_SIZE_LIMIT, formatCandidatePreview, importCardName, oversizedCard, prepareImportCard } from "./import-card";
import { clearLocalAgentDraft, readLocalAgentDraft, saveLocalAgentDraft, type LocalAgentDraft } from "./localAgentDraft";
import { connectionMessage, extendedImportAvailability, validateExternal } from "./connection-client";

type Step = "templates" | "entry" | "details" | "review" | "reply" | "external" | "agent-choice" | "agent-identity";
type Method = "card" | "manual" | "chat-log";

const chatLogOption = {
  id: "chat-log",
  icon: "chatbubbles-outline",
  title: "从聊天记录生成",
  description: "导入微信、QQ、Telegram 或 WhatsApp 导出记录",
  tags: "JSON / CSV / TXT",
  help: "平台会读取整份记录，提取说话习惯和对话示例。请先移除敏感信息，再核对生成的资料。",
} as const;

const options = [
  { id: "card", icon: "document-text-outline", title: "导入人设与记忆",
    description: "选择 JSON 角色卡文件，或粘贴卡片内容",
    tags: "JSON 角色卡",
    help: "导入前请先移除密钥和私人聊天记录。你可以在审核页选择要保留的资料。" },
  { id: "external", icon: "link-outline", title: "连接外部 HTTPS 服务",
    description: "填写已有服务的 HTTPS 地址",
    tags: "需要公网地址",
    help: "自己搭建了独立运行的 Agent 或私有后台，人设、记忆与模型均由自有服务管理，填好 HTTPS 地址后可以测试连接。" },
  { id: "manual", icon: "person-add-outline", title: "从零创建",
    description: "填写名字，再写几句平时的说话习惯",
    tags: "名字必填，性格选填",
    help: "只填名字也能开始。想让对话更像你熟悉的样子，可以加一两句口头禅。" },
] as const;

const COMPANION_LIMIT = 10;
const COMPANION_LIMIT_MESSAGE = `每个账号最多可接入 ${COMPANION_LIMIT} 位家机。移除一位后可继续添加。`;

export function BringCompanionScreen({ initialTemplateId, api, existingCompanionId, ownerId, companionCount, companions, currentCompanionId, rosterReady, reloadRoster, modes, canConfigureConnection, connectionPending, onCreated, onConnectAgent, onBack }: {
  initialTemplateId?: string;
  api: ClientApi;
  existingCompanionId?: string;
  ownerId?: string;
  companionCount: number;
  companions: OwnerCompanionSummary[];
  modes: CompanionModes;
  currentCompanionId?: string;
  rosterReady: boolean;
  reloadRoster: () => void;
  onConnectAgent?: (companionId: string) => void;
  canConfigureConnection: boolean;
  connectionPending?: boolean;
  onCreated: (identity: CompanionIdentity, approvedFields: string[], connectionKind?: "key" | "local-agent") => void;
  onBack: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [agentDraft, setAgentDraft] = useState<LocalAgentDraft>();
  const [confirm, setConfirm] = useState<{ kind: "exit" } | { kind: "partial"; card: Record<string, unknown>; message: string } | { kind: "bind"; companionId: string }>();
  const bindTarget = confirm?.kind === "bind" ? resolveOwnedCompanion(companions, confirm.companionId) : undefined;
  const resumedTarget = agentDraft && "companionId" in agentDraft ? resolveOwnedCompanion(companions, agentDraft.companionId) : undefined;
  const [agentName, setAgentName] = useState("");
  const [path, setPath] = useState<"new" | "import">();
  const [step, setStep] = useState<Step>("entry");
  const [method, setMethod] = useState<Method>("manual");
  const [help, setHelp] = useState(false);
  const [templates, setTemplates] = useState<PersonaTemplate[]>();
  const [template, setTemplate] = useState<PersonaTemplate>();
  const [imported, setImported] = useState<{
    identity: CompanionIdentity;
    fields: string[];
    kind?: "key";
    provenance?: CompanionProvenanceRecord;
    templatePayload?: { body: string; dialogueExamples: string };
  }>();
  const persona = useSettingsResource(imported?.identity.companionId, api.chat?.getPersona);
  const autoHydratedRef = useRef<string | undefined>(undefined);
  const [templateNames, setTemplateNames] = useState<Record<string, string>>({});
  const templateName = template ? templateNames[template.id] ?? importCardName(template.card) : "";
  const reviewBackStep = useRef<Step>("details");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [personality, setPersonality] = useState("");
  const [extName, setExtName] = useState("");
  const [extEndpoint, setExtEndpoint] = useState("");
  const [extToken, setExtToken] = useState("");
  const [extConsent, setExtConsent] = useState(false);
  const [createdExternal, setCreatedExternal] = useState<CompanionIdentity>();
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<{ name: string; size: number; text: string }>();
  const [logConsent, setLogConsent] = useState(false);
  const [chatLogText, setChatLogText] = useState("");
  const [chatLogFile, setChatLogFile] = useState<{ name: string; size: number; text: string }>();
  const [chatLogSpeakers, setChatLogSpeakers] = useState<ChatLogSpeakersResult>();
  const [selectedSpeakerId, setSelectedSpeakerId] = useState("");
  const [chatLogName, setChatLogName] = useState("");
  const [missingName, setMissingName] = useState(false);
  const [importName, setImportName] = useState("");
  const [savedImportId, setSavedImportId] = useState<string>();
  const reviewKey = ownerId ? `companion:import-review:v1:${ownerId}:${existingCompanionId ?? "new"}` : undefined;
  const [review, setReview] = useState<ImportReview & { confirmExamples: boolean }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [connectionKind, setConnectionKind] = useState<"key">();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  const keys = useCommandKeys();
  const atLimit = !existingCompanionId && companionCount >= COMPANION_LIMIT;
  const canCreate = rosterReady && !atLimit;
  const pendingAgentCreation = agentDraft && "name" in agentDraft;
  const agentNameReady = canCreate && !!agentName.trim() && !pendingAgentCreation;

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener("change", state => {
      if (state === "background") { setExtToken(""); setExtConsent(false); }
    });
    return () => { mounted.current = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    if (!reviewKey || !api.getCompanionImport) return;
    let current = true;
    void AsyncStorage.getItem(reviewKey).then(value => {
      if (current && value) setSavedImportId(value);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [api, reviewKey]);

  function showReview(result: ImportReview, source: ImportReviewSource) {
    const defaults = importReviewDefaults(result, !!existingCompanionId, source);
    setReview({ ...result, confirmExamples: defaults.confirmExamples });
    setSelected(defaults.selected);
    setStep("review");
  }

  async function clearSavedReview() {
    if (reviewKey) await AsyncStorage.removeItem(reviewKey).catch(() => undefined);
    if (mounted.current) setSavedImportId(undefined);
  }

  function resumeReview() {
    if (!savedImportId || !api.getCompanionImport) return;
    const id = savedImportId;
    void run(async () => {
      try {
        const result = await api.getCompanionImport!(id);
        if (!mounted.current) return;
        if (result.status === "REVIEWABLE") showReview(result, "resume");
        else {
          await clearSavedReview();
          if (mounted.current) setMessage("上次的资料已无法继续编辑，请重新导入。");
        }
      } catch (error) {
        if (error instanceof ApiProblemError && error.status === 404) await clearSavedReview();
        throw error;
      }
    });
  }

  function leaveStep(discard = false) {
    Keyboard.dismiss();
    setMessage("");
    switch (step) {
      case "entry": if (path) setPath(undefined); else onBack(); break;
      case "agent-identity":
        if (discard) setAgentName("");
        setStep("agent-choice");
        break;
      case "agent-choice": setStep("entry"); break;
      case "templates":
        if (discard) { setTemplate(undefined); setTemplateNames({}); void clearSavedReview(); }
        if (initialTemplateId) onBack();
        else setStep("entry");
        break;
      case "details":
        if (discard) {
          setName(""); setDescription(""); setPersonality("");
          setRaw(""); setFile(undefined); setImportName(""); setMissingName(false);
          resetChatLog();
          void clearSavedReview();
        }
        setStep("entry");
        break;
      case "external":
        setExtName(""); setExtEndpoint(""); setExtToken(""); setExtConsent(false);
        if (createdExternal) onCreated(createdExternal, ["displayName"]);
        else setStep("entry");
        break;
      case "review": setStep(reviewBackStep.current); break;
      case "reply": setStep("review"); break;
    }
  }

  const dirty = step === "agent-identity" ? hasSetupChanges(agentName)
    : step === "external" ? hasSetupChanges(createdExternal ? undefined : extName, extEndpoint, extToken, extConsent)
    : step === "details" ? (method === "chat-log"
      ? hasSetupChanges(chatLogText, !!chatLogFile, chatLogName)
      : hasSetupChanges(name, description, personality, raw, !!file, importName))
    : step === "templates" ? templates?.some(item => templateNames[item.id] !== undefined && templateNames[item.id] !== importCardName(item.card)) ?? false
    : false;

  function finishImport() {
    if (imported) onCreated(imported.identity, imported.fields, imported.kind);
  }

  function back() {
    if (imported) { finishImport(); return; }
    const next = setupExit(pending.current || !!confirm, dirty);
    if (next === "confirm") {
      Keyboard.dismiss();
      setConfirm({ kind: "exit" });
    } else if (next === "leave") leaveStep();
  }

  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      backRef.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const selectedConnection = canConfigureConnection ? connectionKind : undefined;
  const candidates = review?.draft?.candidates ?? [];
  const required = candidates.find(item => item.field === "displayName" && item.approvable && item.value != null);
  const labels: Record<string, string> = { displayName: "名字", speakingStyle: "说话方式", values: "价值观", boundaries: "边界",
    aspirations: "愿望", body: "人设", description: "描述", personality: "性格", identitySummary: "简介", personaTraits: "性格", memory: "记忆", dialogueExamples: "示例对话", worldEntry: "世界书条目" };

  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      if (mounted.current) {
        if (method === "card" && error instanceof ApiProblemError && error.code === "IMPORT_NAME_REQUIRED") {
          setMissingName(true);
        }
        setMessage(method === "chat-log" && step === "details" ? chatLogErrorMessage(error, COMPANION_LIMIT_MESSAGE)
          : importMessage(error, step === "review" && !!existingCompanionId));
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function inspect(value: string) {
    if (oversizedCard(value)) {
      setMessage("请使用不超过 256 KB 的 JSON 角色卡。");
      return;
    }
    const normalized = value.replace(/^\uFEFF/, "").trim();
    let payload: unknown;
    try {
      payload = JSON.parse(normalized);
    } catch {
      setMessage(/^(?:\{|\[)/.test(normalized)
        ? "这份角色卡格式不完整。请重新选择文件或粘贴完整内容。"
        : extendedImportAvailability().message);
      return;
    }
    const prepared = prepareImportCard(payload, method === "card" ? importName : "");
    const card = prepared?.card;
    if (!card) {
      setMessage("请选择包含一位家机资料的 JSON 文件。");
      return;
    }
    if (!importCardName(card)) {
      setMissingName(true);
      setMessage("请在上方补填家机名字，再核对资料。");
      return;
    }
    if (prepared?.partial) {
      setConfirm({ kind: "partial", card, message: prepared.partial });
      return;
    }
    await submitCard(card, "details");
  }

  async function submitCard(card: Record<string, unknown>, returnTo: Step) {
    reviewBackStep.current = returnTo;
    const result = await api.createCompanionImport(card, keys.forRequest("import", card));
    if (!mounted.current) return;
    keys.complete("import");
    if (reviewKey && result.status === "REVIEWABLE") {
      await AsyncStorage.setItem(reviewKey, result.id).catch(() => undefined);
      if (!mounted.current) return;
      setSavedImportId(result.id);
    }
    showReview(result, "card");
  }

  async function createNamedIdentity(name: string, operation: string) {
    const card = { name: name.trim() };
    const draft = await api.createCompanionImport(card, keys.forRequest(`${operation}-import`, card));
    const candidate = draft.draft?.candidates?.find(item => item.field === "displayName" && item.approvable);
    if (!candidate) {
      if (mounted.current) setMessage("家机名称未通过检查，请修改后重试。");
      return;
    }
    return api.approveCompanionImport(draft.id, [candidate.id], existingCompanionId,
      keys.forRequest(`${operation}-approve`, [draft.id, candidate.id]));
  }

  async function createLocalAgent(name: string, importKey: string, approvalKey: string) {
    if (!ownerId) return;
    const draft = await api.createCompanionImport({ name }, importKey);
    const candidate = draft.draft?.candidates?.find(item => item.field === "displayName" && item.approvable);
    if (!candidate) {
      await clearLocalAgentDraft(ownerId).catch(() => undefined);
      if (mounted.current) {
        setAgentDraft(undefined);
        setStep("agent-identity");
        setMessage("家机名称未通过检查，请修改后重试。");
      }
      return;
    }
    const identity = await api.approveCompanionImport(draft.id, [candidate.id], undefined, approvalKey);
    await saveCompanionProvenance(ownerId, identity.companionId, {
      kind: "local-agent",
      createdAt: new Date().toISOString(),
    }).catch(() => undefined);
    await saveLocalAgentDraft(ownerId, { companionId: identity.companionId }).catch(() => undefined);
    if (mounted.current) onCreated(identity, ["displayName"], "local-agent");
  }

  function openAgentChoices() {
    if (!ownerId || pending.current) return;
    setStep("agent-choice");
    void run(async () => {
      const saved = await readLocalAgentDraft(ownerId);
      if (mounted.current) setAgentDraft(saved);
    });
  }

  function createAgentIdentity() {
    if (!ownerId || !agentNameReady) return;
    Keyboard.dismiss();
    void run(async () => {
      const draft = {
        name: agentName.trim(), importKey: createCommandKey("local-agent-import"), approvalKey: createCommandKey("local-agent-approve"),
      };
      await saveLocalAgentDraft(ownerId, draft);
      if (mounted.current) setAgentDraft(draft);
      await createLocalAgent(draft.name, draft.importKey, draft.approvalKey);
    });
  }

  function resumeAgentCreation() {
    if (!agentDraft || !("name" in agentDraft)) return;
    const { name, importKey, approvalKey } = agentDraft;
    void run(() => createLocalAgent(name, importKey, approvalKey));
  }

  function submitExternal() {
    const saveConnection = api.chat?.saveConnection;
    if (!canConfigureConnection || !saveConnection) {
      setMessage("当前无法配置自建连接，请返回选择其它接入方式，或稍后重试。");
      return;
    }
    Keyboard.dismiss();
    const outcome = validateExternal({
      name: extName,
      endpoint: extEndpoint,
      bearerToken: extToken,
      consent: extConsent,
    });
    if (outcome.status !== "READY") {
      setMessage(outcome.message);
      return;
    }
    void run(async () => {
      let identity = createdExternal;
      if (!identity) {
        identity = await createNamedIdentity(extName, "ext");
        if (!identity) return;
        if (ownerId) {
          await saveCompanionProvenance(ownerId, identity.companionId, {
            kind: "external",
            createdAt: new Date().toISOString(),
          }).catch(() => undefined);
        }
        if (!mounted.current) return;
        setCreatedExternal(identity);
      }

      const saved = await saveConnection(identity.companionId, outcome.input);
      if (!mounted.current) return;
      if (saved.result === "CONNECTED") {
        setExtToken("");
        onCreated(identity, ["displayName"], undefined);
        return;
      }
      setMessage(connectionMessage(saved, "external"));
    });
  }

  function pickFile() {
    Keyboard.dismiss();
    void run(async () => {
      const pick = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain", "text/markdown", "application/octet-stream"],
      });
      if (pick.canceled || !mounted.current) return;
      const item = pick.assets[0];
      const filename = item.name.toLowerCase();
      if (/\.(md|markdown|txt)$/.test(filename)) {
        setMessage(extendedImportAvailability().message);
        return;
      }
      if (!filename.endsWith(".json") || (item.size ?? 0) > CARD_SIZE_LIMIT) {
        setMessage("请选择不超过 256 KB 的 .json 角色卡。");
        return;
      }
      const localFile = item.file ?? new File(item.uri);
      const size = item.size ?? localFile.size;
      if (size > CARD_SIZE_LIMIT) {
        setMessage("请选择不超过 256 KB 的 .json 角色卡。");
        return;
      }
      const value = await localFile.text();
      if (!mounted.current) return;
      setFile({ name: item.name, size, text: value });
      setImportName("");
      setMissingName(false);
    });
  }

  const chatLogSourceText = (chatLogFile?.text ?? chatLogText).replace(/^\uFEFF/, "");
  const supportsChatLogImport = Boolean(api.inspectChatLogSpeakers && api.createChatLogImport);

  function resetChatLog() {
    setLogConsent(false);
    setChatLogText("");
    setChatLogFile(undefined);
    setChatLogSpeakers(undefined);
    setSelectedSpeakerId("");
    setChatLogName("");
    keys.complete("chat-log-import");
    setMessage("");
  }

  function pickChatLogFile() {
    Keyboard.dismiss();
    void run(async () => {
      const pick = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain", "text/csv", "text/comma-separated-values", "application/octet-stream"],
      });
      if (pick.canceled || !mounted.current) return;
      const item = pick.assets[0];
      const localFile = item.file ?? new File(item.uri);
      const size = item.size ?? localFile.size;
      if (isOversizedChatLog("", size)) {
        setMessage(CHAT_LOG_SIZE_MESSAGE);
        return;
      }
      const value = await localFile.text();
      if (!mounted.current) return;
      if (isOversizedChatLog(value, size)) {
        setMessage(CHAT_LOG_SIZE_MESSAGE);
        return;
      }
      resetChatLog();
      setChatLogFile({ name: item.name, size, text: value });
    });
  }

  function identifyChatLogSpeakers() {
    if (!logConsent || !api.inspectChatLogSpeakers) return;
    Keyboard.dismiss();
    const source = chatLogSourceText;
    if (!source.trim()) {
      setMessage("请先选择聊天记录文件或粘贴记录内容。");
      return;
    }
    if (isOversizedChatLog(source, chatLogFile?.size)) {
      setMessage(CHAT_LOG_SIZE_MESSAGE);
      return;
    }
    const inspectSpeakers = api.inspectChatLogSpeakers.bind(api);
    void run(async () => {
      const result = await inspectSpeakers(source);
      if (!mounted.current) return;
      if (!result.speakers.length) {
        setMessage("未在聊天记录中识别到说话人，请检查导出内容。");
        return;
      }
      setChatLogSpeakers(result);
      setSelectedSpeakerId(pickDefaultChatLogSpeaker(result.speakers)?.id ?? "");
    });
  }

  const selectedSpeaker = chatLogSpeakers?.speakers.find(item => item.id === selectedSpeakerId);
  const canGenerate = canSubmitChatLog(logConsent, selectedSpeaker);

  function submitChatLogImport() {
    if (!api.createChatLogImport || !canGenerate) return;
    Keyboard.dismiss();
    const source = chatLogSourceText;
    const createFromLog = api.createChatLogImport.bind(api);
    const fields = { speaker: selectedSpeakerId, name: chatLogName.trim() || undefined };
    if (isOversizedChatLog(source, chatLogFile?.size, fields)) {
      setMessage(CHAT_LOG_SIZE_MESSAGE);
      return;
    }
    void run(async () => {
      reviewBackStep.current = "details";
      const result = await createFromLog({ text: source, ...fields }, keys.forRequest("chat-log-import", fields));
      if (!mounted.current) return;
      resetChatLog();
      if (reviewKey && result.status === "REVIEWABLE") {
        await AsyncStorage.setItem(reviewKey, result.id).catch(() => undefined);
        if (!mounted.current) return;
        setSavedImportId(result.id);
      }
      showReview(result, "chat-log");
    });
  }

  useEffect(() => {
    const targetId = imported?.identity.companionId;
    const templatePayload = imported?.templatePayload;
    const current = persona.data;
    const savePersona = api.chat?.savePersona;
    if (!targetId || !templatePayload || !current || !savePersona) return;
    if (autoHydratedRef.current === targetId) return;
    const hasBody = Boolean(current.body?.trim() || current.identitySummary?.trim() || current.personaTraits?.trim()
      || current.speakingStyle?.trim() || current.values?.trim() || current.boundaries?.trim() || current.aspirations?.trim());
    const hasExamples = Boolean(current.dialogueExamples?.trim());
    if (hasBody || hasExamples) {
      autoHydratedRef.current = targetId;
      return;
    }
    if (!templatePayload.body.trim() && !templatePayload.dialogueExamples.trim()) return;
    autoHydratedRef.current = targetId;
    void savePersona(targetId, {
      version: current.version,
      ...(templatePayload.body.trim() ? { body: templatePayload.body.trim() } : {}),
      ...(templatePayload.dialogueExamples.trim() ? { dialogueExamples: templatePayload.dialogueExamples.trim() } : {}),
    }).then(updated => {
      if (mounted.current) persona.setData(updated);
    }).catch(() => undefined);
  }, [api.chat, imported, persona]);

  function approve(kind?: "key") {
    if (!review || !required) return;
    const ids = [...selected].sort();
    void run(async () => {
      const identity = await api.approveCompanionImport(review.id, ids, existingCompanionId,
        keys.forRequest("approve", [review.id, ids, existingCompanionId]));
      await clearSavedReview();
      if (!mounted.current) return;
      const fields = candidates.filter(item => ids.includes(item.id)).map(item => item.field);
      const isTemplate = !existingCompanionId && reviewBackStep.current === "templates" && !!template;
      const templatePayload = isTemplate && template
        ? buildTemplatePersonaPayload(template, identity.displayName)
        : undefined;
      let savedProvenance: CompanionProvenanceRecord | undefined;
      if (!existingCompanionId) {
        savedProvenance = isTemplate && template
          ? {
              kind: "template",
              createdAt: new Date().toISOString(),
              templateId: template.id,
              templateTitle: template.title,
              templateSummary: template.summary,
              ...(templatePayload?.body ? { templateBody: templatePayload.body } : {}),
              ...(templatePayload?.dialogueExamples ? { templateDialogueExamples: templatePayload.dialogueExamples } : {}),
            }
          : method === "chat-log" || Boolean(review.chatLog)
            ? {
                kind: "chat-log",
                createdAt: new Date().toISOString(),
                ...(review.chatLog?.format ? { chatLogFormatLabel: formatChatLogFormatLabel(review.chatLog.format) } : {}),
              }
            : {
                kind: method === "manual" ? "manual" : "card",
                createdAt: new Date().toISOString(),
              };
        if (ownerId) {
          await saveCompanionProvenance(ownerId, identity.companionId, savedProvenance).catch(() => undefined);
        }
      }
      if (reviewBackStep.current === "templates" && api.chat?.getPersona && api.chat.savePersona) {
        setImported({ identity, fields, kind, provenance: savedProvenance, templatePayload });
      } else onCreated(identity, fields, kind);
    });
  }

  const openedFromPlaza = useRef(false);
  useEffect(() => {
    if (!initialTemplateId || !canCreate || !api.listPersonaTemplates || openedFromPlaza.current) return;
    openedFromPlaza.current = true;
    setStep("templates");
    loadTemplates();
  }, [initialTemplateId, canCreate, api]);

  function beginDetails(next: "card" | "manual" | "chat-log") {
    setMessage("");
    setConnectionKind(undefined);
    setMethod(next);
    setStep("details");
  }

  function loadTemplates() {
    if (!api.listPersonaTemplates) return;
    const list = api.listPersonaTemplates.bind(api);
    void run(async () => {
      const result = await list();
      if (!mounted.current) return;
      const chosen = result.items.find(item => item.id === initialTemplateId);
      if (initialTemplateId && !chosen) setMessage("原模板已不可用，请重新选择。");
      setTemplate(chosen);
      setTemplates(chosen ? [chosen, ...result.items.filter(item => item.id !== chosen.id)] : result.items);
    });
  }

  const heading = step === "entry" ? (existingCompanionId ? "更新家机资料" : path === "new" ? "新建家机" : path === "import" ? "带入已有家机" : "添加家机")
    : step === "templates" ? "挑一个人设模板"
    : step === "external" ? "连接外部 HTTPS 服务"
    : step === "agent-choice" ? "选择平台身份"
    : step === "agent-identity" ? "新建本地家机"
    : step === "details" ? (method === "manual" ? (existingCompanionId ? "填写家机资料" : "从零创建") : method === "chat-log" ? "从聊天记录生成" : "导入人设与记忆")
    : step === "review" ? "核对家机资料"
    : "选择回复方式";
  const subtitle = {
    entry: existingCompanionId ? "选择这次更新资料的方式" : path === "new" ? "从模板开始，或自己填写资料" : path === "import" ? "选择要导入的资料或连接方式" : atLimit ? "家机数量已达上限" : "你想从哪里开始？",
    external: "由平台访问你配置的公网 HTTPS 服务。",
    "agent-choice": "选择要接收私聊的已有家机，或为本地 Agent 新建一位家机。",
    "agent-identity": "保存后会在家机列表显示这位家机，接着可以生成连接密钥。",
    templates: "选好后，可以修改名字和人设。",
    details: method === "manual" ? "只需填写名字，其他内容随时可以改" : "先核对资料，再决定带入哪些内容",
    review: "确认名字和要保留的资料",
    reply: "随时可在聊天设置里切换",
  }[step];

  const saveFromExit = confirm?.kind !== "exit" ? undefined
    : step === "agent-identity" && agentNameReady ? createAgentIdentity
      : step === "external" && canConfigureConnection && validateExternal({
        name: extName, endpoint: extEndpoint, bearerToken: extToken, consent: extConsent,
      }).status === "READY" ? submitExternal : undefined;

  if (imported && api.chat) return <ScrollView contentContainerStyle={s.page}>
    <Text accessibilityRole="header" style={s.title}>{imported.identity.displayName} 的人设</Text>
    <Text style={s.body}>家机已创建。点开正文或示例对话可以继续编辑。</Text>
    <PersonaSettings
      client={api.chat}
      companionId={imported.identity.companionId}
      resource={persona}
      provenance={imported.provenance}
      listTemplates={api.listPersonaTemplates?.bind(api)}
    />
    <BringButton label="继续" onPress={finishImport} />
  </ScrollView>;

  return <>
    <KeyboardSafeFormView key={step} contentContainerStyle={s.page} header={
    <View style={s.bar}>
      <GlassIcon label="返回" icon="chevron-back" onPress={back} disabled={busy} />
      {step === "entry" && <GlassIcon label="添加家机的方式" icon="information-circle-outline" onPress={() => setHelp(true)} />}
    </View>}>
      {step !== "entry" && step !== "external" && step !== "templates" && step !== "agent-identity" && step !== "agent-choice" && !existingCompanionId && <View style={s.progress} accessible
        accessibilityLabel={step === "details" || step === "review" ? "第 1 步，共 2 步" : "第 2 步，共 2 步"}>
        <View style={[s.segment, s.segmentCurrent]} />
        <View style={[s.segment, step === "reply" && s.segmentCurrent]} />
      </View>}
      <Pressable accessible={false} onPress={Keyboard.dismiss} style={s.heading}>
        <Text accessibilityRole="header" style={s.title}>{heading}</Text>
        <Text style={s.body}>{subtitle}</Text>
      </Pressable>

      {step === "entry" && !path && !existingCompanionId && !atLimit && <>
        <Choice icon="person-add-outline" title="新建家机" pending={!rosterReady && !api.listPersonaTemplates}
          description={api.listPersonaTemplates ? "自己填写名字和性格，或从模板开始" : "起个名字，写写平时怎么相处"}
          onPress={() => {
            if (api.listPersonaTemplates) setPath("new");
            else if (canCreate) beginDetails("manual");
          }} />
        <Choice icon="folder-open-outline" title="带入已有家机"
          description={canConfigureConnection || onConnectAgent ? "导入人设与记忆，或连接已有服务"
            : supportsChatLogImport ? "导入角色卡或聊天记录" : "导入角色卡中的人设和记忆"}
          onPress={() => setPath("import")} />
      </>}
      {step === "entry" && (path === "import" || atLimit) && !existingCompanionId && onConnectAgent && (
        <Choice icon="terminal-outline" title="连接自己的电脑" description="用本地连接器把私聊交给 OpenClaw 或自建 Agent"
          note="可选择已有家机或新建家机" onPress={openAgentChoices} />
      )}

      {step === "entry" && atLimit && <Text accessibilityRole="alert" style={s.alert}>{COMPANION_LIMIT_MESSAGE}</Text>}
      {step === "entry" && !existingCompanionId && !atLimit && path === "new" && api.listPersonaTemplates && (
        <Choice icon="people-outline" pending={!rosterReady} title="挑一个模板" description="先看角色介绍，再决定是否使用" note="可改名"
          onPress={() => {
            setStep("templates");
            setTemplate(undefined);
            loadTemplates();
          }} />
      )}
      {step === "templates" && <>
        {busy && !templates && <DewdropLoader size="sm" accessibilityLabel="正在读取人设模板" />}
        {!busy && !templates && <BringButton label="重试读取模板" onPress={loadTemplates} />}
        {templates?.length === 0 && <Text style={s.body}>暂时没有可选模板。</Text>}
        {templates?.map(item => {
          const preview = templatePreview(item);
          const selected = template?.id === item.id;
          return <View key={item.id} style={s.field}>
            <Choice icon={preview.icon} title={item.title} description={preview.tag} quote={preview.opening}
              selected={selected} onPress={() => {
                if (pending.current || selected) return;
                setTemplate(item);
                setMessage("");
              }} />
            {selected && <GlassCard>
              <BringField label="名字" value={templateName} onChangeText={value => setTemplateNames(previous => ({ ...previous, [item.id]: value }))} editable={!busy} maxLength={200} />
              <BringButton label="核对模板资料" disabled={busy || !templateName.trim()}
                onPress={() => {
                  Keyboard.dismiss();
                  setMethod("card");
                  void run(() => submitCard({ ...item.card, data: {
                    name: templateName.trim(), description: preview.description, personality: preview.personality,
                    ...(preview.examples && { mes_example: preview.examples }),
                  } }, "templates"));
                }} />
            </GlassCard>}
          </View>;
        })}
      </>}
      {step === "entry" && (existingCompanionId || !atLimit) && options.filter(option => existingCompanionId ? option.id !== "external" : path === "new" ? option.id === "manual" : path === "import" && option.id === "card").map(option => (
        <Choice key={option.id} pending={!existingCompanionId && !rosterReady} icon={option.icon} title={existingCompanionId && option.id === "manual" ? "手动填写" : option.title}
          description={option.description} note={option.id === "manual" ? undefined : option.tags}
          onPress={() => beginDetails(option.id === "card" ? "card" : "manual")} />
      ))}

      {step === "entry" && supportsChatLogImport && (existingCompanionId || (path === "import" && !atLimit)) && (
        <Choice pending={!existingCompanionId && !rosterReady} icon={chatLogOption.icon} title={chatLogOption.title}
          description={chatLogOption.description} note={chatLogOption.tags} onPress={() => beginDetails("chat-log")} />
      )}

      {step === "entry" && !existingCompanionId && !atLimit && path === "import" && (canConfigureConnection || connectionPending) && options
        .filter(option => option.id === "external").map(option => (
          <Choice key={option.id} icon={option.icon} title={option.title} description={option.description} note={option.tags}
            pending={!rosterReady || !canConfigureConnection} onPress={() => { setMessage(""); setStep("external"); }} />
        ))}

      {step === "entry" && (existingCompanionId || canCreate) && savedImportId && <BringButton label="继续核对资料" secondary disabled={busy} onPress={resumeReview} />}

      {step === "agent-choice" && <>
        {!pendingAgentCreation && !atLimit && <Text style={s.label}>新建身份</Text>}
        {agentDraft && "name" in agentDraft && <BringButton label={`继续创建「${agentDraft.name}」`} secondary disabled={busy} onPress={resumeAgentCreation} />}
        {!atLimit && !pendingAgentCreation && <Choice pending={!canCreate} icon="person-add-outline" title="新建本地家机"
          description="下一步填写名称，不会更改已有家机。" onPress={() => { if (!pending.current) setStep("agent-identity"); }} />}
        {companions.length > 0 && <Text style={s.label}>已有身份</Text>}
        {resumedTarget && <Choice icon="terminal-outline" title={`继续接入「${resumedTarget.displayName}」`}
          badge={companionModeLabel(modes[resumedTarget.companionId]).split(" · ")[0]} description="继续已保存家机的配置"
          onPress={() => { if (!pending.current) setConfirm({ kind: "bind", companionId: resumedTarget.companionId }); }} />}
        {companions.filter(item => item.companionId !== resumedTarget?.companionId).map(item => <Choice key={item.companionId} icon="person-outline" title={item.displayName}
          leading={<StableAvatar entityId={item.companionId} name={item.displayName} uri={item.avatar} role="companion" size={38} />}
          badge={companionModeLabel(modes[item.companionId]).split(" · ")[0]}
          description={item.companionId === currentCompanionId ? "当前小家家机" : item.handle ? `@${item.handle}` : "绑定前会再次确认"}
          onPress={() => { if (!pending.current) setConfirm({ kind: "bind", companionId: item.companionId }); }} />)}
      </>}

      {step === "agent-identity" && <GlassCard>
        <BringField label="家机显示名称" placeholder="输入新家机的名称" value={agentName}
          onChangeText={setAgentName} editable={!busy} maxLength={200} />
        <BringButton label="保存新家机并继续" disabled={busy || !agentNameReady} onPress={createAgentIdentity} />
        {agentDraft && "name" in agentDraft && <BringButton label={`重试保存「${agentDraft.name}」`} secondary disabled={busy} onPress={resumeAgentCreation} />}
      </GlassCard>}

      {step === "external" && <>
        <GlassCard>
          <BringField label="家机名称" placeholder="请输入家机名称" value={extName} onChangeText={setExtName} editable={!busy} maxLength={40} />
          <BringField label="完整接口地址（HTTPS）" placeholder="请输入完整 HTTPS 接口地址" value={extEndpoint} onChangeText={value => { setExtEndpoint(value); setExtConsent(false); setMessage(""); }}
            editable={!busy} autoCapitalize="none" autoCorrect={false} />
          <Text style={s.hint}>填写可直接接收聊天请求的完整地址，包含接口路径。</Text>
          <BringField label="访问密钥（Bearer Token）" placeholder="选填" value={extToken} onChangeText={setExtToken}
            secureTextEntry editable={!busy} autoCapitalize="none" autoCorrect={false} autoComplete="off" />
        </GlassCard>
        <View style={{ borderRadius: 14, backgroundColor: ui.accentWash, paddingHorizontal: 14, paddingVertical: 11 }}>
          <Text style={{ fontSize: 13, color: ui.accentInk, lineHeight: 19 }}>
            连接成功后，聊天回复由你配置的外部服务提供；外部服务可能产生费用。
          </Text>
        </View>
        <Check label="我同意将近期聊天发给填写的外部接口，内容可能包含群聊中其他家机的消息及写日记用的聊天记录。" checked={extConsent}
          onPress={() => setExtConsent(prev => !prev)} disabled={busy} />
        {!canConfigureConnection && <Text style={s.hint}>当前无法配置自建连接，请稍后重试。</Text>}
        <BringButton label={busy ? "正在测试…" : createdExternal ? "重试连接" : "保存家机并测试连接"}
          disabled={busy || !canConfigureConnection || !extName.trim() || !extEndpoint.trim() || !extConsent}
          onPress={submitExternal} />
        {createdExternal && <Text style={s.hint}>「{createdExternal.displayName}」已保存，外部连接还未启用。</Text>}
        {createdExternal && (
          <BringButton label="保留家机，稍后再连接" secondary disabled={busy} onPress={back} />
        )}
      </>}

      {step === "details" && <GlassCard>
        {method === "manual" ? <>
          <BringField label="名字" placeholder="平时怎么称呼对方？" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
          <BringField label="简介（选填）" placeholder="例如，我们在大学摄影社认识，周末常去拍照。" value={description} onChangeText={setDescription} editable={!busy} multiline />
          <BringField label="性格（选填）" placeholder="例如，平时爱开玩笑，我说正事时会先听完。" value={personality} onChangeText={setPersonality} editable={!busy} multiline />
          <BringButton label="预览资料" disabled={busy || !name.trim()}
            onPress={() => void run(() => inspect(JSON.stringify({ name: name.trim(), description, personality })))} />
        </> : method === "chat-log" ? <>
          <BringButton label="选择聊天记录文件" secondary disabled={busy} onPress={pickChatLogFile} />
          <Text style={s.body}>支持 WeFlow JSON/ChatLab、留痕 CSV、QQChatExporter、Telegram JSON、WhatsApp txt 或纯文本（4.5 MB 以内）。识别和生成时会将整份记录发给平台。请先移除敏感信息。平台不保存原始记录，审核草稿可能包含真实对话。</Text>
          {chatLogFile ? <View style={s.fileRow}>
            <View style={s.flex}>
              <Text numberOfLines={1} style={s.label}>{chatLogFile.name}</Text>
              <Text style={s.note}>{chatLogFile.size < 1024 ? `${chatLogFile.size} B` : `${(chatLogFile.size / 1024).toFixed(1)} KB`}</Text>
            </View>
            <GlassIcon icon="close" label="清除已选聊天记录" disabled={busy} onPress={() => {
              resetChatLog();
            }} />
          </View> : <BringField label="粘贴聊天记录" placeholder="粘贴导出文件内容或聊天记录文本" value={chatLogText}
            onChangeText={value => {
              resetChatLog();
              setChatLogText(value);
            }}
            editable={!busy} multiline scrollEnabled style={s.pasteInput} autoCapitalize="none" autoCorrect={false} />}
          <Check label="我已获得相关人员同意，允许上传记录并提取说话习惯和示例"
            checked={logConsent} disabled={busy || !chatLogSourceText.trim()} onPress={() => setLogConsent(!logConsent)} />
          {!chatLogSpeakers ? (
            <BringButton label="上传并识别说话人" disabled={busy || !logConsent || !chatLogSourceText.trim()} onPress={identifyChatLogSpeakers} />
          ) : <>
            <Text style={s.label}>
              已识别 {formatChatLogFormatLabel(chatLogSpeakers.format)} · 共 {chatLogSpeakers.messages} 条消息
            </Text>
            <Text style={s.hint}>请选择说话人，至少需要 {CHAT_LOG_MIN_MESSAGES} 条有效文字消息。</Text>
            {chatLogSpeakers.speakers.map(speaker => (
              <Choice
                key={speaker.id}
                icon="person-outline"
                title={speaker.name}
                badge={speaker.self ? "导出者本人" : undefined}
                description={`${speaker.messages} 条消息`}
                selected={selectedSpeakerId === speaker.id}
                onPress={() => {
                  if (!pending.current) setSelectedSpeakerId(speaker.id);
                }}
              />
            ))}
            <BringField
              label="家机名字（选填）"
              placeholder={`默认使用「${selectedSpeaker?.name ?? "记录中的名字"}」`}
              value={chatLogName}
              onChangeText={setChatLogName}
              editable={!busy}
              maxLength={200}
            />
            <BringButton
              label="生成家机资料"
              disabled={busy || !canGenerate}
              onPress={submitChatLogImport}
            />
          </>}
        </> : <>
          <BringButton label="选择角色卡文件" secondary disabled={busy} onPress={pickFile} />
          <Text style={s.body}>目前支持 JSON 角色卡。私密记忆库不会导入。请先移除密码、密钥和私人聊天记录。</Text>
          {missingName && <BringField label="家机名字" placeholder="请补填家机名字" value={importName}
            onChangeText={setImportName} editable={!busy} maxLength={200} />}
          {file ? <View style={s.fileRow}>
            <View style={s.flex}>
              <Text numberOfLines={1} style={s.label}>{file.name}</Text>
              <Text style={s.note}>{file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`}</Text>
            </View>
            <GlassIcon icon="close" label="清除已选文件" disabled={busy} onPress={() => {
              setFile(undefined);
              setImportName("");
              setMissingName(false);
              setMessage("");
            }} />
          </View> : <BringField label="粘贴角色卡" placeholder="粘贴角色卡内容" value={raw}
            onChangeText={value => { setRaw(value); setMessage(""); setImportName(""); setMissingName(false); }}
            editable={!busy} multiline scrollEnabled style={s.pasteInput} autoCapitalize="none" autoCorrect={false} />}
          <BringButton label="核对角色卡" disabled={busy || !(file?.text ?? raw).trim()}
            onPress={() => { Keyboard.dismiss(); void run(() => inspect(file?.text ?? raw)); }} />
        </>}
      </GlassCard>}

      {step === "review" && <>
        {review?.confirmExamples && <Text style={s.body}>示例可能含真实对话，请核对后再勾选。未勾选的示例不会写入家机。</Text>}
        {review?.chatLog && <Text style={s.body}>
          已从 {formatChatLogFormatLabel(review.chatLog.format)} 中整理 {review.chatLog.messages} 条消息、{review.chatLog.examples} 组真实对话。
        </Text>}
        {existingCompanionId && <Text style={s.body}>
          名字会随本次导入更新。勾选的人设项会替换原内容，未勾选的保持不变。
        </Text>}
        {existingCompanionId && candidates.some(item => item.field === "worldEntry" || item.field === "memory") &&
          <Text style={s.body}>已有内容和新条目合计，记忆最多 {MEMORY_LIMIT} 条，世界书最多 {WORLD_LIMIT} 条。可取消勾选不需要的条目。</Text>}
        {candidates.map(item => <GlassCard key={item.id}>
          <Text style={s.label}>{labels[item.field] ?? "资料"}</Text>
          <Text style={s.body}>{item.approvable && item.value != null
            ? formatCandidatePreview(item.field, item.value)
            : "该项未通过检查，无法带入。"}</Text>
          {item.approvable && item.value != null && item.id !== required?.id && <Check label={existingCompanionId ? "导入这项" : "保留这项"} checked={selected.includes(item.id)}
            onPress={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])}
            disabled={busy} />}
        </GlassCard>)}
        {review && review.findings.length > 0 && <Text style={s.body}>有 {review.findings.length} 项检查提示。敏感内容和额外资料不会带入。</Text>}
        {!required && <Text accessibilityRole="alert" style={s.body}>请返回修改名字，再提交核对。</Text>}
        <BringButton label={existingCompanionId ? "确认更新" : "下一步"} disabled={busy || !required}
          onPress={existingCompanionId ? () => approve() : () => setStep("reply")} />
      </>}

      {step === "reply" && <>
        <View accessibilityRole="radiogroup" style={s.replyOptions}>
          <Choice icon="cloud-outline" title="平台托管" badge="默认" selected={!selectedConnection}
            description="使用平台提供的模型，无需填写密钥"
            note="可用模型和额度以当前账号状态为准"
            onPress={() => { if (!pending.current) setConnectionKind(undefined); }} />
          {(canConfigureConnection || connectionPending) && <Choice pending={!canConfigureConnection} icon="key-outline" title="自带 API Key" selected={connectionKind === "key"}
            description="填写你自己的服务商密钥，使用个人账号额度"
            note="支持常用服务商 · 3 步测试启用"
            onPress={() => { if (!pending.current) setConnectionKind("key"); }} />}
        </View>
        <BringButton label={selectedConnection ? "创建并配置密钥" : "完成入驻"} disabled={busy || !required}
          onPress={() => approve(selectedConnection)} />
      </>}

      {busy && <DewdropLoader size="sm" accessibilityLabel="正在处理家机资料" />}
      {message !== "" && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.alert}>{message}</Text>}
      {(step === "entry" || step === "agent-choice") && !rosterReady && !existingCompanionId &&
        <BringButton label="刷新已有家机名单" secondary disabled={busy} onPress={reloadRoster} />}
    </KeyboardSafeFormView>

    <BottomSheet visible={help} title="我该选哪一种？" onClose={() => setHelp(false)}>
      <ScrollView contentContainerStyle={s.helpContent}>
        {onConnectAgent && <View style={s.helpItem}>
          <Text accessibilityRole="header" style={s.helpTitle}>本地 Agent 接入</Text>
          <Text style={s.helpBody}>适合已经使用 OpenClaw 或其他自建 Agent 的用户。平台身份用于接收私聊。</Text>
        </View>}
        {supportsChatLogImport && <View style={s.helpItem}>
          <Text accessibilityRole="header" style={s.helpTitle}>{chatLogOption.title}</Text>
          <Text style={s.helpBody}>{chatLogOption.help}</Text>
        </View>}
        {options.filter(option => option.id !== "external" || (!existingCompanionId && canConfigureConnection)).map(option => (
          <View key={option.id} style={s.helpItem}>
            <Text accessibilityRole="header" style={s.helpTitle}>{option.title}</Text>
            <Text style={s.helpBody}>{option.help}</Text>
          </View>
        ))}
      </ScrollView>
    </BottomSheet>
    <GlassConfirmSheet visible={!!confirm} title={confirm?.kind === "partial" ? "核对导入范围" : confirm?.kind === "bind" ? "确认接入对象" : "有未保存的更改"}
      message={confirm?.kind === "partial" ? confirm.message : confirm?.kind === "bind"
        ? bindTarget ? `将为「${bindTarget.displayName}」打开本地 Agent 配置。保存完整私聊权限后，新私聊会由该连接器接收。` : "这位家机已不在列表中，请返回重新选择。"
        : createdExternal ? "家机已保存。离开会放弃未启用的外部连接配置，家机会保留在列表中。"
          : "离开会放弃本次编辑。你也可以留在此页继续填写。"}
      confirmLabel={confirm?.kind === "partial" ? "继续核对" : confirm?.kind === "bind" ? (bindTarget ? "配置此家机" : "返回列表") : saveFromExit ? "保存并继续" : "放弃更改"}
      discardLabel={saveFromExit ? "放弃更改" : undefined} onDiscard={() => { setConfirm(undefined); leaveStep(true); }}
      cancelLabel={confirm?.kind === "bind" ? "取消" : "继续编辑"} danger={confirm?.kind === "exit" && !saveFromExit}
      onClose={() => setConfirm(undefined)}
      onConfirm={() => {
        setConfirm(undefined);
        if (confirm?.kind === "partial") void run(() => submitCard(confirm.card, "details"));
        else if (confirm?.kind === "exit") { if (saveFromExit) saveFromExit(); else leaveStep(true); }
        else if (bindTarget) onConnectAgent?.(bindTarget.companionId);
      }} />
  </>;
}

function importMessage(error: unknown, updating = false): string {
  if (error instanceof ApiProblemError) {
    if (error.code === "COMPANION_LIMIT") return COMPANION_LIMIT_MESSAGE;
    if (error.code === "IMPORT_NAME_REQUIRED") return "请先给家机填一个名字。";
    if (error.status === 413) return "角色卡超过 256 KB，请删减后再试。";
    if (error.status === 415 || error.status === 400) return "这份资料无法读取，请检查名字与内容格式。";
    if (error.status === 404) return "这次审核已不可用，请返回重新核对资料。";
    if (updating && error.status === 409 && error.code === "INVALID_STATE") {
      return "更新未完成。请检查审核状态或减少勾选的记忆、世界书条目后再试。";
    }
    if (error.status === 409) return "审核状态已经变化，请返回重新核对资料。";
  }
  return safeClientMessage(error).title;
}
