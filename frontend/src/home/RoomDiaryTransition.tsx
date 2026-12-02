import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, Modal, Platform, StyleSheet, View } from "react-native";
import type { RoomBookFrame } from "../components/PearlInteractiveRoom";
import { DIARY_SLOT_IMAGE } from "../room/roomSlots";
import { REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const LIFT_MS = 160;
const FLIP_MS = 340;
const TOTAL_DURATION_MS = LIFT_MS + FLIP_MS;
const LIFT_PHASE = LIFT_MS / TOTAL_DURATION_MS;

export function RoomDiaryTransition({ frame, reducedMotion, onFinish, onCancel }: {
  frame: RoomBookFrame;
  reducedMotion: boolean;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const { ui } = useSkin();
  const [shown, setShown] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const finish = useRef(onFinish);
  finish.current = onFinish;

  useEffect(() => {
    if (!shown) return;
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: reducedMotion ? REDUCED_MOTION_FADE_MS : TOTAL_DURATION_MS,
      easing: reducedMotion ? Easing.linear : Easing.bezier(0.22, 0.84, 0.32, 1),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => { if (finished) finish.current(); });
    return () => animation.stop();
  }, [progress, reducedMotion, shown]);

  // 阶段 1（约 160ms）：轻幅浮起并放大至 1.18x；阶段 2（约 340ms）：封面沿左侧书脊掀开并渐隐
  const scale = progress.interpolate({ inputRange: [0, LIFT_PHASE, 1], outputRange: [1, 1.18, 1.18] });
  const translateY = progress.interpolate({ inputRange: [0, LIFT_PHASE, 1], outputRange: [0, -8, -8] });
  const coverRotateY = progress.interpolate({ inputRange: [0, LIFT_PHASE, 1], outputRange: ["0deg", "0deg", "-115deg"] });
  const coverOpacity = progress.interpolate({ inputRange: [0, LIFT_PHASE, 0.82, 1], outputRange: [1, 1, 0.28, 0] });
  const baseOpacity = progress.interpolate({ inputRange: [0, LIFT_PHASE, 1], outputRange: [0, 0.85, 1] });
  const reducedOpacity = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.86, 0.7] });

  return (
    <Modal transparent animationType="none" statusBarTranslucent navigationBarTranslucent
      onShow={() => setShown(true)} onRequestClose={onCancel}>
      <View pointerEvents="none" style={styles.root} accessibilityViewIsModal>
        <Animated.View
          style={[
            styles.book,
            {
              left: frame.x,
              top: frame.y,
              width: frame.width,
              height: frame.height,
              opacity: reducedMotion ? reducedOpacity : 1,
              transform: reducedMotion ? [] : [{ translateY }, { scale }],
            },
          ]}
        >
          {/* 底层（暖纸色透明通道内页/书底，无任何矩形白底框） */}
          {!reducedMotion && (
            <Animated.View style={[styles.layer, { opacity: baseOpacity }]}>
              <Image
                source={DIARY_SLOT_IMAGE}
                style={[styles.bookImage, { tintColor: ui.diaryPaper }]}
                resizeMode="contain"
              />
            </Animated.View>
          )}
          {/* 顶层（透明背景封面：perspective 在 rotateY 之前，沿左侧书脊掀开） */}
          <Animated.View
            style={[
              styles.cover,
              reducedMotion
                ? undefined
                : {
                    opacity: coverOpacity,
                    transform: [{ perspective: 900 }, { rotateY: coverRotateY }],
                  },
            ]}
          >
            <Image source={DIARY_SLOT_IMAGE} style={styles.bookImage} resizeMode="contain" />
          </Animated.View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  book: { position: "absolute", backgroundColor: "transparent" },
  layer: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "transparent",
  },
  cover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "transparent",
    transformOrigin: "left center",
  },
  bookImage: {
    width: "100%",
    height: "100%",
    backgroundColor: "transparent",
  },
});
