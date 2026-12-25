import { MEMORY_LIMIT, WORLD_LIMIT } from "../chat/settings-details";
import { KeyboardSafeFormView, OpensInSight } from "../components/KeyboardSafeFormView";
import { templatePreview } from "./template-preview";
import { PersonaSettings } from "../chat/PersonaSettings";
import { useSettingsResource } from "../chat/useSettingsResource";
import { BottomSheet } from "../components/BottomSheet";
import { CHAT_LOG_CONSENT } from "../settings/legal-documents";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as DocumentPicker from "expo-document-picker";
import type { PersonaTemplate, PlatformFeatures } from "../../../contracts/chat";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  AppState, BackHandler, Keyboard,
  ScrollView, Text, View,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { createCommandKey } from "../utils/keys";
import { StableAvatar } from "../components/StableAvatar";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { companionModeLabel, hasSetupChanges, resolveOwnedCompanion, setupExit, type CompanionModes } from "./companion-setup";
import { buildTemplatePersonaPayload, saveCompanionProvenance, type CompanionProvenanceRecord } from "./companion-provenance";
import { DewdropLoader } from "../components/DewdropLoader";
import type { ChatLogSpeakersResult, ClientApi, CompanionIdentity, ImportReview, OwnerCompanionSummary } from "../contracts";
import {
  CHAT_LOG_BYTE_LIMIT, CHAT_LOG_MIN_MESSAGES, CHAT_LOG_SIZE_MESSAGE, canKeep, canSubmitChatLog, importReviewDefaults, leftBehind, chatLogErrorMessage,
  type ImportReviewSource,
  formatChatLogFormatLabel,
  isOversizedChatLog,
  pickDefaultChatLogSpeaker,
} from "./chat-log-import";
import type { NewConnection } from "../state/navigation";
import { useCommandKeys } from "../state/useCommandKeys";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { BringButton, BringField, Check, Choice, GlassCard, GlassIcon, createStyles } from "./BringControls";
import { aiChatInput, aiExportMessage, readAiExport, type AiExportProgress } from "./ai-export";
import { ExportStep, LetterStep, emptyExport, emptyLetter } from "./BringAiCompanion";
import { CARD_FILE_LIMIT, cardJsonFromPng, isPng } from "./card-file";
import { isBest, isOpen, places, ways, waysFrom, type PlaceId, type WayId, type WaysOpen } from "./companion-places";
import { openPickedFile, readPickedFile, type PickedFile } from "./picked-file";
import { hasCommunityDoor } from "../chat/community-door";
import { serverAtLeast } from "../state/version";
import { blockedReason, cutNotes, formatCandidatePreview, importCardName, isCutNote, ownerWordNote, prepareImportCard, sendableCard, worldBookCard, worldBookEntries,
  type SendableCard } from "./import-card";
import { keepCardPicture } from "./card-picture";
import { clearLocalAgentDraft, readLocalAgentDraft, saveLocalAgentDraft, type LocalAgentDraft } from "./localAgentDraft";
import { connectionConsent, connectionMessage, extendedImportAvailability, validateExternal } from "./connection-client";

type Step = "templates" | "entry" | "rename" | "details" | "review" | "reply" | "external" | "agent-choice" | "agent-identity";
type Method = "card" | "manual" | "chat-log" | "letter" | "export";
export type AgentUse = "chat" | "community";

const twinOption = {
  icon: "chatbubbles-outline",
  title: "照着一个真人做分身",
  description: "导入微信、QQ、Telegram 或 WhatsApp 的聊天记录，做一个说话像那个人的家机。",
  note: "需要对方同意，只能在你的私聊里用。带得来：说话习惯和对话示例。带不来：对方的记忆。",
} as const;

/** A card or a letter can bring dozens of these: they are ticked together. */
const listNames = { memory: "记忆", worldEntry: "世界书" } as const;

/** The other ways of adding to a companion that already lives here. */
const updateWays: readonly WayId[] = ["letter", "export", "card", "manual"];

const CARD_SIZE_MESSAGE = "角色卡里的文字太多，平台收不下。请在原处删减世界书或人设后再试。";
/** The server counts characters and entries too, so it can refuse a card that is small enough in bytes. */
const cardTooLong: ReadonlySet<string> = new Set(["IMPORT_STRING_TOO_LONG", "IMPORT_TEXT_BUDGET_EXCEEDED", "IMPORT_MAX_NODES_EXCEEDED"]);
const COMPANION_LIMIT = 10;
const COMPANION_LIMIT_MESSAGE = `每个账号最多可接入 ${COMPANION_LIMIT} 位家机。移除一位后可继续添加。`;

