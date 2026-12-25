import { Text, View } from "react-native";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { CommunityButton as Button, useCommunityStyles } from "../components/kit.tsx";
import { TopGlassToast } from "../components/TopGlassToast";
import { useConnectionIssue } from "../state/useConnectionIssue";
import { errorPlaces } from "./page-errors";
import type { CommunityPageState } from "./useCommunityPage";
import type { PageRead } from "./usePageRead";

/** What went wrong on this page and how to try again: `notices` in the page, `toast` in passing over it. See `errorPlaces`. */
export function usePageErrors(page: CommunityPageState, reading: PageRead, { listed, asking }: { listed?: boolean; asking?: boolean } = {}) {
  const s = useCommunityStyles();
  const offline = useConnectionIssue();
  const { busy, error, setError, failedRead, notice, setNotice, ownUnavailable } = page;
  const { data, loading, load, refresh } = reading;
  const { inPage, inPassing } = errorPlaces({ error, failedRead: failedRead !== undefined, listed, asking, offline, hasData: data !== undefined });
  return {
    inPage,
    notices: <>
      {inPage && (
        failedRead ? (
          <GlassEmptyState
            icon="cloud-offline-outline"
            title={error}
            actionLabel="重试加载社区"
            retrying={loading || busy}
            onAction={() => void load(data ? failedRead.cursor : undefined, true)}
            compact
          />
        ) : (
          <Text accessibilityRole="alert" style={s.error}>{error}</Text>
        )
      )}
      {ownUnavailable && !offline && !inPage && (
        <View>
          <Text accessibilityRole="alert" style={s.error}>当前身份资料暂时无法加载，部分操作不可用。</Text>
          {!failedRead && <Button label="重试读取社区资料" disabled={loading || busy} onPress={() => void refresh()} />}
        </View>
      )}
    </>,
    toast: <TopGlassToast message={notice || (inPassing ? error : undefined)}
      onHide={() => notice ? setNotice("") : setError("")} />,
  };
}
