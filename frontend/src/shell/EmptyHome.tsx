import { Text, View } from "react-native";
import { CommunityButton } from "../components/kit";
import { ErrorState, Loading } from "../components/PageStates";
import { createStyles } from "../components/page-styles";
import { useThemedStyles } from "../theme/SkinProvider";
import type { Roster } from "./roster";

/** The home tab while there is no room to show: from a companion's view, before the companions are read, or without any. */
export function EmptyHome({ asUser, ready, noCompanion, roster, onUser, onBring, onRetry }: {
  /** The user is there as themselves. */
  asUser: boolean;
  /** It is known whose home was open last. */
  ready: boolean;
  noCompanion: boolean;
  roster: Roster["state"];
  onUser: () => void;
  onBring: (path: "import" | "new") => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (!asUser) return <View style={styles.center}>
    <Text accessibilityRole="header" style={styles.centerTitle}>私人小家</Text>
    <Text style={styles.centerBody}>切回用户身份可查看房间和共同生活记录。</Text>
    <CommunityButton label="切回用户身份" primary onPress={onUser} />
  </View>;
  if (!ready) return <Loading label="正在准备小家…" />;
  if (noCompanion) return <View style={styles.center}>
    <Text accessibilityRole="header" style={styles.centerTitle}>小家还没有家机</Text>
    <Text style={styles.centerBody}>TA 已经在 ChatGPT、Claude、酒馆或别的地方陪着你？把 TA 带过来，这里就是 TA 的家。</Text>
    <CommunityButton label="带入已有家机" primary onPress={() => onBring("import")} />
    <CommunityButton label="新建家机" onPress={() => onBring("new")} />
  </View>;
  return roster.kind === "error"
    ? <ErrorState title={roster.title} retry={roster.retry} onRetry={onRetry} />
    : <Loading label="正在读取小家家机…" />;
}
