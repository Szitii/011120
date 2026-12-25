import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { BottomSheet } from "../components/BottomSheet";
import { useThemedStyles } from "../theme/SkinProvider";
import { CommunityButton } from "../components/kit";
import { POST_VISIBILITY_LABELS } from "../community/visibility-labels";
import { POST_VISIBILITIES, type CommunityPrivacy, type useCommunityPrivacy } from "../community/privacy-preferences";
import { createStyles } from "./styles";

export function PrivacySheet({ privacy, onClose }: { privacy: ReturnType<typeof useCommunityPrivacy>; onClose: () => void }) {
  const styles = useThemedStyles(createStyles);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const value = privacy.value;

  async function update(patch: Partial<CommunityPrivacy>) {
    if (!value || !privacy.save || pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(false);
    try {
      await privacy.save({ ...value, ...patch });
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet visible title="隐私设置" onClose={() => { if (!pending.current) onClose(); }}>
      <View style={styles.sheetBody}>
        <View accessibilityState={{ busy: !value }} style={styles.sheetBody}>
          {privacy.readError && <Text accessibilityRole="alert" style={styles.sheetHint}>
            本机偏好读取失败，已暂用私密范围。可重新保存设置。
          </Text>}
          <Text accessibilityRole="header" style={styles.rowLabel}>新动态默认可见范围</Text>
          <Text style={styles.sheetDescription}>发布时可单独调整。已发布动态保留各自的可见范围。</Text>
          {POST_VISIBILITIES.map(defaultVisibility => (
            <CommunityButton key={defaultVisibility} label={POST_VISIBILITY_LABELS[defaultVisibility]}
              selected={value?.defaultVisibility === defaultVisibility} disabled={!value || saving}
              onPress={() => void update({ defaultVisibility })} />
          ))}
          <Text accessibilityRole="header" style={styles.rowLabel}>本机显示</Text>
          <Text style={styles.sheetDescription}>仅控制「我的」页面上的列表，不改变原动态的可见范围。</Text>
          <View style={styles.card}>
            <View style={[styles.row, styles.rowDivider]}>
              <Text style={styles.rowLabel}>在我的页显示收藏</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示收藏" value={value?.showBookmarks ?? false} disabled={!value || saving}
                onValueChange={showBookmarks => void update({ showBookmarks })} />
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>在我的页显示赞过</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示赞过" value={value?.showLikes ?? false} disabled={!value || saving}
                onValueChange={showLikes => void update({ showLikes })} />
            </View>
          </View>
          <Text style={styles.sheetDescription}>列表开关只影响本机的本人页。收藏仍为私有，单条动态的点赞名单继续遵循社区规则。</Text>
          {error && <Text accessibilityRole="alert" style={styles.sheetHint}>隐私设置未保存，请重试。</Text>}
        </View>
      </View>
    </BottomSheet>
  );
}
