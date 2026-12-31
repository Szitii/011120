import * as DocumentPicker from "expo-document-picker";
import { useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, GlassCard, GlassIcon, createStyles } from "../BringControls";
import { CARD_FILE_LIMIT, cardJsonFromPng, isPng } from "../card-file";
import { hasSetupChanges } from "../companion-setup";
import { extendedImportAvailability } from "../connection-client";
import type { SendableCard } from "../import-card";
import { readPickedFile } from "../picked-file";
import { readCardText } from "./read-card";
import type { BringShell, Step } from "./shell";

/** 角色卡: a PNG or JSON file or its text, and a world book on its own for a companion that lives here. */
export function useCardImport({ api, keys, mounted, run, say, openReview }: BringShell, { currentName, recentServer, onAsk }: {
  /** Of the companion it is for; "" for a new one. */
  currentName: string;
  recentServer: boolean;
  /** Only a part of it can be brought: that is said first. */
  onAsk: (card: SendableCard, message: string) => void;
}) {
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<{ name: string; size: number; text: string; picture?: Uint8Array }>();
  const [importName, setImportName] = useState("");
  const [missingName, setMissingName] = useState(false);

  function forgetName() {
    setImportName("");
    setMissingName(false);
  }

  /** `returnTo`: where Back leads from the review. */
  async function submit(sent: SendableCard, returnTo: Step) {
    const { card } = sent;
    const result = await api.createCompanionImport(card, keys.forRequest("import", card));
    if (!mounted.current) return;
    keys.complete("import");
    await openReview(result, "card", returnTo, sent);
  }

  async function inspect(value: string, typedName = "") {
    const outcome = readCardText(value, { typedName, currentName, recentServer });
    if ("refused" in outcome) say(outcome.refused);
    else if ("nameless" in outcome) {
      setMissingName(true);
      say("请补填家机名字，再核对资料。");
    } else if (outcome.ask) onAsk(outcome.card, outcome.ask);
    else await submit(outcome.card, "details");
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
        say(extendedImportAvailability().message);
        return;
      }
      const { size, bytes } = await readPickedFile(pick.assets[0], CARD_FILE_LIMIT);
      if (!mounted.current) return;
      if (!bytes) {
        say("这个文件太大，不像是角色卡。请选择 20 MB 以内的 PNG 或 JSON。");
        return;
      }
      const png = isPng(bytes);
      if (!png && !/\.json$/i.test(name)) {
        say("请选择 PNG 或 JSON 角色卡。JPG、WebP 图片里存不下角色资料。");
        return;
      }
      const value = png ? cardJsonFromPng(bytes) : new TextDecoder().decode(bytes);
      if (value === undefined) {
        say("这张图片里没有角色资料。聊天软件发图时会压缩图片，资料会丢失，请用下载到的原文件。");
        return;
      }
      setFile({ name, size, text: value, ...(png && { picture: bytes }) });
      setImportName("");
      setMissingName(false);
    });
  }

  return {
    raw, file, importName, setImportName,
    /** The card has no name of its own: the field for it is not optional any more. */
    missingName, askForName: () => setMissingName(true),
    pick: pickFile,
    paste: (value: string) => { setRaw(value); say(""); forgetName(); },
    removeFile: () => { setFile(undefined); forgetName(); say(""); },
    inspect, submit,
    dirty: hasSetupChanges(raw, !!file, importName),
    clear: () => { setRaw(""); setFile(undefined); forgetName(); },
  };
}

export type CardImport = ReturnType<typeof useCardImport>;

export function CardStep({ card: { raw, file, importName, setImportName, missingName, pick, paste, removeFile, inspect }, shell: { existingCompanionId, busy, run } }: { card: CardImport; shell: BringShell }) {
  const s = useThemedStyles(createStyles);
  return <GlassCard>
    <BringButton label="选择角色卡文件" secondary disabled={busy} onPress={pick} />
    <Text style={s.body}>支持 PNG 和 JSON 角色卡，也可以粘贴 JSON。{existingCompanionId ? "单独的世界书文件也可以。" : ""}私密记忆库不会导入。请先移除密码、密钥和私人聊天记录。</Text>
    {file ? <View style={s.fileRow}>
      <View style={s.flex}>
        <Text numberOfLines={1} style={s.label}>{file.name}</Text>
        <Text style={s.note}>{file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`}</Text>
      </View>
      <GlassIcon icon="close" label="清除已选文件" disabled={busy} onPress={removeFile} />
    </View> : <BringField label="粘贴角色卡" placeholder="粘贴角色卡内容" value={raw}
      onChangeText={paste}
      editable={!busy} multiline scrollEnabled style={s.pasteInput} autoCapitalize="none" autoCorrect={false} />}
    <BringField label={missingName ? "家机名字" : "TA 的名字（选填，读错时再填）"} placeholder={missingName ? "请补填家机名字" : "不填就用卡里的名字"} value={importName}
      onChangeText={setImportName} editable={!busy} maxLength={200} />
    <BringButton label="核对角色卡" disabled={busy || !(file?.text ?? raw).trim()}
      onPress={() => { Keyboard.dismiss(); void run(() => inspect(file?.text ?? raw, importName)); }} />
  </GlassCard>;
}
