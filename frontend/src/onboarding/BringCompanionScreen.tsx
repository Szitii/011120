import { useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, ScrollView, Text, View } from "react-native";
import type { PlatformFeatures } from "../../../contracts/chat";
import { ApiProblemError } from "../api/errors";
import { hasCommunityDoor } from "../chat/community-door";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { Pressable } from "../components/TouchTarget";
import type { ClientApi, CompanionIdentity, OwnerCompanionSummary } from "../contracts";
import type { NewConnection } from "../state/navigation";
import { useCommandKeys } from "../state/useCommandKeys";
import { serverAtLeast } from "../state/version";
import { useThemedStyles } from "../theme/SkinProvider";
import { AgentChoiceStep, AgentIdentityStep, useAgentSetup, type AgentUse } from "./bring/AgentStep";
import { bringWords } from "./bring/bring-words";
import { BroughtPersona } from "./bring/BroughtPersona";
import { CardStep, useCardImport } from "./bring/CardStep";
import { ChatLogStep, useChatLog } from "./bring/ChatLogStep";
import { ExportStep, useAiExport } from "./bring/ExportStep";
import { ExternalStep, useExternal } from "./bring/ExternalStep";
import { COMPANION_LIMIT, COMPANION_LIMIT_MESSAGE, importMessage } from "./bring/import-message";
import { LetterStep, useLetter } from "./bring/LetterStep";
import { ManualStep, useManual } from "./bring/ManualStep";
import { RenameStep, useRename } from "./bring/RenameStep";
import { ReplyStep } from "./bring/ReplyStep";
import { ReviewStep } from "./bring/ReviewStep";
import type { BringShell, Method, Step } from "./bring/shell";
import { TemplateStep, useTemplates } from "./bring/TemplateStep";
import { useImportReview } from "./bring/useImportReview";
import { BringButton, Choice, GlassIcon, createStyles } from "./BringControls";
import { isBest, isOpen, places, twinOption, ways, waysFrom, type PlaceId, type WayId, type WaysOpen } from "./companion-places";
import { resolveOwnedCompanion, setupExit, type CompanionModes } from "./companion-setup";
import type { SendableCard } from "./import-card";

export type { AgentUse };

