import { useCallback, useMemo, useState } from "react";
import { Animated, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import type { DiaryEntry } from "../../../contracts/chat.ts";
import { Pressable } from "../components/TouchTarget";
import { useSkin } from "../theme/SkinProvider";
import { DiaryPaperFace } from "./DiaryPaper";
import { usePageClip, USE_IOS_PAGE_SLIDE } from "./page-curl";
import { type createStyles, staticStyles } from "./styles";
import type { PageTurn } from "./usePageTurn";

const CYLINDER_SHADE_WIDTH = 58;
const FOLD_SHADOW_WIDTH = 42;
const FLAP_SHADOW_NEAR_OFFSET = 5;
const FLAP_SHADOW_FAR_OFFSET = 12;
const INTERP_RANGE = 3000;

/** The open book: the page on top, the one behind it, the back of the one being turned, and their shadows. */
export function DiaryBook({ turn, entry, items, loadingOlder, ds }: {
  turn: PageTurn;
  /** The one on top. */
  entry: DiaryEntry;
  items: readonly DiaryEntry[];
  loadingOlder: boolean;
  ds: ReturnType<typeof createStyles>;
}) {
  const { skin } = useSkin();
  const [bodyCanScroll, setBodyCanScroll] = useState(false);
  const { nextEntry, pageIndex, turn: completePageCurl, curl, activeSlot, foldingSlot } = turn;
  const { width: stageWidth, height: stageHeight, clipSize, measured: hasMeasuredStage } = turn.stage;
  const { page: pageMotion, progress: curlProgress, slidePosition, slideOffsets } = turn.motion;
  const { angle: curlAngle, fold: uFold } = pageMotion[foldingSlot];

  const handleBodyScrollStateChange = useCallback((canScroll: boolean) => {
    setBodyCanScroll(prev => (prev === canScroll ? prev : canScroll));
  }, []);

  const halfClip = clipSize / 2;
  // One position keeps the two native pages adjacent. The incoming page
  // reaches zero before selection changes, with the same transform attached.
  const slideStyles = useMemo(() => slideOffsets.map(offset => ({
    transform: [{ translateX: Animated.multiply(Animated.add(slidePosition, offset), stageWidth) }],
  })), [slideOffsets, slidePosition, stageWidth]);
  const firstClip = usePageClip(pageMotion[0], halfClip);
  const secondClip = usePageClip(pageMotion[1], halfClip);
  const foldingClip = foldingSlot === 0 ? firstClip : secondClip;
  const { outer: outerClipTransformStyle, inverseRotation: rotNeg } = foldingClip;
  const rotPos = useMemo(() => curlAngle.interpolate({
    inputRange: [-45, 45],
    outputRange: ["-45deg", "45deg"],
  }), [curlAngle]);

  const backShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + halfClip, INTERP_RANGE + halfClip],
  }), [halfClip, uFold]);

  const flapShadowNearShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [
      -INTERP_RANGE + halfClip - FLAP_SHADOW_NEAR_OFFSET,
      INTERP_RANGE + halfClip - FLAP_SHADOW_NEAR_OFFSET,
    ],
  }), [halfClip, uFold]);

  const flapShadowFarShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [
      -INTERP_RANGE + halfClip - FLAP_SHADOW_FAR_OFFSET,
      INTERP_RANGE + halfClip - FLAP_SHADOW_FAR_OFFSET,
    ],
  }), [halfClip, uFold]);

  const cylinderBandShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + CYLINDER_SHADE_WIDTH / 2, INTERP_RANGE + CYLINDER_SHADE_WIDTH / 2],
  }), [uFold]);

  const rightShadowShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + FOLD_SHADOW_WIDTH / 2, INTERP_RANGE + FOLD_SHADOW_WIDTH / 2],
  }), [uFold]);

  const backSheetTransformStyle = useMemo(() => ({
    transform: [{ translateX: backShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [backShift, rotNeg]);

  const flapShadowNearStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.04, 0.9, 1],
      outputRange: [0, skin.isDark ? 0.24 : 0.11, skin.isDark ? 0.18 : 0.085, 0],
      extrapolate: "clamp",
    }),
    transform: [{ translateX: flapShadowNearShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [curlProgress, flapShadowNearShift, rotNeg, skin.isDark]);

  const flapShadowFarStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.05, 0.9, 1],
      outputRange: [0, skin.isDark ? 0.12 : 0.05, skin.isDark ? 0.08 : 0.04, 0],
      extrapolate: "clamp",
    }),
    transform: [{ translateX: flapShadowFarShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [curlProgress, flapShadowFarShift, rotNeg, skin.isDark]);

  const cylinderBandTransformStyle = useMemo(() => ({
    transform: [{ rotate: rotPos }, { translateX: cylinderBandShift }],
  }), [cylinderBandShift, rotPos]);

  const rightFoldShadowStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.03, 0.92, 1],
      outputRange: [0, 1, 0.85, 0],
      extrapolate: "clamp",
    }),
    transform: [{ rotate: rotPos }, { translateX: rightShadowShift }],
  }), [curlProgress, rightShadowShift, rotPos]);

  const isCurling = Boolean(curl);
  const rearPageIndex = curl?.targetId
    ? items.findIndex(item => item.id === curl.targetId)
    : pageIndex + 1;
  const rearEntry = items[rearPageIndex];
  const topEntry = curl?.direction === "prev" ? rearEntry ?? entry : entry;
  const topPageNumber = (curl?.direction === "prev" && rearEntry ? rearPageIndex : pageIndex) + 1;

  const clipBoxGeometry = useMemo(() => ({
    left: (stageWidth - clipSize) / 2,
    top: (stageHeight - clipSize) / 2,
    width: clipSize,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  const centeredPageInClipGeometry = useMemo(() => ({
    left: (clipSize - stageWidth) / 2,
    top: (clipSize - stageHeight) / 2,
    width: stageWidth,
    height: stageHeight,
  }), [clipSize, stageHeight, stageWidth]);

  const cylinderBandGeometry = useMemo(() => ({
    left: (stageWidth - CYLINDER_SHADE_WIDTH) / 2,
    top: (stageHeight - clipSize) / 2,
    width: CYLINDER_SHADE_WIDTH,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  const rightShadowGeometry = useMemo(() => ({
    left: (stageWidth - FOLD_SHADOW_WIDTH) / 2,
    top: (stageHeight - clipSize) / 2,
    width: FOLD_SHADOW_WIDTH,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  return (
    <Animated.View style={[ds.bookStage, { opacity: turn.motion.opacity, transform: [{ scale: turn.motion.scale }] }]}>
      <View pointerEvents="none" style={ds.stackedEdgeBack} />
      <View pointerEvents="none" style={ds.stackedEdgeMid} />

      <View style={ds.paperShadowWrap}>
        {/* paperViewport has borderWidth: 0 so layout width === exact inner content width (zero text reflow!) */}
        <View
          ref={turn.stage.ref}
          onLayout={turn.stage.onLayout}
          style={ds.paperViewport}
        >
          {/* Shadow cast across the diagonal fold crease onto the stationary underlying page */}
          {!USE_IOS_PAGE_SLIDE && <Animated.View
            pointerEvents="none"
            style={[ds.rightFoldShadow, rightShadowGeometry,
              isCurling && hasMeasuredStage ? rightFoldShadowStyle : staticStyles.hiddenLayer]}
          >
            <LinearGradient
              colors={ds.rightFoldShadowColors}
              locations={[0, 0.32, 1]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={staticStyles.fillLayer}
            />
          </Animated.View>}

          {([0, 1] as const).map(slot => {
            const isSelected = slot === activeSlot;
            const isTop = slot === foldingSlot;
            const isReadable = isSelected && !isCurling;
            const slotEntry = isSelected ? entry : rearEntry ?? entry;
            const clip = slot === 0 ? firstClip : secondClip;
            return (
              <Animated.View
                key={slot}
                pointerEvents={isSelected ? "auto" : "none"}
                accessibilityElementsHidden={!isReadable}
                importantForAccessibility={isReadable ? "auto" : "no-hide-descendants"}
                style={USE_IOS_PAGE_SLIDE ? [staticStyles.fillLayer, slideStyles[slot]] : [
                  ds.rotatedClipOuter,
                  hasMeasuredStage ? clipBoxGeometry : staticStyles.fillLayer,
                  isTop ? ds.frontClipLayer : ds.rearClipLayer,
                  hasMeasuredStage ? clip.outer : null,
                ]}
              >
                <Animated.View style={[staticStyles.fillLayer,
                  !USE_IOS_PAGE_SLIDE && hasMeasuredStage ? clip.inner : null,
                ]}>
                  <View style={[
                    ds.centeredPageBox,
                    !USE_IOS_PAGE_SLIDE && hasMeasuredStage
                      ? centeredPageInClipGeometry
                      : staticStyles.fillLayer,
                  ]}>
                    <DiaryPaperFace
                      key={slotEntry.id}
                      entry={slotEntry}
                      pageNumber={isSelected || !rearEntry ? pageIndex + 1 : rearPageIndex + 1}
                      totalPages={items.length}
                      loadingOlder={isReadable && loadingOlder}
                      bodyScrollEnabled={isReadable && bodyCanScroll}
                      onBodyScrollStateChange={isReadable ? handleBodyScrollStateChange : undefined}
                      ds={ds}
                    />
                  </View>
                </Animated.View>
              </Animated.View>
            );
          })}

          {/* Reverse side of the cylindrical curl. */}
          {!USE_IOS_PAGE_SLIDE && <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[ds.rotatedClipOuter, clipBoxGeometry, ds.curlBackLayer, outerClipTransformStyle,
              (!isCurling || !hasMeasuredStage) && staticStyles.hiddenLayer]}
          >
            <Animated.View
              style={[ds.flapDropShadow, centeredPageInClipGeometry, flapShadowFarStyle]}
            />
            <Animated.View
              style={[ds.flapDropShadow, centeredPageInClipGeometry, flapShadowNearStyle]}
            />

            <Animated.View
              style={[ds.curlBackSheet, centeredPageInClipGeometry, backSheetTransformStyle]}
            >
              <View style={ds.mirroredBleedWrap}>
                <DiaryPaperFace
                  entry={topEntry}
                  pageNumber={topPageNumber}
                  totalPages={items.length}
                  selectable={false}
                  ds={ds}
                />
              </View>

              <Animated.View
                style={[ds.cylinderShadeBand, cylinderBandGeometry, cylinderBandTransformStyle]}
              >
                <LinearGradient
                  colors={ds.cylinderShadeColors}
                  locations={[0, 0.24, 0.56, 0.82, 1]}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={staticStyles.fillLayer}
                />
              </Animated.View>
            </Animated.View>
          </Animated.View>}

          {/* Unobtrusive tap hot-zones on bottom-right & top-right corners for angled one-tap curls */}
          {!isCurling && nextEntry && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="翻到下一页"
                onPress={() => completePageCurl("next", 0, 22)}
                style={ds.cornerBottomNextTapZone}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="从右上角翻到下一页"
                onPress={() => completePageCurl("next", 0, -20)}
                style={ds.cornerTopNextTapZone}
              />
            </>
          )}
        </View>
      </View>
    </Animated.View>
  );
}
