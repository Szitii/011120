import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { ProgressiveBlurEdge } from "../../components/ProgressiveBlurEdge";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { CHROME } from "../../theme/layoutTokens";
import type { FeedScrollTab } from "../feed-scroll.ts";
import { createLocalStyles } from "../screen-styles";

const FEED_MODES: readonly { key: FeedScrollTab; label: string }[] = [
  { key: "RECOMMENDED", label: "推荐" }, { key: "FOLLOWING", label: "关注" },
];

/** 推荐、关注 and the way to 创作, in the bar of the app that `renderHeader` draws around them. */
export function FeedTabs({ mode, pinned, onSelect, onOpenCreationPlaza, renderHeader }: {
  mode: FeedScrollTab;
  pinned: boolean;
  onSelect: (tab: FeedScrollTab) => void;
  onOpenCreationPlaza?: () => void;
  renderHeader?: (tabs: ReactNode) => ReactNode;
}) {
  const localStyles = useThemedStyles(createLocalStyles);
  const { ui } = useSkin();
  return (
    <View style={pinned ? localStyles.stickyModes : undefined}>
      <ProgressiveBlurEdge edge="top" visible={pinned}
        height={CHROME.gridGap} style={localStyles.modesFade} />
      {renderHeader?.(
        <View accessibilityRole="tablist" style={localStyles.underlineTabsRow}>
          {FEED_MODES.map(tab => {
            const active = mode === tab.key;
            return (
              <PressableScale
                key={tab.key}
                haptic={active ? "none" : "selection"}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => onSelect(tab.key)}
                style={localStyles.underlineTab}
                contentStyle={localStyles.underlineTabInner}
              >
                <Text
                  numberOfLines={1} adjustsFontSizeToFit
                  style={[
                    localStyles.underlineTabLabel,
                    { color: active ? ui.accentInk : ui.muted, fontWeight: active ? "700" : "500" },
                  ]}
                >
                  {tab.label}
                </Text>
                <View style={[localStyles.underlineBar, { backgroundColor: active ? ui.accentInk : "transparent" }]} />
              </PressableScale>
            );
          })}
          {onOpenCreationPlaza && (
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="创作广场"
              onPress={onOpenCreationPlaza}
              style={localStyles.underlineTab}
              contentStyle={localStyles.underlineTabInner}
            >
              <Text
                numberOfLines={1} adjustsFontSizeToFit
                style={[localStyles.underlineTabLabel, { color: ui.muted, fontWeight: "500" }]}
              >
                创作
              </Text>
              <View style={[localStyles.underlineBar, { backgroundColor: "transparent" }]} />
            </PressableScale>
          )}
        </View>
      )}
    </View>
  );
}
