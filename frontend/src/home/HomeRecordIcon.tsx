import { Animated, Image, StyleSheet, View } from "react-native";
import { ALBUM_SLOT_IMAGE, DIARY_SLOT_IMAGE } from "../room/roomSlots";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";

export type HomeRecordKind = "diary" | "album" | "anniversary";

export function HomeRecordIcon({ kind, motion }: { kind: HomeRecordKind; motion: Animated.Value }) {
  const { ui } = useSkin();
  return (
    <View pointerEvents="none" style={[styles.well, { backgroundColor: ui.accentWash }]}>
      <Animated.View style={[styles.icon, {
        transform: [
          { translateY: motion.interpolate({ inputRange: [0, 1], outputRange: [0, -2.5] }) },
          { rotate: motion.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-6deg"] }) },
        ],
      }]}>
        {kind === "anniversary" ? <View style={styles.calendar}>
          <View style={[styles.sheet, { backgroundColor: ui.anniversaryIcon.edge }]} />
          <View style={[styles.face, { backgroundColor: ui.anniversaryIcon.paper }]}>
            <View style={[styles.band, { backgroundColor: ui.anniversaryIcon.cover }]} />
            <View style={[styles.mark, { backgroundColor: ui.anniversaryIcon.cover }]} />
          </View>
          <View style={[styles.ring, styles.leftRing, { backgroundColor: ui.anniversaryIcon.binding }]} />
          <View style={[styles.ring, styles.rightRing, { backgroundColor: ui.anniversaryIcon.binding }]} />
        </View> : <Image source={kind === "diary" ? DIARY_SLOT_IMAGE : ALBUM_SLOT_IMAGE}
          style={styles.slotImage} resizeMode="contain" />}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  well: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.chip,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  icon: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  slotImage: {
    width: 22,
    height: 22,
  },
  calendar: { position: "absolute", top: 2, left: 2, right: 2, bottom: 2, transform: [{ rotate: "-9deg" }] },
  sheet: { ...StyleSheet.absoluteFill, top: 3, borderRadius: RADIUS.micro / 2 },
  face: { ...StyleSheet.absoluteFill, bottom: 2, borderRadius: RADIUS.micro / 2, overflow: "hidden" },
  band: { height: 6 },
  mark: { width: 5, height: 5, borderRadius: 1, alignSelf: "center", marginTop: 2, transform: [{ rotate: "45deg" }] },
  ring: { width: 2, height: 5, position: "absolute", top: -2, borderRadius: RADIUS.chip },
  leftRing: { left: 4 },
  rightRing: { right: 4 },
});