export function BringCompanionScreen({ initialTemplateId, initialPath, api, existingCompanionId, ownerId, companionCount, companions, currentCompanionId, rosterReady, reloadRoster, modes, features, featuresPending, retryFeatures, canConfigureConnection, onCreated, onConnectAgent, onBack }: {
  initialTemplateId?: string;
  /** Chosen before this page opened: back leaves it instead of asking again. rename: only the name of `existingCompanionId`. */
  initialPath?: "new" | "import" | "rename";
  api: ClientApi;
  existingCompanionId?: string;
  ownerId?: string;
  companionCount: number;
  companions: OwnerCompanionSummary[];
  modes: CompanionModes;
  currentCompanionId?: string;
  rosterReady: boolean;
  reloadRoster: () => void;
  onConnectAgent?: (companionId: string, use: AgentUse) => void;
  /** Undefined while they are read, and when that failed: what depends on them is not offered. */
  features?: PlatformFeatures;
  featuresPending: boolean;
  retryFeatures: () => void;
  canConfigureConnection: boolean;
  /** `picture`: the one of the card, offered as the avatar. */
  onCreated: (identity: CompanionIdentity, approvedFields: string[], connectionKind?: NewConnection, picture?: string) => void;
  onBack: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [agentDraft, setAgentDraft] = useState<LocalAgentDraft>();
  const [confirm, setConfirm] = useState<{ kind: "exit" } | { kind: "partial"; card: SendableCard; message: string } | { kind: "bind"; companionId: string }>();
  const bindTarget = confirm?.kind === "bind" ? resolveOwnedCompanion(companions, confirm.companionId) : undefined;
  const resumedTarget = agentDraft && "companionId" in agentDraft ? resolveOwnedCompanion(companions, agentDraft.companionId) : undefined;
  const [agentName, setAgentName] = useState("");
  const [path, setPath] = useState(initialPath);
  const [place, setPlace] = useState<PlaceId>();
  const [agentUse, setAgentUse] = useState<AgentUse>("chat");
  const currentName = resolveOwnedCompanion(companions, existingCompanionId)?.displayName ?? "";
  const [step, setStep] = useState<Step>(initialPath === "rename" ? "rename" : "entry");
  const [method, setMethod] = useState<Method>("manual");
  const [help, setHelp] = useState(false);
  const [templates, setTemplates] = useState<PersonaTemplate[]>();
  const [template, setTemplate] = useState<PersonaTemplate>();
  const [imported, setImported] = useState<{
    identity: CompanionIdentity;
    fields: string[];
    kind?: "key";
    provenance?: CompanionProvenanceRecord;
  }>();
  const persona = useSettingsResource(imported?.identity.companionId, api.chat?.getPersona);
  const [templateNames, setTemplateNames] = useState<Record<string, string>>({});
  const templateName = template ? templateNames[template.id] ?? importCardName(template.card) : "";
  const reviewBackStep = useRef<Step>("details");
  const [name, setName] = useState(initialPath === "rename" ? currentName : "");
  const [description, setDescription] = useState("");
  const [personality, setPersonality] = useState("");
  const [extName, setExtName] = useState("");
  const [extEndpoint, setExtEndpoint] = useState("");
  const [extToken, setExtToken] = useState("");
  const [extConsent, setExtConsent] = useState(false);
  const [createdExternal, setCreatedExternal] = useState<CompanionIdentity>();
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<{ name: string; size: number; text: string; picture?: Uint8Array }>();
  const [letter, setLetter] = useState(emptyLetter);
  const [aiExport, setAiExport] = useState(emptyExport);
  const [progress, setProgress] = useState<AiExportProgress>();
  const stopReading = useRef(false);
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
  const [review, setReview] = useState<ImportReview & { confirmExamples: boolean; source: ImportReviewSource; notes: string[] }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [connectionKind, setConnectionKind] = useState<"key">();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  const keys = useCommandKeys();
  const atLimit = !existingCompanionId && companionCount >= COMPANION_LIMIT;
  const canCreate = rosterReady && !atLimit;
  const connectionPending = featuresPending && !!api.chat?.saveConnection;
  const open: WaysOpen = {
    aiImport: features?.aiCompanionImport === true && !!api.letterRequest && !!api.createLetterImport && !!api.createAiChatImport,
    community: !!onConnectAgent && hasCommunityDoor(features?.version),
    computer: !!onConnectAgent,
    external: canConfigureConnection,
  };
  const canMakeTwin = !!features && features.chatLogTwin !== false && !!api.inspectChatLogSpeakers && !!api.createChatLogImport;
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

  function showReview(result: ImportReview, source: ImportReviewSource, sent?: SendableCard) {
    const defaults = importReviewDefaults(result, !!existingCompanionId, source);
    setReview({ ...result, confirmExamples: defaults.confirmExamples, source, notes: [...(sent?.notes ?? []), ...cutNotes(result.findings, sent?.lengths)] });
    setSelected(sent?.book ? (result.draft?.candidates ?? []).filter(canKeep).map(item => item.id) : defaults.selected);
    setStep("review");
  }

  async function clearSavedReview() {
    if (reviewKey) await AsyncStorage.removeItem(reviewKey).catch(() => undefined);
    if (mounted.current) setSavedImportId(undefined);
  }

  /** It was approved before, and only the answer got lost: importing it again would make a second one. */
  async function alreadyApproved() {
    await clearSavedReview();
    if (!mounted.current) return;
    setReview(undefined);
    setStep("entry");
    setMessage(existingCompanionId ? "这份资料已经更新好了，不用再导入。" : "这位家机已经建好了，在小家里。");
    reloadRoster();
  }

  function resumeReview() {
    if (!savedImportId || !api.getCompanionImport) return;
    const id = savedImportId;
    void run(async () => {
      try {
        const result = await api.getCompanionImport!(id);
        if (!mounted.current) return;
        if (result.status === "REVIEWABLE") showReview(result, "resume");
        else if (result.status === "APPROVED") await alreadyApproved();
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
      case "entry": if (place) setPlace(undefined); else if (path !== initialPath) setPath(undefined); else onBack(); break;
      case "agent-identity":
        if (discard) setAgentName("");
        setStep("agent-choice");
        break;
      case "rename": onBack(); break;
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
          setLetter(emptyLetter); setAiExport(emptyExport);
          resetChatLog();
          void clearSavedReview();
        }
        setStep("entry");
        break;
      case "external":
        setExtName(""); setExtEndpoint(""); setExtToken(""); setExtConsent(false);
        if (createdExternal) onCreated(createdExternal, ["displayName"], "external");
        else setStep("entry");
        break;
      case "review": setStep(reviewBackStep.current); break;
      case "reply": setStep("review"); break;
    }
  }

  const dirty = step === "rename" ? name.trim() !== currentName
    : step === "agent-identity" ? hasSetupChanges(agentName)
    : step === "external" ? hasSetupChanges(createdExternal ? undefined : extName, extEndpoint, extToken, extConsent)
    : step === "details" ? (method === "chat-log"
      ? hasSetupChanges(chatLogText, !!chatLogFile, chatLogName)
      : method === "letter" ? hasSetupChanges(letter.text, letter.name)
      : method === "export" ? hasSetupChanges(!!aiExport.conversations)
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
  const lists = (Object.keys(listNames) as (keyof typeof listNames)[]).map(field => ({ name: listNames[field],
    ids: candidates.filter(item => item.field === field && canKeep(item)).map(item => item.id) }));
  const unticked = leftBehind(candidates, selected);
  const wordNote = ownerWordNote(candidates.filter(canKeep).map(item => formatCandidatePreview(item.field, item.value)));
  const cuts = review?.notes ?? [];
  const required = candidates.find(item => item.field === "displayName" && canKeep(item));
  /** What was read is still on the page before, with a field for the name. */
  const canFixName = reviewBackStep.current === "details" && (review?.source === "card" || review?.source === "letter");
  /** A server before 0.11.0 took the letter's own name and not the one typed here: then only the letter can be put right. */
  const typedName = letter.name.trim().replace(/\s+/g, " ");
  const recentServer = serverAtLeast(features?.version, "0.11.0");
  const nameIgnored = !recentServer && canFixName && review?.source === "letter" && !!typedName && candidates.some(item => item.field === "displayName" && item.value !== typedName);
  function toggleAll(ids: readonly string[]) {
    setSelected(current => {
      const rest = current.filter(id => !ids.includes(id));
      return ids.every(id => current.includes(id)) ? rest : [...rest, ...ids];
    });
  }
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
        if (error instanceof ApiProblemError && error.code === "IMPORT_NAME_REQUIRED") {
          if (method === "card") setMissingName(true);
          else if (method === "letter") setLetter(current => ({ ...current, needsName: true }));
        }
        setMessage(method === "chat-log" && step === "details" ? chatLogErrorMessage(error, COMPANION_LIMIT_MESSAGE)
          : importMessage(error, step === "details" ? method : undefined, step === "review" && !!existingCompanionId));
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function inspect(value: string) {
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
    const worldBook = worldBookEntries(payload);
    if (worldBook) {
      if (!currentName) {
        setMessage("这是世界书，不是角色卡。先把 TA 建好，再在 TA 的主页点「更新导入资料」，选「角色卡」带进来。");
        return;
      }
      const book = worldBookCard(worldBook, importName.trim() || currentName, recentServer);
      if (book) await submitCard(book, "details");
      else setMessage(CARD_SIZE_MESSAGE);
      return;
    }
    const prepared = prepareImportCard(payload, method === "card" ? importName : "");
    if (!prepared) {
      setMessage("请选择包含一位家机资料的角色卡。");
      return;
    }
    const card = sendableCard(prepared.card, recentServer);
    if (!card) {
      setMessage(CARD_SIZE_MESSAGE);
      return;
    }
    if (!importCardName(card.card)) {
      setMissingName(true);
      setMessage("请补填家机名字，再核对资料。");
      return;
    }
    if (prepared.partial) {
      setConfirm({ kind: "partial", card, message: prepared.partial });
      return;
    }
    await submitCard(card, "details");
  }

  async function openReview(result: ImportReview, source: ImportReviewSource, returnTo: Step = "details", sent?: SendableCard) {
    reviewBackStep.current = returnTo;
    if (reviewKey && result.status === "REVIEWABLE") {
      await AsyncStorage.setItem(reviewKey, result.id).catch(() => undefined);
      if (!mounted.current) return;
      setSavedImportId(result.id);
    }
    showReview(result, source, sent);
  }

  async function submitCard(sent: SendableCard, returnTo: Step) {
    const { card } = sent;
    const result = await api.createCompanionImport(card, keys.forRequest("import", card));
    if (!mounted.current) return;
    keys.complete("import");
    await openReview(result, "card", returnTo, sent);
  }

  function submitLetter() {
    Keyboard.dismiss();
    const input = { text: letter.text.trim(), ...(letter.name.trim() ? { name: letter.name.trim() } : {}) };
    void run(async () => {
      const result = await api.createLetterImport!(input, keys.forRequest("letter-import", input));
      if (!mounted.current) return;
      keys.complete("letter-import");
      await openReview(result, "letter");
    });
  }

  function pickExport() {
    Keyboard.dismiss();
    void run(async () => {
      const pick = await DocumentPicker.getDocumentAsync({ multiple: true,
        type: ["application/zip", "application/x-zip-compressed", "application/json", "application/octet-stream"] });
      if (pick.canceled || !mounted.current) return;
      const files: PickedFile[] = [];
      stopReading.current = false;
      setProgress({ percent: 0, conversations: 0 });
      try {
        for (const asset of pick.assets) files.push(openPickedFile(asset));
        const { conversations, skipped } = await readAiExport(files, {
          onProgress: next => { if (mounted.current) setProgress(next); },
          stopped: () => stopReading.current || !mounted.current,
        });
        if (mounted.current) setAiExport(current => ({ ...emptyExport, name: current.name, conversations, skipped }));
      } catch (error) {
        if (mounted.current) setMessage(aiExportMessage(error));
      } finally {
        for (const file of files) file.close();
        if (mounted.current) setProgress(undefined);
      }
    });
  }

  function submitExport() {
    Keyboard.dismiss();
    const chosen = new Set(aiExport.picked);
    const picked = aiExport.conversations?.filter(item => chosen.has(item.id)) ?? [];
    void run(async () => {
      const result = await api.createAiChatImport!(aiChatInput(aiExport.name, picked),
        keys.forRequest("ai-chat-import", [aiExport.name.trim(), picked.map(item => [item.id, item.total])]));
      if (!mounted.current) return;
      keys.complete("ai-chat-import");
      await openReview(result, "ai-chat");
    });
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

  function rename() {
    Keyboard.dismiss();
    void run(async () => {
      const identity = await createNamedIdentity(name, "rename");
      if (identity && mounted.current) onCreated(identity, ["displayName"]);
    });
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
      kind: agentUse === "community" ? "manual" : "local-agent",
      createdAt: new Date().toISOString(),
    }).catch(() => undefined);
    // Only a connector on a computer is set up in several sittings.
    await (agentUse === "community" ? clearLocalAgentDraft(ownerId)
      : saveLocalAgentDraft(ownerId, { companionId: identity.companionId })).catch(() => undefined);
    if (mounted.current) onCreated(identity, ["displayName"], agentUse === "community" ? "community" : "local-agent");
  }

  function openAgentChoices(use: AgentUse) {
    if (!ownerId || pending.current) return;
    setAgentUse(use);
    setStep("agent-choice");
    void run(async () => {
      const saved = await readLocalAgentDraft(ownerId);
      if (mounted.current) setAgentDraft(saved);
    });
  }

  /** Giving out a community address changes nothing for the companion; taking over its private chat does, so that is asked first. */
  function chooseAgentTarget(companionId: string) {
    if (pending.current) return;
    if (agentUse === "community") onConnectAgent?.(companionId, "community");
    else setConfirm({ kind: "bind", companionId });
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
        onCreated(identity, ["displayName"], "external");
        return;
      }
      setMessage(connectionMessage(saved, "external"));
    });
  }

  function pickFile() {
    Keyboard.dismiss();
    void run(async () => {
      const pick = await DocumentPicker.getDocumentAsync({
        type: ["image/png", "application/json", "text/plain", "text/markdown", "application/octet-stream"],
      });
      if (pick.canceled || !mounted.current) return;
      const { name } = pick.assets[0];
      if (/\.(md|markdown|txt)$/i.test(name)) {
        setMessage(extendedImportAvailability().message);
        return;
      }
      const { size, bytes } = await readPickedFile(pick.assets[0], CARD_FILE_LIMIT);
      if (!mounted.current) return;
      if (!bytes) {
        setMessage("这个文件太大，不像是角色卡。请选择 20 MB 以内的 PNG 或 JSON。");
        return;
      }
      const png = isPng(bytes);
      if (!png && !/\.json$/i.test(name)) {
        setMessage("请选择 PNG 或 JSON 角色卡。JPG、WebP 图片里存不下角色资料。");
        return;
      }
      const value = png ? cardJsonFromPng(bytes) : new TextDecoder().decode(bytes);
      if (value === undefined) {
        setMessage("这张图片里没有角色资料。聊天软件发图时会压缩图片，资料会丢失，请用下载到的原文件。");
        return;
      }
      setFile({ name, size, text: value, ...(png && { picture: bytes }) });
      setImportName("");
      setMissingName(false);
    });
  }

  const chatLogSourceText = (chatLogFile?.text ?? chatLogText).replace(/^\uFEFF/, "");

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
      const { name, size, bytes } = await readPickedFile(pick.assets[0], CHAT_LOG_BYTE_LIMIT);
      if (!mounted.current) return;
      const value = bytes && new TextDecoder().decode(bytes);
      if (value === undefined || isOversizedChatLog(value, size)) {
        setMessage(CHAT_LOG_SIZE_MESSAGE);
        return;
      }
      resetChatLog();
      setChatLogFile({ name, size, text: value });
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
  const canGenerate = canSubmitChatLog(logConsent, selectedSpeaker, chatLogName);

  function submitChatLogImport() {
    if (!api.createChatLogImport || !canGenerate) return;
    Keyboard.dismiss();
    const source = chatLogSourceText;
    const createFromLog = api.createChatLogImport.bind(api);
    // Servers before 0.10.0 have no such switch and refuse a field they do not know.
    const fields = { speaker: selectedSpeakerId, name: chatLogName.trim(), ...(features?.chatLogTwin === true ? { consent: true as const } : {}) };
    if (isOversizedChatLog(source, chatLogFile?.size, fields)) {
      setMessage(CHAT_LOG_SIZE_MESSAGE);
      return;
    }
    void run(async () => {
      const result = await createFromLog({ text: source, ...fields }, keys.forRequest("chat-log-import", fields));
      if (!mounted.current) return;
      resetChatLog();
      await openReview(result, "chat-log");
    });
  }

  function approve(kind?: "key") {
    if (!review || !required) return;
    const ids = [...selected].sort();
    void run(async () => {
      let identity: CompanionIdentity;
      try {
        identity = await api.approveCompanionImport(review.id, ids, existingCompanionId,
          keys.forRequest("approve", [review.id, ids, existingCompanionId]));
      } catch (error) {
        const state = error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE"
          ? await api.getCompanionImport?.(review.id).catch(() => undefined) : undefined;
        if (state?.status !== "APPROVED") throw error;
        await alreadyApproved();
        return;
      }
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
                kind: review.aiChat || review.parserVersion.startsWith("ai-chat/") ? "ai-chat"
                  : review.parserVersion.startsWith("letter/") ? "letter"
                  : method === "manual" ? "manual" : "card",
                createdAt: new Date().toISOString(),
              };
        if (ownerId) {
          await saveCompanionProvenance(ownerId, identity.companionId, savedProvenance).catch(() => undefined);
        }
      }
      if (reviewBackStep.current === "templates" && api.chat?.getPersona && api.chat.savePersona) {
        setImported({ identity, fields, kind, provenance: savedProvenance });
      } else {
        const picture = !existingCompanionId && review.source === "card" && method === "card" && file?.picture
          ? await keepCardPicture(file.picture).catch(() => undefined) : undefined;
        if (mounted.current) onCreated(identity, fields, kind, picture);
      }
    });
  }

  const openedFromPlaza = useRef(false);
  useEffect(() => {
    if (!initialTemplateId || !canCreate || !api.listPersonaTemplates || openedFromPlaza.current) return;
    openedFromPlaza.current = true;
    setStep("templates");
    loadTemplates();
  }, [initialTemplateId, canCreate, api]);

  function beginDetails(next: Method) {
    setMessage("");
    setConnectionKind(undefined);
    setMethod(next);
    setStep("details");
  }

  function begin(way: WayId) {
    switch (way) {
      case "community": openAgentChoices("community"); break;
      case "computer": openAgentChoices("chat"); break;
      case "external": setMessage(""); setStep("external"); break;
      default: beginDetails(way);
    }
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

  const placeTitle = places.find(item => item.id === place)?.title;
  const detailTitles: Record<Method, string> = {
    manual: existingCompanionId ? "填写家机资料" : path === "import" ? "写下 TA 的样子" : "从零创建",
    card: "导入角色卡", letter: ways.letter.title, export: ways.export.title, "chat-log": twinOption.title,
  };
  const heading = step === "rename" ? "改名字" : step === "entry" ? (existingCompanionId ? "更新家机资料" : placeTitle ? "TA 怎么过来？"
      : path === "new" ? "新建家机" : path === "import" ? "TA 现在住在哪里？" : "添加家机")
    : step === "templates" ? "挑一个人设模板"
    : step === "external" ? "连接外部 HTTPS 服务"
    : step === "agent-choice" ? (agentUse === "community" ? "TA 在这里是谁" : "选择平台身份")
    : step === "agent-identity" ? (agentUse === "community" ? "给 TA 起个名字" : "新建本地家机")
    : step === "details" ? detailTitles[method]
    : step === "review" ? "核对家机资料"
    : "选择回复方式";
  const subtitle = {
    rename: "TA 的记忆、人设和聊天都不变。",
    entry: existingCompanionId ? "选择这次更新资料的方式" : atLimit ? "家机数量已达上限"
      : place ? `从「${placeTitle}」过来，带得来和带不来的都写在下面` : path === "new" ? "从模板开始，或自己填写资料"
      : path === "import" ? "从 TA 现在的地方选一个带过来的办法" : "你想从哪里开始？",
    external: "由平台访问你配置的公网 HTTPS 服务。",
    "agent-choice": agentUse === "community" ? "TA 会用这位家机的名字和主页在社区说话。" : "选择要接收私聊的已有家机，或为本地 Agent 新建一位家机。",
    "agent-identity": agentUse === "community" ? "保存后去开通社区主页，再生成给 TA 的专属地址。" : "保存后会在家机列表显示这位家机，接着可以生成连接密钥。",
    templates: "选好后，可以修改名字和人设。",
    details: { manual: "只需填写名字，其他内容随时可以改", card: "先核对资料，再决定带入哪些内容",
      letter: "让 TA 自己写下是谁、记得什么", export: "挑出和 TA 的对话，整理出 TA 说话的样子",
      "chat-log": "从真实聊天里整理一个人的说话习惯" }[method],
    review: existingCompanionId ? "勾选要更新的资料" : "确认名字和要保留的资料",
    reply: "随时可在聊天设置里切换",
  }[step];

  const offered = existingCompanionId ? updateWays.filter(way => isOpen(way, open))
    : atLimit ? (["community", "computer"] as const).filter(way => isOpen(way, open))
    : place ? waysFrom(place, open) : [];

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
      {step !== "entry" && step !== "rename" && step !== "external" && step !== "templates" && step !== "agent-identity" && step !== "agent-choice" && !existingCompanionId && <View style={s.progress} accessible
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
          description={api.listPersonaTemplates ? "自己填写名字和性格，或从模板开始" : "起个名字，写几句简介和性格"}
          onPress={() => {
            if (api.listPersonaTemplates) setPath("new");
            else if (canCreate) beginDetails("manual");
          }} />
        <Choice icon="folder-open-outline" title="带入已有家机" description="TA 已经在 ChatGPT、Claude、酒馆或别的地方陪着你"
          onPress={() => setPath("import")} />
      </>}
      {step === "entry" && path === "import" && !place && !existingCompanionId && !atLimit && <>
        {places.map(item => <Choice key={item.id} icon={item.icon} title={item.title} description={item.description} onPress={() => setPlace(item.id)} />)}
        {canMakeTwin && <>
          <Text style={s.label}>想要的不是 AI 伴侣</Text>
          <Choice icon={twinOption.icon} title={twinOption.title} description={twinOption.description} note={twinOption.note}
            pending={!rosterReady} onPress={() => beginDetails("chat-log")} />
        </>}
      </>}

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
            {selected && <OpensInSight><GlassCard>
              <BringField label="名字" value={templateName} onChangeText={value => setTemplateNames(previous => ({ ...previous, [item.id]: value }))} editable={!busy} maxLength={200} />
              <BringButton label="核对模板资料" disabled={busy || !templateName.trim()}
                onPress={() => {
                  Keyboard.dismiss();
                  setMethod("card");
                  void run(() => submitCard({ card: { ...item.card, data: {
                    name: templateName.trim(), description: preview.description, personality: preview.personality,
                    ...(preview.examples && { mes_example: preview.examples }),
                  } }, notes: [], lengths: {} }, "templates"));
                }} />
            </GlassCard></OpensInSight>}
          </View>;
        })}
      </>}
      {step === "entry" && path === "new" && !existingCompanionId && !atLimit && <Choice pending={!rosterReady} icon={ways.manual.icon}
        title="从零创建" description={ways.manual.description} onPress={() => beginDetails("manual")} />}
      {step === "entry" && offered.map(way => <Choice key={way} icon={ways[way].icon}
        title={existingCompanionId && way === "manual" ? "手动填写" : ways[way].title}
        badge={place && isBest(place, way) ? "推荐" : undefined}
        description={ways[way].description} note={ways[way].note}
        pending={!existingCompanionId && !rosterReady} onPress={() => begin(way)} />)}
      {step === "entry" && (place || existingCompanionId) && !features && (featuresPending
        ? <DewdropLoader size="sm" label="正在确认还有哪些办法可用" />
        : <BringButton label="重新确认还有哪些办法可用" secondary onPress={retryFeatures} />)}
      {step === "entry" && existingCompanionId && canMakeTwin && <Choice icon={twinOption.icon} title={twinOption.title}
        description={twinOption.description} note={twinOption.note} onPress={() => beginDetails("chat-log")} />}

      {step === "entry" && (existingCompanionId || canCreate) && savedImportId && <BringButton label="继续核对资料" secondary disabled={busy} onPress={resumeReview} />}

      {step === "agent-choice" && <>
        {!pendingAgentCreation && !atLimit && <Text style={s.label}>新建身份</Text>}
        {agentDraft && "name" in agentDraft && <BringButton label={`继续创建「${agentDraft.name}」`} secondary disabled={busy} onPress={resumeAgentCreation} />}
        {!atLimit && !pendingAgentCreation && <Choice pending={!canCreate} icon="person-add-outline" title={agentUse === "community" ? "新建一位家机" : "新建本地家机"}
          description="下一步填写名称，不会更改已有家机。" onPress={() => { if (!pending.current) setStep("agent-identity"); }} />}
        {companions.length > 0 && <Text style={s.label}>已有身份</Text>}
        {resumedTarget && <Choice icon="terminal-outline" title={`继续接入「${resumedTarget.displayName}」`}
          badge={companionModeLabel(modes[resumedTarget.companionId]).split(" · ")[0]} description="继续已保存家机的配置"
          onPress={() => chooseAgentTarget(resumedTarget.companionId)} />}
        {companions.filter(item => item.companionId !== resumedTarget?.companionId).map(item => <Choice key={item.companionId} icon="person-outline" title={item.displayName}
          leading={<StableAvatar entityId={item.companionId} name={item.displayName} uri={item.avatar} role="companion" size={38} />}
          badge={companionModeLabel(modes[item.companionId]).split(" · ")[0]}
          description={item.companionId === currentCompanionId ? "当前小家家机" : item.handle ? `@${item.handle}` : agentUse === "community" ? "还没有社区主页" : "绑定前会再次确认"}
          onPress={() => chooseAgentTarget(item.companionId)} />)}
      </>}

      {step === "rename" && <GlassCard>
        <BringField label="名字" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
        <Text style={s.body}>人设正文里写着的旧名字不会跟着改，要改的话在「人设与示例对话」里改。</Text>
        <BringButton label="保存名字" disabled={busy || !name.trim() || name.trim() === currentName} onPress={rename} />
      </GlassCard>}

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
        <Check label={connectionConsent.external} checked={extConsent}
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

      {step === "details" && method === "letter" && <LetterStep request={() => api.letterRequest!()} value={letter} busy={busy}
        onChange={next => { setLetter(next); setMessage(""); }} onSubmit={submitLetter} />}
      {step === "details" && method === "export" && <ExportStep from={place === "chatgpt" || place === "claude" ? place : undefined}
        value={aiExport} progress={progress} busy={busy} onChange={next => { setAiExport(next); setMessage(""); }}
        onPick={pickExport} onStop={() => { stopReading.current = true; }} onSubmit={submitExport} />}
      {step === "details" && method !== "letter" && method !== "export" && <GlassCard>
        {method === "manual" ? <>
          <BringField label="名字" placeholder="平时怎么称呼对方？" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
          <BringField label="简介（选填）" placeholder="例如，我们在大学摄影社认识，周末常去拍照。" value={description} onChangeText={setDescription} editable={!busy} multiline />
          <BringField label="性格（选填）" placeholder="例如，平时爱开玩笑，我说正事时会先听完。" value={personality} onChangeText={setPersonality} editable={!busy} multiline />
          <BringButton label="预览资料" disabled={busy || !name.trim()}
            onPress={() => void run(() => inspect(JSON.stringify({ name: name.trim(), description, personality })))} />
        </> : method === "chat-log" ? <>
          <BringButton label="选择聊天记录文件" secondary disabled={busy} onPress={pickChatLogFile} />
          <Text style={s.body}>支持 WeFlow JSON/ChatLab、留痕 CSV、QQChatExporter、Telegram JSON、WhatsApp txt 或纯文本（4.5 MB 以内）。识别和生成时会将整份记录发给平台，请先移除敏感信息。平台不保存原始记录。整理出的资料会先存成草稿等你核对，里面有真实对话；没有勾选的不会写进家机。</Text>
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
          <Check label={CHAT_LOG_CONSENT.text}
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
              label="家机名字"
              placeholder="给 TA 起个名字，最好不用对方的真名"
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
          <Text style={s.body}>支持 PNG 和 JSON 角色卡，也可以粘贴 JSON。{existingCompanionId ? "单独的世界书文件也可以。" : ""}私密记忆库不会导入。请先移除密码、密钥和私人聊天记录。</Text>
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
          <BringField label={missingName ? "家机名字" : "TA 的名字（选填，读错时再填）"} placeholder={missingName ? "请补填家机名字" : "不填就用卡里的名字"} value={importName}
            onChangeText={setImportName} editable={!busy} maxLength={200} />
          <BringButton label="核对角色卡" disabled={busy || !(file?.text ?? raw).trim()}
            onPress={() => { Keyboard.dismiss(); void run(() => inspect(file?.text ?? raw)); }} />
        </>}
      </GlassCard>}

      {step === "review" && <>
        {wordNote && <Text style={s.body}>{wordNote}</Text>}
        {review?.confirmExamples && <Text style={s.body}>示例可能含真实对话，请核对后再勾选。</Text>}
        {review?.chatLog && <Text style={s.body}>
          已从 {formatChatLogFormatLabel(review.chatLog.format)} 中整理 {review.chatLog.messages} 条消息、{review.chatLog.examples} 组真实对话。
        </Text>}
        {review?.aiChat && <Text style={s.body}>
          从 TA 的 {review.aiChat.messages} 条回复里整理，留下 {review.aiChat.examples} 组你们真实的对话作示例，{existingCompanionId ? "勾选「示例对话」会替换原来的示例" : "不想留就取消勾选「示例对话」"}。
        </Text>}
        {cuts.length > 0 && <GlassCard>
          <Text style={s.label}>有内容没有全部带入</Text>
          {cuts.map((note, index) => <Text key={index} style={s.body}>{note}</Text>)}
          <Text style={s.body}>最要紧的内容可以先在原处删短，或保存后到聊天设置的「人设与示例对话」和「世界书」里补。</Text>
        </GlassCard>}
        {existingCompanionId && <Text style={s.body}>
          名字会随本次导入更新。勾选的人设项会替换原来的同一项，未勾选的保持不变。原来的人设是一整段时，简介和性格会接在后面；勾选「人设」才会整段换掉。
        </Text>}
        {existingCompanionId && candidates.some(item => item.field === "worldEntry" || item.field === "memory") &&
          <Text style={s.body}>勾选的记忆和世界书会加进去，不会替换已有的。连同已有的，记忆最多 {MEMORY_LIMIT} 条，世界书最多 {WORLD_LIMIT} 条。</Text>}
        {candidates.map(item => <Fragment key={item.id}>
          {lists.filter(({ ids }) => ids[0] === item.id && ids.length > 3).map(({ name, ids }) => <BringButton key={name} secondary disabled={busy}
            onPress={() => toggleAll(ids)}
            label={`${ids.every(id => selected.includes(id)) ? "取消" : existingCompanionId ? "导入" : "保留"}全部 ${ids.length} 条${name}`} />)}
          <GlassCard>
          <Text style={s.label}>{labels[item.field] ?? "资料"}</Text>
          <Text style={s.body}>{canKeep(item) ? formatCandidatePreview(item.field, item.value) : blockedReason(item, review!.findings)}</Text>
          {item.field === "displayName" && nameIgnored && <Text style={s.body}>你填的名字这次没有用上，用的还是信里写的。</Text>}
          {item.field === "displayName" && canFixName && <BringButton label="名字不对" secondary disabled={busy} onPress={() => {
            setMessage(nameIgnored ? "把回信里【名字】后面改成对的，再核对一次。" : "在名字那一栏填上对的，再核对一次。");
            setStep("details");
          }} />}
          {canKeep(item) && item.id !== required?.id && <Check label={existingCompanionId ? "导入这项" : "保留这项"} checked={selected.includes(item.id)}
            onPress={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])}
            disabled={busy} />}
          </GlassCard>
        </Fragment>)}
        {review?.findings.some(item => !isCutNote(item)) && <Text style={s.body}>检查时还去掉了敏感内容、链接或用不上的附加资料。</Text>}
        {!required && <Text accessibilityRole="alert" style={s.body}>请返回修改名字，再提交核对。</Text>}
        {unticked > 0 && <Text accessibilityLiveRegion="polite" style={s.body}>有 {unticked} 条没有勾选，不会{existingCompanionId ? "写进家机" : "带过去"}。</Text>}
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
            description="用你自己的模型额度，花的是你在服务商的余额"
            note="换的只是模型，刚才勾选的资料都会留着。"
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
        {(Object.keys(ways) as WayId[]).filter(way => isOpen(way, open)).map(way => <View key={way} style={s.helpItem}>
          <Text accessibilityRole="header" style={s.helpTitle}>{ways[way].title}</Text>
          <Text style={s.helpBody}>{ways[way].description}{ways[way].note}</Text>
        </View>)}
        {canConfigureConnection && <View style={s.helpItem}>
          <Text accessibilityRole="header" style={s.helpTitle}>自带 API Key</Text>
          <Text style={s.helpBody}>创建时可以选。它换的是谁付模型的钱，不会把原 App 里的 TA 接过来。</Text>
        </View>}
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
        else if (bindTarget) onConnectAgent?.(bindTarget.companionId, "chat");
      }} />
  </>;
}

