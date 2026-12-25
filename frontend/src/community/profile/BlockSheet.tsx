import { Text, View } from "react-native";
import type { CommunityProfile } from "../../../../contracts/community.ts";
import { BottomSheet } from "../../components/BottomSheet.tsx";
import { CommunityButton as Button, useCommunityStyles } from "../../components/kit.tsx";
import { useSkin } from "../../theme/SkinProvider";
import { communityRequestKey } from "../../utils/keys.ts";
import { clearPostMedia } from "../PostImage.tsx";
import type { CommunityPageState } from "../useCommunityPage";

/** Asks before somebody is blocked, and says so here when it did not work. */
export function BlockSheet({ page, person, onClose }: { page: CommunityPageState; person?: CommunityProfile; onClose: () => void }) {
  const { client, viewer, store, busy, busyRef, mutate, error, setError, onBlocked, onChanged, onNavigate } = page;
  const s = useCommunityStyles();
  const { skin } = useSkin();

  function close() {
    if (busyRef.current) return;
    onClose();
    setError("");
  }

  return (
    <BottomSheet glass visible={Boolean(person)} title="屏蔽对方" onClose={close}>
      {client && person && (
        <>
          <Text style={[s.body, { color: skin.colors.ink, marginBottom: 12 }]}>
            屏蔽 {person.displayName}？这会屏蔽对方的全部关联身份。当前身份将与对方互不可见，不能关注或评论，已有的双向关注也会解除。
          </Text>
          <View style={s.row}>
            <Button label="取消" disabled={busy} onPress={close} />
            <Button
              primary
              label="确认屏蔽"
              disabled={busy}
              onPress={() => void mutate(() => client.block(viewer, person.id, true, communityRequestKey()), {
                success: () => {
                  store.revokeAuthor(person.id);
                  clearPostMedia();
                  void onBlocked?.(person.kind === "HUMAN" ? person.id : undefined).catch(() => undefined);
                },
                after: () => {
                  onChanged();
                  onNavigate({ type: "blocks" });
                },
              })}
            />
          </View>
        </>
      )}
      {error !== "" && (
        <Text accessibilityRole="alert" style={[s.error, { marginTop: 10 }]}>
          {error} 请重试。
        </Text>
      )}
    </BottomSheet>
  );
}
