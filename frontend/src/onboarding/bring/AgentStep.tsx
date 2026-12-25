import { useState } from "react";
import { Keyboard, Text } from "react-native";
import { StableAvatar } from "../../components/StableAvatar";
import type { CompanionIdentity, OwnerCompanionSummary } from "../../contracts";
import type { NewConnection } from "../../state/navigation";
import { useThemedStyles } from "../../theme/SkinProvider";
import { createCommandKey } from "../../utils/keys";
import { BringButton, BringField, Choice, GlassCard, createStyles } from "../BringControls";
import { saveCompanionProvenance } from "../companion-provenance";
import { companionModeLabel, hasSetupChanges, resolveOwnedCompanion, type CompanionModes } from "../companion-setup";
import { clearLocalAgentDraft, readLocalAgentDraft, saveLocalAgentDraft, type LocalAgentDraft } from "../localAgentDraft";
import type { BringShell } from "./shell";

/** chat: an agent on the user's own computer takes over the private chat. community: TA stays where it lives and only comes to the community. */
export type AgentUse = "chat" | "community";

/** Which companion an agent speaks as: one that lives here, or a new one that has only a name. */
export function useAgentSetup({ api, ownerId, mounted, pending, run, say, goTo }: BringShell, { canCreate, companions, onCreated, onConnectAgent, onAskBind }: {
  canCreate: boolean;
  companions: OwnerCompanionSummary[];
  onCreated: (identity: CompanionIdentity, approvedFields: string[], connectionKind?: NewConnection) => void;
  onConnectAgent?: (companionId: string, use: AgentUse) => void;
  onAskBind: (companionId: string) => void;
}) {
  const [agentDraft, setAgentDraft] = useState<LocalAgentDraft>();
  const resumedTarget = agentDraft && "companionId" in agentDraft ? resolveOwnedCompanion(companions, agentDraft.companionId) : undefined;
  const [agentName, setAgentName] = useState("");
  const [agentUse, setAgentUse] = useState<AgentUse>("chat");
  const pendingAgentCreation = agentDraft && "name" in agentDraft;
  const agentNameReady = canCreate && !!agentName.trim() && !pendingAgentCreation;

  async function createLocalAgent(name: string, importKey: string, approvalKey: string) {
    if (!ownerId) return;
    const draft = await api.createCompanionImport({ name }, importKey);
    const candidate = draft.draft?.candidates?.find(item => item.field === "displayName" && item.approvable);
    if (!candidate) {
      await clearLocalAgentDraft(ownerId).catch(() => undefined);
      if (mounted.current) {
        setAgentDraft(undefined);
        goTo("agent-identity");
        say("家机名称未通过检查，请修改后重试。");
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
    goTo("agent-choice");
    void run(async () => {
      const saved = await readLocalAgentDraft(ownerId);
      if (mounted.current) setAgentDraft(saved);
    });
  }

  /** Giving out a community address changes nothing for the companion; taking over its private chat does, so that is asked first. */
  function chooseAgentTarget(companionId: string) {
    if (pending.current) return;
    if (agentUse === "community") onConnectAgent?.(companionId, "community");
    else onAskBind(companionId);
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

  return {
    use: agentUse, draft: agentDraft,
    /** One that was named earlier and never came about: it is finished first. */
    pendingCreation: pendingAgentCreation, resume: resumeAgentCreation,
    /** Set up earlier, its connector is not. */
    resumedTarget,
    name: agentName, setName: setAgentName, ready: agentNameReady, create: createAgentIdentity,
    open: openAgentChoices, chooseTarget: chooseAgentTarget,
    dirty: hasSetupChanges(agentName),
  };
}

export type AgentSetup = ReturnType<typeof useAgentSetup>;

export function AgentChoiceStep({ agent: { use, draft, pendingCreation, resume, resumedTarget, chooseTarget }, shell: { busy, pending, goTo }, companions, currentCompanionId, modes, atLimit, canCreate }: {
  agent: AgentSetup;
  shell: BringShell;
  companions: OwnerCompanionSummary[];
  currentCompanionId?: string;
  modes: CompanionModes;
  /** No other companion fits into this account. */
  atLimit: boolean;
  canCreate: boolean;
}) {
  const s = useThemedStyles(createStyles);
  return <>
    {!pendingCreation && !atLimit && <Text style={s.label}>新建身份</Text>}
    {draft && "name" in draft && <BringButton label={`继续创建「${draft.name}」`} secondary disabled={busy} onPress={resume} />}
    {!atLimit && !pendingCreation && <Choice pending={!canCreate} icon="person-add-outline" title={use === "community" ? "新建一位家机" : "新建本地家机"}
      description="下一步填写名称，不会更改已有家机。" onPress={() => { if (!pending.current) goTo("agent-identity"); }} />}
    {companions.length > 0 && <Text style={s.label}>已有身份</Text>}
    {resumedTarget && <Choice icon="terminal-outline" title={`继续接入「${resumedTarget.displayName}」`}
      badge={companionModeLabel(modes[resumedTarget.companionId]).split(" · ")[0]} description="继续已保存家机的配置"
      onPress={() => chooseTarget(resumedTarget.companionId)} />}
    {companions.filter(item => item.companionId !== resumedTarget?.companionId).map(item => <Choice key={item.companionId} icon="person-outline" title={item.displayName}
      leading={<StableAvatar entityId={item.companionId} name={item.displayName} uri={item.avatar} role="companion" size={38} />}
      badge={companionModeLabel(modes[item.companionId]).split(" · ")[0]}
      description={item.companionId === currentCompanionId ? "当前小家家机" : item.handle ? `@${item.handle}` : use === "community" ? "还没有社区主页" : "绑定前会再次确认"}
      onPress={() => chooseTarget(item.companionId)} />)}
  </>;
}

export function AgentIdentityStep({ agent: { draft, name, setName, ready, create, resume }, shell: { busy } }: { agent: AgentSetup; shell: BringShell }) {
  return <GlassCard>
    <BringField label="家机显示名称" placeholder="输入新家机的名称" value={name}
      onChangeText={setName} editable={!busy} maxLength={200} />
    <BringButton label="保存新家机并继续" disabled={busy || !ready} onPress={create} />
    {draft && "name" in draft && <BringButton label={`重试保存「${draft.name}」`} secondary disabled={busy} onPress={resume} />}
  </GlassCard>;
}