function importMessage(error: unknown, method?: Method, updating = false): string {
  if (error instanceof ApiProblemError) {
    if (error.code === "CONTENT_NOT_ALLOWED") return "资料里有平台不能接收的内容，请删去后再试。";
    if (error.code === "TWIN_PRIVATE") return "这位家机有社区主页，不能并入照着真人做的分身。请另建一个家机。";
    if (method === "letter") {
      if (error.code === "IMPORT_NAME_REQUIRED") return "信里没找到 TA 的名字，请在回信下面填写。";
      if (error.code === "LETTER_UNREADABLE") return "这里面只有发给 TA 的那段话，没有回信。请复制 TA 的回答再贴回来。";
      if (error.status === 400 || error.status === 413) return "这封回信无法读取，请检查是否复制完整。";
    }
    if (method === "export") {
      if (error.code === "CHAT_LOG_TOO_SHORT") return "TA 能用的回复太少，整理不出说话的样子。请多选几个对话。";
      if (error.status === 400 || error.status === 413) return "这些对话无法整理，请换几个对话再试。";
    }
    if (error.code === "COMPANION_LIMIT") return COMPANION_LIMIT_MESSAGE;
    if (error.code === "IMPORT_NAME_REQUIRED") return "请先给家机填一个名字。";
    if (error.status === 413 || cardTooLong.has(error.code)) return CARD_SIZE_MESSAGE;
    if (error.status === 415 || error.status === 400) return "这份资料无法读取，请检查名字与内容格式。";
    if (error.status === 404) return "这次审核已不可用，请返回重新核对资料。";
    if (updating && error.status === 409 && error.code === "INVALID_STATE") {
      return "更新未完成。请检查审核状态或减少勾选的记忆、世界书条目后再试。";
    }
    if (error.status === 409) return "审核状态已经变化，请返回重新核对资料。";
  }
  return safeClientMessage(error).title;
}
