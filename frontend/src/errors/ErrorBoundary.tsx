import { Component, createContext, useContext, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { Pressable } from "../components/TouchTarget";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { BUILTIN_SKINS, themePalette } from "../theme/skinTokens";
import { noteError } from "./reporter";

const plain = themePalette(BUILTIN_SKINS.default);

interface BoundaryProps {
  children: ReactNode;
  fallback: (retry: () => void) => ReactNode;
  /** Another page, or the same one shown again: a new chance. */
  resetKey?: unknown;
  /** Which page this is, for one that is drawn before anybody opens it. Without it: the page the app is on. */
  screen?: string;
}

/** Keeps an error while drawing to the part it happened in: without one, React takes the whole app off the screen. */
class ErrorBoundary extends Component<BoundaryProps, { broken: boolean; resetKey?: unknown }> {
  override state = { broken: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() { return { broken: true }; }

  static getDerivedStateFromProps(props: BoundaryProps, state: { resetKey?: unknown }) {
    return props.resetKey === state.resetKey ? null : { broken: false, resetKey: props.resetKey };
  }

  override componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    void noteError(error, { fatal: true, componentStack: info.componentStack, screen: this.props.screen });
  }

  override render() {
    return this.state.broken ? this.props.fallback(() => this.setState({ broken: false })) : this.props.children;
  }
}

/** Leaves the page that broke for one that works; the app's navigation provides it. */
export const LeaveBrokenPage = createContext<(() => void) | undefined>(undefined);

const NOTED = "问题会自动报给我们，不含你写的内容。";

/** Around one page: the rest of the app stays, with a page in its place that says so. */
export function PageBoundary({ children, resetKey, screen }: Omit<BoundaryProps, "fallback">) {
  const leave = useContext(LeaveBrokenPage);
  return <ErrorBoundary resetKey={resetKey} screen={screen} fallback={retry =>
    <View accessibilityLiveRegion="polite" style={styles.page}>
      <GlassEmptyState icon="construct-outline" title="这一页没能显示出来" subtitle={`可以重试，或先回到首页。${NOTED}`}
        actionLabel="重试" onAction={retry} secondaryActionLabel={leave && "回到首页"} onSecondaryAction={leave} />
    </View>}>{children}</ErrorBoundary>;
}

/**
 * Around the whole app. Its page uses nothing of the app but the colours: any other part may be what broke,
 * the theme included. Trying again starts from the first page, so there is no second button for that.
 */
export function AppBoundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={retry =>
    <View accessibilityLiveRegion="polite" style={[styles.page, styles.app]}>
      <Text accessibilityRole="header" style={styles.title}>家机社区遇到了问题</Text>
      <Text style={styles.text}>可以重试，会回到首页。{NOTED}如果一直这样，请关掉再打开。</Text>
      <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
        <Text style={styles.buttonText}>重试</Text>
      </Pressable>
    </View>}>{children}</ErrorBoundary>;
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: "center", justifyContent: "center" },
  app: { padding: SPACING.sectionGap, gap: SPACING.gridGap, backgroundColor: plain.background[0] },
  title: { fontSize: 20, fontWeight: "700", textAlign: "center", color: plain.ink },
  text: { maxWidth: 320, fontSize: 14, lineHeight: 21, textAlign: "center", color: plain.muted },
  button: { minHeight: 44, minWidth: 120, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center",
    paddingHorizontal: SPACING.sectionGap, backgroundColor: plain.primaryFill },
  buttonText: { fontSize: 15, fontWeight: "700", color: plain.primaryInk },
});
