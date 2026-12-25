import { StyleSheet } from "react-native";
import { RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";

const BUTTON_HEIGHT = 48;

export const createStyles = (ui: UiPalette) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  layout: {
    flexGrow: 1,
    justifyContent: "center",
    alignSelf: "center",
    width: "100%",
    maxWidth: 400,
    paddingHorizontal: 22,
    paddingVertical: 28,
    gap: 20,
  },
  glassCapsuleWrap: {
    width: "100%",
    borderRadius: RADIUS.roomFrame,
    borderWidth: 0.75,
    overflow: "hidden",
  },
  capsuleInner: {
    padding: 22,
    gap: 12,
  },
  welcomeHeader: {
    alignItems: "center",
    marginBottom: 4,
    gap: 4,
  },
  title: { fontSize: 24, fontWeight: "700", color: ui.ink },
  subtitle: { fontSize: 13, color: ui.muted, textAlign: "center" },
  fieldsWrap: {
    gap: 6,
  },
  label: { fontSize: 13, fontWeight: "600", color: ui.ink, marginTop: 4 },
  input: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: RADIUS.cardInner,
    color: ui.ink,
    backgroundColor: "transparent",
    fontSize: 14.5,
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
  },
  passwordInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: "transparent",
  },
  passwordToggle: {
    alignSelf: "stretch",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  passwordTogglePressed: { opacity: 0.6 },
  message: { color: ui.danger, fontSize: 13, lineHeight: 19, textAlign: "center" },
  success: { color: ui.ink, fontSize: 14, lineHeight: 21, textAlign: "center" },
  submitRow: {
    width: "100%",
    alignItems: "center",
    marginTop: 8,
  },
  successHalo: {
    position: "absolute",
    width: BUTTON_HEIGHT,
    height: BUTTON_HEIGHT,
    borderRadius: BUTTON_HEIGHT / 2,
    borderWidth: 1.5,
  },
  morphButtonShell: {
    height: BUTTON_HEIGHT,
    borderWidth: 0.75,
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  morphButtonHit: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  fallbackButton: {
    height: BUTTON_HEIGHT,
    borderRadius: RADIUS.pill,
    borderWidth: 0.75,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.48 },
  buttonText: { fontSize: 15, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", marginTop: 2 },
  link: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center", alignItems: "center" },
  linkText: { color: ui.accentInk, fontSize: 13.5, fontWeight: "600" },
});
