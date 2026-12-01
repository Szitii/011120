import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { ChatReportInput, ChatReportResult } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { ReportFields } from "../community/ReportForm";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { makeIdempotencyKey } from "./client";

export const MAX_CHAT_REPORT_MESSAGES = 20;

function reportError(error: unknown) {
  if (error instanceof ApiProblemError) {
    if (error.status === 429 && error.code === "REPORT_LIMIT") return "已达举报次数上限，请稍后再试。";
    if (error.status === 404) return "会话或所选消息已不可用，请返回聊天重新选择。";
    if (error.status === 409) return "举报请求冲突，请返回聊天后重新开始举报。";
  }
  return safeClientMessage(error).title;
}

export function ChatReportForm({ visible, messageIds, send, onClose, onSubmitted }: {
  visible: boolean;
  messageIds: string[];
  send: (input: ChatReportInput, key: string) => Promise<ChatReportResult>;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const styles = useCommunityStyles();
  const [reason, setReason] = useState<ChatReportInput["reason"]>("SPAM");
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  const attempts = useRef(new Map<string, string>());
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const valid = messageIds.length > 0 && messageIds.length <= MAX_CHAT_REPORT_MESSAGES && Array.from(details.trim()).length <= 1000;

  async function submit() {
    if (!valid || pending.current || conflict) return;
    const input = { messageIds: [...messageIds].sort(), reason, details: details.trim() };
    const signature = JSON.stringify(input);
    const key = attempts.current.get(signature) ?? makeIdempotencyKey("chat-report");
    attempts.current.set(signature, key);
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await send(input, key);
      if (!result?.id || !["SUBMITTED", "REVIEWED"].includes(result.status)) throw new Error("Unconfirmed chat report.");
      if (active.current) onSubmitted();
    } catch (problem) {
      if (active.current) {
        setError(reportError(problem));
        if (problem instanceof ApiProblemError && problem.status === 409) setConflict(true);
      }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  return <BottomSheet visible={visible} title="举报聊天消息" avoidKeyboard onClose={() => { if (!pending.current) onClose(); }}
    actions={<View style={styles.row}>
        <CommunityButton label="返回多选" disabled={busy} onPress={onClose} />
        <CommunityButton label={busy ? "正在提交…" : error ? "重试提交" : "提交举报"} primary
          disabled={!valid || busy || conflict} onPress={() => void submit()} />
      </View>}>
    <View style={styles.card}>
      <Text style={styles.meta}>已选择 {messageIds.length} 条消息。平台只会收到这些消息和你填写的说明。</Text>
      <ReportFields reason={reason} details={details} busy={busy} onReason={setReason} onDetails={setDetails} />
      {error !== "" && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
    </View>
  </BottomSheet>;
}