/** The other ways of adding to a companion that already lives here. */
const updateWays: readonly WayId[] = ["letter", "export", "card", "manual"];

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
  const [confirm, setConfirm] = useState<{ kind: "exit" } | { kind: "partial"; card: SendableCard; message: string } | { kind: "bind"; companionId: string }>();
  const bindTarget = confirm?.kind === "bind" ? resolveOwnedCompanion(companions, confirm.companionId) : undefined;
  const [path, setPath] = useState(initialPath);
  const [place, setPlace] = useState<PlaceId>();
  const currentName = resolveOwnedCompanion(companions, existingCompanionId)?.displayName ?? "";
  const [step, setStep] = useState<Step>(initialPath === "rename" ? "rename" : "entry");
  const [method, setMethod] = useState<Method>("manual");
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const keys = useCommandKeys();
  const base = { api, ownerId, existingCompanionId, keys, busy, pending, mounted, run, say: setMessage, goTo: setStep };
  const review = useImportReview(base, { reloadRoster, onCreated });
  const shell: BringShell = { ...base, openReview: review.open };
  const rename = useRename(shell, currentName, onCreated);
  const letter = useLetter(shell);
  const exported = useAiExport(shell);
  const recentServer = serverAtLeast(features?.version, "0.11.0");
  const card = useCardImport(shell, { currentName, recentServer, onAsk: (sent, message) => setConfirm({ kind: "partial", card: sent, message }) });
  const manual = useManual();
  const chatLog = useChatLog(shell, features?.chatLogTwin === true);
  const atLimit = !existingCompanionId && companionCount >= COMPANION_LIMIT;
  const canCreate = rosterReady && !atLimit;
  const templates = useTemplates(shell, { initialId: initialTemplateId, canCreate, submitCard: (sent, returnTo) => { setMethod("card"); return card.submit(sent, returnTo); } });
  const agent = useAgentSetup(shell, { canCreate, companions, onCreated, onConnectAgent, onAskBind: companionId => setConfirm({ kind: "bind", companionId }) });
  const external = useExternal(shell, { available: canConfigureConnection, onCreated });
  const connectionPending = featuresPending && !!api.chat?.saveConnection;
  const open: WaysOpen = {
    aiImport: features?.aiCompanionImport === true && !!api.letterRequest && !!api.createLetterImport && !!api.createAiChatImport,
    community: !!onConnectAgent && hasCommunityDoor(features?.version),
    computer: !!onConnectAgent,
    external: canConfigureConnection,
  };
  const canMakeTwin = !!features && features.chatLogTwin !== false && !!api.inspectChatLogSpeakers && !!api.createChatLogImport;

  function leaveStep(discard = false) {
    Keyboard.dismiss();
    setMessage("");
    switch (step) {
      case "entry": if (place) setPlace(undefined); else if (path !== initialPath) setPath(undefined); else onBack(); break;
      case "agent-identity":
        if (discard) agent.setName("");
        setStep("agent-choice");
        break;
      case "rename": onBack(); break;
      case "agent-choice": setStep("entry"); break;
      case "templates":
        if (discard) { templates.clear(); void review.forget(); }
        if (initialTemplateId) onBack();
        else setStep("entry");
        break;
      case "details":
        if (discard) {
          manual.clear(); card.clear(); letter.clear(); exported.clear();
          chatLog.reset();
          void review.forget();
        }
        setStep("entry");
        break;
      case "external":
        external.clear();
        if (external.created) onCreated(external.created, ["displayName"], "external");
        else setStep("entry");
        break;
      case "review": setStep(review.backStep.current); break;
      case "reply": setStep("review"); break;
    }
  }

  const dirty = step === "rename" ? rename.changed
    : step === "agent-identity" ? agent.dirty
    : step === "external" ? external.dirty
    : step === "details" ? (method === "chat-log" ? chatLog.dirty
      : method === "letter" ? letter.dirty
      : method === "export" ? exported.dirty
      : manual.dirty || card.dirty)
    : step === "templates" ? templates.dirty
    : false;

  function finishImport() {
    if (review.imported) onCreated(review.imported.identity, review.imported.fields, review.imported.kind);
  }

  function back() {
    if (review.imported) { finishImport(); return; }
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

  const approve = (kind?: "key") => review.approve(kind, { template: templates.chosen, method, picture: card.file?.picture });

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
          if (method === "card") card.askForName();
          else if (method === "letter") letter.askForName();
        }
        setMessage(importMessage(error, step === "details" ? method : undefined, step === "review" && !!existingCompanionId));
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function beginDetails(next: Method) {
    setMessage("");
    review.setConnectionKind(undefined);
    setMethod(next);
    setStep("details");
  }

  function begin(way: WayId) {
    switch (way) {
      case "community": agent.open("community"); break;
      case "computer": agent.open("chat"); break;
      case "external": setMessage(""); setStep("external"); break;
      default: beginDetails(way);
    }
  }

  const { heading, subtitle } = bringWords({ step, method, path, place, updating: !!existingCompanionId, atLimit, forCommunity: agent.use === "community" });

  const offered = existingCompanionId ? updateWays.filter(way => isOpen(way, open))
    : atLimit ? (["community", "computer"] as const).filter(way => isOpen(way, open))
    : place ? waysFrom(place, open) : [];

  const saveFromExit = confirm?.kind !== "exit" ? undefined
    : step === "agent-identity" && agent.ready ? agent.create
      : step === "external" && external.ready ? external.submit : undefined;

  if (review.imported && api.chat) return <BroughtPersona imported={review.imported} client={api.chat} listTemplates={api.listPersonaTemplates?.bind(api)} onDone={finishImport} />;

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
          onPress={templates.open} />
      )}
      {step === "templates" && <TemplateStep templates={templates} shell={shell} />}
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

      {step === "entry" && (existingCompanionId || canCreate) && review.waiting && <BringButton label="继续核对资料" secondary disabled={busy} onPress={review.resume} />}

      {step === "agent-choice" && <AgentChoiceStep agent={agent} shell={shell} companions={companions} currentCompanionId={currentCompanionId} modes={modes} atLimit={atLimit} canCreate={canCreate} />}
      {step === "agent-identity" && <AgentIdentityStep agent={agent} shell={shell} />}
      {step === "rename" && <RenameStep rename={rename} shell={shell} />}

      {step === "external" && <ExternalStep external={external} shell={shell} onKeep={back} />}

      {step === "details" && method === "letter" && <LetterStep letter={letter} shell={shell} />}
      {step === "details" && method === "export" && <ExportStep from={place === "chatgpt" || place === "claude" ? place : undefined}
        exported={exported} shell={shell} />}
      {step === "details" && method === "manual" && <ManualStep manual={manual} card={card} shell={shell} />}
      {step === "details" && method === "card" && <CardStep card={card} shell={shell} />}
      {step === "details" && method === "chat-log" && <ChatLogStep log={chatLog} shell={shell} />}

      {step === "review" && <ReviewStep review={review} shell={shell} letterName={recentServer ? undefined : letter.value.name} onApprove={() => approve()} />}
      {step === "reply" && <ReplyStep review={review} shell={shell} canUseKey={canConfigureConnection} keyPending={connectionPending} onApprove={approve} />}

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
        : external.created ? "家机已保存。离开会放弃未启用的外部连接配置，家机会保留在列表中。"
          : "离开会放弃本次编辑。你也可以留在此页继续填写。"}
      confirmLabel={confirm?.kind === "partial" ? "继续核对" : confirm?.kind === "bind" ? (bindTarget ? "配置此家机" : "返回列表") : saveFromExit ? "保存并继续" : "放弃更改"}
      discardLabel={saveFromExit ? "放弃更改" : undefined} onDiscard={() => { setConfirm(undefined); leaveStep(true); }}
      cancelLabel={confirm?.kind === "bind" ? "取消" : "继续编辑"} danger={confirm?.kind === "exit" && !saveFromExit}
      onClose={() => setConfirm(undefined)}
      onConfirm={() => {
        setConfirm(undefined);
        if (confirm?.kind === "partial") void run(() => card.submit(confirm.card, "details"));
        else if (confirm?.kind === "exit") { if (saveFromExit) saveFromExit(); else leaveStep(true); }
        else if (bindTarget) onConnectAgent?.(bindTarget.companionId, "chat");
      }} />
  </>;
}
