import * as DocumentPicker from "expo-document-picker";
import { useState } from "react";
import { Keyboard, Text, View } from "react-native";
import type { ChatLogSpeakersResult } from "../../contracts";
import { CHAT_LOG_CONSENT } from "../../settings/legal-documents";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, Check, Choice, GlassCard, GlassIcon, createStyles } from "../BringControls";
import { CHAT_LOG_BYTE_LIMIT, CHAT_LOG_MIN_MESSAGES, CHAT_LOG_SIZE_MESSAGE, canSubmitChatLog, formatChatLogFormatLabel, isOversizedChatLog, pickDefaultChatLogSpeaker } from "../chat-log-import";
import { hasSetupChanges } from "../companion-setup";
import { readPickedFile } from "../picked-file";
import type { BringShell } from "./shell";

/** 照着一个真人做分身: a chat log, who of it, and what the twin is called. Another log starts over, the consent included. */
export function useChatLog({ api, keys, mounted, run, say, openReview }: BringShell, /** The server records the consent. */ asksConsent: boolean) {
  const [logConsent, setLogConsent] = useState(false);
  const [chatLogText, setChatLogText] = useState("");
  const [chatLogFile, setChatLogFile] = useState<{ name: string; size: number; text: string }>();
  const [chatLogSpeakers, setChatLogSpeakers] = useState<ChatLogSpeakersResult>();
  const [selectedSpeakerId, setSelectedSpeakerId] = useState("");
  const [chatLogName, setChatLogName] = useState("");

  const chatLogSourceText = (chatLogFile?.text ?? chatLogText).replace(/^\uFEFF/, "");

  function resetChatLog() {
    setLogConsent(false);
    setChatLogText("");
    setChatLogFile(undefined);
    setChatLogSpeakers(undefined);
    setSelectedSpeakerId("");
    setChatLogName("");
    keys.complete("chat-log-import");
    say("");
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
        say(CHAT_LOG_SIZE_MESSAGE);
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
      say("请先选择聊天记录文件或粘贴记录内容。");
      return;
    }
    if (isOversizedChatLog(source, chatLogFile?.size)) {
      say(CHAT_LOG_SIZE_MESSAGE);
      return;
    }
    const inspectSpeakers = api.inspectChatLogSpeakers.bind(api);
    void run(async () => {
      const result = await inspectSpeakers(source);
      if (!mounted.current) return;
      if (!result.speakers.length) {
        say("未在聊天记录中识别到说话人，请检查导出内容。");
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
    const fields = { speaker: selectedSpeakerId, name: chatLogName.trim(), ...(asksConsent ? { consent: true as const } : {}) };
    if (isOversizedChatLog(source, chatLogFile?.size, fields)) {
      say(CHAT_LOG_SIZE_MESSAGE);
      return;
    }
    void run(async () => {
      const result = await createFromLog({ text: source, ...fields }, keys.forRequest("chat-log-import", fields));
      if (!mounted.current) return;
      resetChatLog();
      await openReview(result, "chat-log");
    });
  }

  return {
    consent: logConsent, setConsent: setLogConsent,
    text: chatLogText, file: chatLogFile, hasText: !!chatLogSourceText.trim(),
    speakers: chatLogSpeakers, speakerId: selectedSpeakerId, setSpeakerId: setSelectedSpeakerId,
    name: chatLogName, setName: setChatLogName,
    pick: pickChatLogFile, paste: (value: string) => { resetChatLog(); setChatLogText(value); }, reset: resetChatLog,
    identify: identifyChatLogSpeakers, submit: submitChatLogImport, canGenerate,
    dirty: hasSetupChanges(chatLogText, !!chatLogFile, chatLogName),
  };
}

export function ChatLogStep({ log: { consent: logConsent, setConsent, text, file, hasText, speakers, speakerId, setSpeakerId, name, setName, pick, paste, reset, identify, submit, canGenerate }, shell: { busy, pending } }: {
  log: ReturnType<typeof useChatLog>;
  shell: BringShell;
}) {
  const s = useThemedStyles(createStyles);
  return <GlassCard>
    <BringButton label="选择聊天记录文件" secondary disabled={busy} onPress={pick} />
    <Text style={s.body}>支持 WeFlow JSON/ChatLab、留痕 CSV、QQChatExporter、Telegram JSON、WhatsApp txt 或纯文本（4.5 MB 以内）。识别和生成时会将整份记录发给平台，请先移除敏感信息。平台不保存原始记录。整理出的资料会先存成草稿等你核对，里面有真实对话；没有勾选的不会写进家机。</Text>
    {file ? <View style={s.fileRow}>
      <View style={s.flex}>
        <Text numberOfLines={1} style={s.label}>{file.name}</Text>
        <Text style={s.note}>{file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`}</Text>
      </View>
      <GlassIcon icon="close" label="清除已选聊天记录" disabled={busy} onPress={reset} />
    </View> : <BringField label="粘贴聊天记录" placeholder="粘贴导出文件内容或聊天记录文本" value={text}
      onChangeText={paste}
      editable={!busy} multiline scrollEnabled style={s.pasteInput} autoCapitalize="none" autoCorrect={false} />}
    <Check label={CHAT_LOG_CONSENT.text}
      checked={logConsent} disabled={busy || !hasText} onPress={() => setConsent(!logConsent)} />
    {!speakers ? (
      <BringButton label="上传并识别说话人" disabled={busy || !logConsent || !hasText} onPress={identify} />
    ) : <>
      <Text style={s.label}>
        已识别 {formatChatLogFormatLabel(speakers.format)} · 共 {speakers.messages} 条消息
      </Text>
      <Text style={s.hint}>请选择说话人，至少需要 {CHAT_LOG_MIN_MESSAGES} 条有效文字消息。</Text>
      {speakers.speakers.map(speaker => (
        <Choice
          key={speaker.id}
          icon="person-outline"
          title={speaker.name}
          badge={speaker.self ? "导出者本人" : undefined}
          description={`${speaker.messages} 条消息`}
          selected={speakerId === speaker.id}
          onPress={() => {
            if (!pending.current) setSpeakerId(speaker.id);
          }}
        />
      ))}
      <BringField
        label="家机名字"
        placeholder="给 TA 起个名字，最好不用对方的真名"
        value={name}
        onChangeText={setName}
        editable={!busy}
        maxLength={200}
      />
      <BringButton
        label="生成家机资料"
        disabled={busy || !canGenerate}
        onPress={submit}
      />
    </>}
  </GlassCard>;
}
