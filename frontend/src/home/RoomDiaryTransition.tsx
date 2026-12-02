import { useEffect, useRef } from "react";
import { Animated, Easing, Image, Modal, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { RoomBookFrame } from "../components/PearlInteractiveRoom";
import { DIARY_SLOT_IMAGE } from "../room/roomSlots";
import { REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const BOOK_W = 104;
const BOOK_H = 140;
const COVER_RADIUS = 12;
const TOTAL_DURATION_MS = 820;

export function RoomDiaryTransition({ frame, reducedMotion, onFinish, onCancel }: {
  frame: RoomBookFrame;
  reducedMotion: boolean;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const { skin, ui } = useSkin();
  const progress = useRef(new Animated.Value(0)).current;
  const finish = useRef(onFinish);
  finish.current = onFinish;

  useEffect(() => {
    progress.setValue(0);
    let animation: Animated.CompositeAnimation | undefined;
    const raf = requestAnimationFrame(() => {
      animation = Animated.timing(progress, {
        toValue: 1,
        duration: reducedMotion ? REDUCED_MOTION_FADE_MS : TOTAL_DURATION_MS,
        easing: reducedMotion ? Easing.linear : Easing.bezier(0.22, 0.84, 0.32, 1),
        useNativeDriver: Platform.OS !== "web",
      });
      animation.start(({ finished }) => {
        if (finished) finish.current();
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      animation?.stop();
    };
  }, [progress, reducedMotion]);

  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const startScale = Math.max(0.42, Math.min(0.85, frame.width / BOOK_W));

  // 阶段 1 (0 -> 0.26, ~210ms)：从茶几轻盈浮起并转正为正面手账本
  const liftY = progress.interpolate({ inputRange: [0, 0.26, 0.74, 0.9, 1], outputRange: [0, -26, -30, -30, -34] });
  const spriteOpacity = progress.interpolate({ inputRange: [0, 0.1, 0.24, 1], outputRange: [1, 0.85, 0, 0] });
  const spriteScale = progress.interpolate({ inputRange: [0, 0.24, 1], outputRange: [1, 1.16, 1.16] });

  const bookScale = progress.interpolate({ inputRange: [0, 0.26, 0.74, 0.9, 1], outputRange: [startScale, 1.04, 1.08, 1.08, 1.12] });
  const bookRotateZ = progress.interpolate({ inputRange: [0, 0.25, 1], outputRange: ["-18deg", "0deg", "0deg"] });
  // 阶段 3 (0.74 -> 0.90, ~130ms)：翻开后短暂定格停顿，再于 0.90 -> 1.00 柔和淡出进入日记页
  const bookOpacity = progress.interpolate({ inputRange: [0, 0.06, 0.2, 0.9, 1], outputRange: [0, 0.55, 1, 1, 0] });

  // 阶段 2 (0.26 -> 0.74, ~390ms)：封面沿左侧书脊舒缓掀开，露出底层暖纸内页
  const coverRotateY = progress.interpolate({ inputRange: [0, 0.26, 0.74, 1], outputRange: ["0deg", "0deg", "-132deg", "-132deg"] });
  const coverOpacity = progress.interpolate({ inputRange: [0, 0.56, 0.74, 1], outputRange: [1, 1, 0.06, 0] });
  const pageShadowOpacity = progress.interpolate({ inputRange: [0, 0.26, 0.64, 1], outputRange: [0.22, 0.22, 0.04, 0] });

  const reducedOpacity = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.86, 0] });

  const coverColors = skin.isDark
    ? (["#473844", "#372A35"] as const)
    : (["#F0D6DC", "#E4C2CB"] as const);
  const coverBorder = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.75)";
  const heartColor = skin.isDark ? "#D99AA9" : "#C47D8F";
  const pageBg = ui.diaryPaper || (skin.isDark ? "#282C36" : "#FAF6EE");
  const ruleColor = skin.isDark ? "rgba(255,255,255,0.08)" : "rgba(110,95,85,0.14)";

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onCancel}>
      <View pointerEvents="none" style={styles.root} accessibilityViewIsModal>
        {reducedMotion ? (
          <Animated.View
            style={[
              styles.spriteBox,
              { left: frame.x, top: frame.y, width: frame.width, height: frame.height, opacity: reducedOpacity },
            ]}
          >
            <Image source={DIARY_SLOT_IMAGE} style={styles.spriteImage} resizeMode="contain" />
          </Animated.View>
        ) : (
          <>
            {/* 起手阶段：茶几原位透明像素日记本上浮淡出（无 tintColor 白底） */}
            <Animated.View
              style={[
                styles.spriteBox,
                {
                  left: frame.x,
                  top: frame.y,
                  width: frame.width,
                  height: frame.height,
                  opacity: spriteOpacity,
                  transform: [{ translateY: liftY }, { scale: spriteScale }],
                },
              ]}
            >
              <Image source={DIARY_SLOT_IMAGE} style={styles.spriteImage} resizeMode="contain" />
            </Animated.View>

            {/* 正面手账本：双层结构（暖色横线内页 + 左书脊 3D 翻开封面） */}
            <Animated.View
              style={[
                styles.bookStage,
                {
                  left: cx - BOOK_W / 2,
                  top: cy - BOOK_H / 2,
                  opacity: bookOpacity,
                  transform: [{ translateY: liftY }, { rotateZ: bookRotateZ }, { scale: bookScale }],
                },
              ]}
            >
              {/* 底层：内页与书口厚度 */}
              <View style={[styles.innerPage, { backgroundColor: pageBg, shadowColor: ui.shadow }]}>
                <View style={[styles.pageSpineShade, { backgroundColor: ruleColor }]} />
                <View style={styles.pageLines}>
                  <View style={[styles.pageLine, { backgroundColor: ruleColor, width: "68%" }]} />
                  <View style={[styles.pageLine, { backgroundColor: ruleColor }]} />
                  <View style={[styles.pageLine, { backgroundColor: ruleColor }]} />
                  <View style={[styles.pageLine, { backgroundColor: ruleColor, width: "80%" }]} />
                </View>
                <Animated.View
                  pointerEvents="none"
                  style={[styles.innerShadowVeil, { opacity: pageShadowOpacity }]}
                />
              </View>

              {/* 顶层：沿左侧书脊铰链掀开的封面 */}
              <Animated.View
                style={[
                  styles.cover,
                  {
                    borderColor: coverBorder,
                    opacity: coverOpacity,
                    transform: [
                      { perspective: 1000 },
                      { translateX: -BOOK_W / 2 },
                      { rotateY: coverRotateY },
                      { translateX: BOOK_W / 2 },
                    ],
                  },
                ]}
              >
                <LinearGradient
                  colors={coverColors}
                  start={{ x: 0.1, y: 0 }}
                  end={{ x: 0.9, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.coverSpine} />
                <View style={styles.heartBadge}>
                  <Ionicons name="heart" size={18} color={heartColor} />
                </View>
              </Animated.View>
            </Animated.View>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  spriteBox: { position: "absolute", backgroundColor: "transparent" },
  spriteImage: { width: "100%", height: "100%", backgroundColor: "transparent" },
  bookStage: {
    position: "absolute",
    width: BOOK_W,
    height: BOOK_H,
    backgroundColor: "transparent",
  },
  innerPage: {
    ...StyleSheet.absoluteFill,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderTopRightRadius: COVER_RADIUS,
    borderBottomRightRadius: COVER_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
    overflow: "hidden",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 6,
  },
  pageSpineShade: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 8,
    opacity: 0.65,
  },
  pageLines: {
    flex: 1,
    paddingLeft: 18,
    paddingRight: 14,
    paddingTop: 34,
    gap: 14,
  },
  pageLine: {
    height: 1.5,
    borderRadius: 1,
  },
  innerShadowVeil: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#0F1218",
  },
  cover: {
    ...StyleSheet.absoluteFill,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderTopRightRadius: COVER_RADIUS,
    borderBottomRightRadius: COVER_RADIUS,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  coverSpine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 9,
    backgroundColor: "rgba(0,0,0,0.07)",
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: "rgba(255,255,255,0.32)",
  },
  heartBadge: {
    marginLeft: 6,
    alignItems: "center",
    justifyContent: "center",
  },
});
