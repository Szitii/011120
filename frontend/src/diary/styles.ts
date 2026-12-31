import { Platform, StyleSheet } from "react-native";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";

export const SYSTEM_EDGE_WIDTH = 24;
const NATIVE_BACK_GUTTER_WIDTH = 48;

export const staticStyles = StyleSheet.create({
  hiddenLayer: { opacity: 0 },
  fillLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
});

export const createStyles = (ui: UiPalette, dark: boolean) => {
  const ink = dark ? ui.ink : "#2B2927";
  const mutedInk = dark ? ui.muted : "#78746F";
  const gpuLayerWeb = Platform.OS === "web" ? ({ willChange: "transform" } as object) : null;

  return {
    ...StyleSheet.create({
      screen: {
        flex: 1,
        position: "relative",
        overflow: "hidden",
        ...(Platform.OS === "web"
          ? ({
              overscrollBehaviorY: "none",
            } as object)
          : null),
      },
      topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: CHROME.screenInset,
        paddingTop: 10,
        paddingBottom: 12,
        zIndex: 2,
      },
      circleButtonHit: {
        width: 40,
        height: 40,
        borderRadius: RADIUS.chip,
      },
      circleButton: {
        width: 40,
        height: 40,
        alignItems: "center",
        justifyContent: "center",
      },
      pressed: {
        opacity: 0.78,
        transform: [{ scale: 0.96 }],
      },
      topTitle: {
        flex: 1,
        textAlign: "center",
        color: ink,
        paddingHorizontal: 12,
      },
      shelfBody: {
        flex: 1,
        width: "100%",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 24,
        ...(Platform.OS === "web"
          ? ({
              overscrollBehavior: "none",
              touchAction: "pan-x",
              userSelect: "none",
              WebkitUserSelect: "none",
            } as object)
          : null),
      },
      readerViewport: { flex: 1, position: "relative" },
      nativeBackGutter: {
        position: "absolute",
        left: SYSTEM_EDGE_WIDTH,
        top: 0,
        bottom: 0,
        width: NATIVE_BACK_GUTTER_WIDTH - SYSTEM_EDGE_WIDTH,
      },
      readerGestureStage: {
        flex: 1,
        overflow: "hidden",
        paddingLeft: Platform.OS === "web" ? 12 : NATIVE_BACK_GUTTER_WIDTH,
        paddingRight: 22,
        paddingTop: 4,
        paddingBottom: 26,
        ...(Platform.OS === "web"
          ? ({
              userSelect: "none",
              WebkitUserSelect: "none",
              overscrollBehaviorY: "none",
            } as object)
          : null),
      },
      writingStatus: { alignItems: "center", gap: 8 },
      statusStack: {
        gap: 4,
        marginBottom: 8,
      },
      statusText: {
        fontSize: 12,
        color: mutedInk,
        textAlign: "center",
      },
      centerState: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
      },
      bookStage: {
        flex: 1,
        position: "relative",
        marginRight: 8,
      },
      stackedEdgeBack: {
        position: "absolute",
        top: 10,
        bottom: 8,
        left: 16,
        right: -10,
        borderTopRightRadius: 16,
        borderBottomRightRadius: 16,
        borderTopLeftRadius: 4,
        borderBottomLeftRadius: 4,
        backgroundColor: dark ? "#14171F" : "#EAE5DC",
      },
      stackedEdgeMid: {
        position: "absolute",
        top: 5,
        bottom: 4,
        left: 10,
        right: -5,
        borderTopRightRadius: 17,
        borderBottomRightRadius: 17,
        borderTopLeftRadius: 5,
        borderBottomLeftRadius: 5,
        backgroundColor: dark ? "#181C25" : "#F3EFE7",
      },
      paperShadowWrap: {
        flex: 1,
        borderTopLeftRadius: RADIUS.micro,
        borderBottomLeftRadius: RADIUS.micro,
        borderTopRightRadius: RADIUS.cardOuter,
        borderBottomRightRadius: RADIUS.cardOuter,
        shadowColor: "#1F2633",
        shadowOpacity: dark ? 0.34 : 0.08,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 8 },
        elevation: 4,
      },
      paperViewport: {
        flex: 1,
        position: "relative",
        overflow: "hidden",
        backgroundColor: ui.diaryPaper,
        borderTopLeftRadius: RADIUS.micro,
        borderBottomLeftRadius: RADIUS.micro,
        borderTopRightRadius: RADIUS.cardOuter,
        borderBottomRightRadius: RADIUS.cardOuter,
      },
      rearClipLayer: {
        zIndex: 1,
      },
      rightFoldShadow: {
        position: "absolute",
        zIndex: 2,
        ...gpuLayerWeb,
      },
      rotatedClipOuter: {
        position: "absolute",
        overflow: "hidden",
        ...gpuLayerWeb,
      },
      frontClipLayer: {
        zIndex: 3,
      },
      curlBackLayer: {
        zIndex: 4,
      },
      centeredPageBox: {
        position: "absolute",
        overflow: "hidden",
      },
      flapDropShadow: {
        position: "absolute",
        backgroundColor: dark ? "#06080D" : "#241D16",
        borderTopLeftRadius: RADIUS.micro,
        borderBottomLeftRadius: RADIUS.micro,
        borderTopRightRadius: RADIUS.cardOuter,
        borderBottomRightRadius: RADIUS.cardOuter,
        ...gpuLayerWeb,
      },
      curlBackSheet: {
        position: "absolute",
        overflow: "hidden",
        backgroundColor: dark ? "#222733" : "#F5F1E8",
        borderTopLeftRadius: RADIUS.micro,
        borderBottomLeftRadius: RADIUS.micro,
        borderTopRightRadius: RADIUS.cardOuter,
        borderBottomRightRadius: RADIUS.cardOuter,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: dark ? "rgba(255,255,255,0.14)" : "rgba(182, 173, 159, 0.55)",
        ...gpuLayerWeb,
      },
      mirroredBleedWrap: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        opacity: dark ? 0.16 : 0.2,
      },
      cylinderShadeBand: {
        position: "absolute",
        ...gpuLayerWeb,
      },
      paperFace: {
        flex: 1,
        position: "relative",
        backgroundColor: ui.diaryPaper,
      },
      spineGutter: {
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 0,
        width: 24,
        zIndex: 1,
      },
      paperInner: {
        flex: 1,
        paddingLeft: CHROME.screenInset + CHROME.gridGap,
        paddingRight: CHROME.screenInset,
        paddingTop: CHROME.sectionGap,
        paddingBottom: CHROME.sectionGap,
      },
      paperHeader: {
        marginBottom: 20,
      },
      dateLabel: { color: ui.muted },
      paperRule: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: dark ? ui.line : "#E7E1D6",
        marginTop: 12,
      },
      paperBodyScroll: {
        flex: 1,
      },
      paperBodyScrollContent: {
        paddingBottom: 12,
      },
      paperBody: { color: ink },
      pageFooter: {
        paddingTop: 16,
        alignItems: "center",
        gap: 4,
      },
      pageNumber: {
        fontSize: 12,
        fontWeight: "500",
        color: dark ? ui.muted : "#938C82",
        letterSpacing: 0.9,
      },
      loadingMoreText: {
        fontSize: 11,
        color: mutedInk,
      },
      cornerBottomNextTapZone: {
        position: "absolute",
        right: 0,
        bottom: 0,
        width: 56,
        height: 56,
        zIndex: 7,
      },
      cornerTopNextTapZone: {
        position: "absolute",
        right: 0,
        top: 0,
        width: 56,
        height: 56,
        zIndex: 7,
      },
      sheetSection: {
        gap: 12,
      },
      confirmBox: {
        gap: 8,
        padding: 12,
        borderRadius: RADIUS.bubble,
        backgroundColor: ui.accentWash,
      },
      confirmText: {
        fontSize: 13,
        color: ui.danger,
      },
      confirmRow: {
        flexDirection: "row",
        gap: 8,
      },
    }),
    gutterColors: dark
      ? (["rgba(0, 0, 0, 0.32)", "rgba(0, 0, 0, 0.09)", "transparent"] as const)
      : (["rgba(48, 41, 34, 0.085)", "rgba(48, 41, 34, 0.022)", "transparent"] as const),
    rightFoldShadowColors: dark
      ? (["rgba(0, 0, 0, 0.48)", "rgba(0, 0, 0, 0.18)", "transparent"] as const)
      : (["rgba(36, 28, 20, 0.21)", "rgba(36, 28, 20, 0.065)", "transparent"] as const),
    // Soft matte cotton paper sheen along the fold crease (no harsh glossy plastic glare)
    cylinderShadeColors: dark
      ? (["rgba(0, 0, 0, 0.34)", "rgba(255, 255, 255, 0.1)", "rgba(255, 255, 255, 0.03)", "rgba(0, 0, 0, 0.14)", "transparent"] as const)
      : (["rgba(54, 44, 34, 0.14)", "rgba(255, 252, 245, 0.56)", "rgba(255, 252, 245, 0.24)", "rgba(54, 44, 34, 0.05)", "transparent"] as const),
  };
};
