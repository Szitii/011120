import { useState } from "react";
import { Keyboard, Text } from "react-native";
import type { CompanionIdentity } from "../../contracts";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, GlassCard, createStyles } from "../BringControls";
import { createNamedIdentity } from "./named-identity";
import type { BringShell } from "./shell";

/** Another name for a companion that lives here, and nothing else of it. */
export function useRename(shell: BringShell, currentName: string, onRenamed: (identity: CompanionIdentity, fields: string[]) => void) {
  const [name, setName] = useState(currentName);
  function submit() {
    Keyboard.dismiss();
    void shell.run(async () => {
      const identity = await createNamedIdentity(shell, name, "rename");
      if (identity && shell.mounted.current) onRenamed(identity, ["displayName"]);
    });
  }
  return { name, setName, changed: name.trim() !== currentName, submit };
}

export function RenameStep({ rename: { name, setName, changed, submit }, shell: { busy } }: { rename: ReturnType<typeof useRename>; shell: BringShell }) {
  const s = useThemedStyles(createStyles);
  return <GlassCard>
    <BringField label="名字" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
    <Text style={s.body}>人设正文里写着的旧名字不会跟着改，要改的话在「人设与示例对话」里改。</Text>
    <BringButton label="保存名字" disabled={busy || !name.trim() || !changed} onPress={submit} />
  </GlassCard>;
}
