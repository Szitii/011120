import { Text, View } from "react-native";
import { BottomSheet } from "../components/BottomSheet";
import { Pressable } from "../components/TouchTarget";
import { useThemedStyles } from "../theme/SkinProvider";
import { formatCacheBytes } from "./cache-management";
import { createStyles } from "./styles";
import type { CacheClearing } from "./useCacheClearing";

export function CacheSheet({ visible, cache, onClose }: { visible: boolean; cache: CacheClearing; onClose: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <BottomSheet visible={visible} title="清除缓存"
      onClose={() => { if (!cache.pending.current) onClose(); }}>
      <View style={styles.sheetBody}>
        {cache.web ? <Text style={styles.sheetDescription}>网页缓存由浏览器管理，请使用浏览器的缓存设置。</Text> : <>
          <Text style={styles.sheetDescription}>清除应用的图片缓存和可重新下载的语音回放文件。登录状态、草稿和偏好设置会保留。</Text>
          <Text style={styles.sheetHint}>
            {cache.bytes === undefined ? "语音缓存大小暂时无法统计。" : `语音回放缓存占用 ${formatCacheBytes(cache.bytes)}。`}
            图片缓存大小无法统计。
          </Text>
          {cache.notice !== "" && <Text accessibilityLiveRegion="polite" style={styles.sheetHint}>{cache.notice}</Text>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: cache.clearing, busy: cache.clearing }}
            disabled={cache.clearing} onPress={() => void cache.clear()}
            style={[styles.primaryButton, cache.clearing && styles.buttonDisabled]}>
            <Text style={styles.primaryButtonText}>{cache.clearing ? "正在清除…" : "确认清除"}</Text>
          </Pressable>
        </>}
      </View>
    </BottomSheet>
  );
}
