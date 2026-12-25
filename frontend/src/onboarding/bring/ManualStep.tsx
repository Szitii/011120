import { useState } from "react";
import { BringButton, BringField, GlassCard } from "../BringControls";
import { hasSetupChanges } from "../companion-setup";
import type { CardImport } from "./CardStep";
import type { BringShell } from "./shell";

/** 自己写下来: a name, and a few sentences if one likes. */
export function useManual() {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [personality, setPersonality] = useState("");
  return { name, setName, description, setDescription, personality, setPersonality,
    dirty: hasSetupChanges(name, description, personality),
    clear: () => { setName(""); setDescription(""); setPersonality(""); } };
}

/** What is written here goes the way of a card. */
export function ManualStep({ manual: { name, setName, description, setDescription, personality, setPersonality }, card: { inspect }, shell: { busy, run } }: {
  manual: ReturnType<typeof useManual>;
  card: CardImport;
  shell: BringShell;
}) {
  return <GlassCard>
    <BringField label="名字" placeholder="平时怎么称呼对方？" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
    <BringField label="简介（选填）" placeholder="例如，我们在大学摄影社认识，周末常去拍照。" value={description} onChangeText={setDescription} editable={!busy} multiline />
    <BringField label="性格（选填）" placeholder="例如，平时爱开玩笑，我说正事时会先听完。" value={personality} onChangeText={setPersonality} editable={!busy} multiline />
    <BringButton label="预览资料" disabled={busy || !name.trim()}
      onPress={() => void run(() => inspect(JSON.stringify({ name: name.trim(), description, personality })))} />
  </GlassCard>;
}
