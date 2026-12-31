import { Fragment } from "react";
import { Text } from "react-native";
import { MEMORY_LIMIT, WORLD_LIMIT } from "../../chat/settings-details";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, Check, GlassCard, createStyles } from "../BringControls";
import { canKeep, formatChatLogFormatLabel, leftBehind } from "../chat-log-import";
import { blockedReason, formatCandidatePreview, isCutNote, ownerWordNote } from "../import-card";
import type { BringShell } from "./shell";
import type { Reviewing } from "./useImportReview";

/** A card or a letter can bring dozens of these: they are ticked together. */
const listNames = { memory: "记忆", worldEntry: "世界书" } as const;

const labels: Record<string, string> = { displayName: "名字", speakingStyle: "说话方式", values: "价值观", boundaries: "边界",
  aspirations: "愿望", body: "人设", description: "描述", personality: "性格", identitySummary: "简介", personaTraits: "性格", memory: "记忆", dialogueExamples: "示例对话", worldEntry: "世界书条目" };

/** Going through what came out: every part with a tick, what was cut and why, and what stays behind. */
export function ReviewStep({ review: { review, candidates, required, selected, setSelected, backStep }, shell: { existingCompanionId, busy, say, goTo }, letterName, onApprove }: {
  review: Reviewing;
  shell: BringShell;
  /** The name typed under the letter, for a server before 0.11.0: it took the letter's own and not this one, so only the letter can be put right. */
  letterName?: string;
  onApprove: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const lists = (Object.keys(listNames) as (keyof typeof listNames)[]).map(field => ({ name: listNames[field],
    ids: candidates.filter(item => item.field === field && canKeep(item)).map(item => item.id) }));
  const unticked = leftBehind(candidates, selected);
  const wordNote = ownerWordNote(candidates.filter(canKeep).map(item => formatCandidatePreview(item.field, item.value)));
  const cuts = review?.notes ?? [];
  /** What was read is still on the page before, with a field for the name. */
  const canFixName = backStep.current === "details" && (review?.source === "card" || review?.source === "letter");
  const typedName = letterName?.trim().replace(/\s+/g, " ");
  const nameIgnored = canFixName && review?.source === "letter" && !!typedName && candidates.some(item => item.field === "displayName" && item.value !== typedName);
  function toggleAll(ids: readonly string[]) {
    setSelected(current => {
      const rest = current.filter(id => !ids.includes(id));
      return ids.every(id => current.includes(id)) ? rest : [...rest, ...ids];
    });
  }
  return <>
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
        say(nameIgnored ? "把回信里【名字】后面改成对的，再核对一次。" : "在名字那一栏填上对的，再核对一次。");
        goTo("details");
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
      onPress={existingCompanionId ? onApprove : () => goTo("reply")} />
  </>;
}
