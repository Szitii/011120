import { View } from "react-native";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, Choice, createStyles } from "../BringControls";
import type { BringShell } from "./shell";
import type { Reviewing } from "./useImportReview";

/** Who pays for the answers: the platform, or a key of the user's own, set up right after. */
export function ReplyStep({ review: { required, connectionKind, setConnectionKind }, shell: { busy, pending }, canUseKey, keyPending, onApprove }: {
  review: Reviewing;
  shell: BringShell;
  canUseKey: boolean;
  /** Not known yet whether it can. */
  keyPending: boolean;
  onApprove: (connectionKind?: "key") => void;
}) {
  const s = useThemedStyles(createStyles);
  const selectedConnection = canUseKey ? connectionKind : undefined;
  return <>
    <View accessibilityRole="radiogroup" style={s.replyOptions}>
      <Choice icon="cloud-outline" title="平台托管" badge="默认" selected={!selectedConnection}
        description="使用平台提供的模型，无需填写密钥"
        note="可用模型和额度以当前账号状态为准"
        onPress={() => { if (!pending.current) setConnectionKind(undefined); }} />
      {(canUseKey || keyPending) && <Choice pending={!canUseKey} icon="key-outline" title="自带 API Key" selected={connectionKind === "key"}
        description="用你自己的模型额度，花的是你在服务商的余额"
        note="换的只是模型，刚才勾选的资料都会留着。"
        onPress={() => { if (!pending.current) setConnectionKind("key"); }} />}
    </View>
    <BringButton label={selectedConnection ? "创建并配置密钥" : "完成入驻"} disabled={busy || !required}
      onPress={() => onApprove(selectedConnection)} />
  </>;
}
