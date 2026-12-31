import { useCallback, useEffect, useMemo, useState } from "react";
import { Animated, BackHandler, View } from "react-native";
import { CommunityButton } from "../components/kit";
import { SubPageHeader } from "../components/SubPageHeader";
import type { OwnerCompanionSummary } from "../contracts";
import { useSkin } from "../theme/SkinProvider";
import type { DiaryClient } from "./client";
import { markDiaryRead } from "./diary-read";
import { DiaryReader } from "./DiaryReader";
import { DiaryShelf } from "./DiaryShelf";
import { createStyles } from "./styles";
import { useDiary } from "./useDiary";
import { useDiaryShare } from "./useDiaryShare";
import { usePageTurn } from "./usePageTurn";

/** The diaries on their shelf, and the one that is open. */
export function DiaryScreen({
  client,
  companionId,
  companionName,
  companions = [],
  ownerId,
  onSelectCompanion,
  onBack,
  entryId,
  evenings,
  reducedMotion = false,
}: {
  client: DiaryClient;
  companionId: string;
  companionName: string;
  companions?: OwnerCompanionSummary[];
  /** Whose phone it is: what was read here is no news on the home page. */
  ownerId?: string;
  entryId?: string;
  /** As DiaryFrequency has it. */
  evenings: boolean;
  reducedMotion?: boolean;
  onSelectCompanion?: (companion: OwnerCompanionSummary) => void;
  onBack?: () => void;
}) {
  const { skin, ui } = useSkin();
  const ds = useMemo(() => createStyles(ui, skin.isDark), [ui, skin.isDark]);
  const [bookOpen, setBookOpen] = useState(Boolean(entryId));
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const diary = useDiary({ client, companionId, bookOpen, closeMenu });
  const { cursor, loading, loadingOlder, readError, read, canLookFurther, shelf } = diary;
  const share = useDiaryShare(companionName, diary.session);
  const leave = useCallback(() => {
    closeMenu();
    setBookOpen(false);
  }, [closeMenu]);
  const turn = usePageTurn({ diary, bookOpen, startId: entryId, reducedMotion, menuOpen, onLeave: leave });
  const { entry, close: closeBook } = turn;
  const seeking = Boolean(entryId && turn.selectedId === entryId && !turn.found);
  useEffect(() => {
    if (bookOpen && !seeking && entry && ownerId) markDiaryRead({ ownerId, companionId }, entry);
  }, [bookOpen, companionId, entry, ownerId, seeking]);
  useEffect(() => {
    if (!bookOpen || !seeking || loading || loadingOlder || readError || !cursor || !canLookFurther()) return;
    void read(cursor);
  }, [bookOpen, canLookFurther, cursor, loading, loadingOlder, read, readError, seeking]);

  // Back does what the arrow on the open book does: first the shelf, then out.
  useEffect(() => {
    if (!bookOpen) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeBook();
      return true;
    });
    return () => subscription.remove();
  }, [bookOpen, closeBook]);

  if (!bookOpen) {
    return (
      <View style={ds.screen}>
        <SubPageHeader title="日记" onBack={onBack} serifTitle />
        {shelf.failed && <CommunityButton label="重新读取书架" onPress={shelf.retry} />}
        <View style={ds.shelfBody}>
          <Animated.View style={{ width: "100%", alignItems: "center", transform: [{ scale: turn.motion.scale }] }}>
            <DiaryShelf
              id={companionId}
              name={companionName}
              companions={companions}
              meta={shelf.meta}
              metaById={shelf.byId}
              reducedMotion={reducedMotion}
              onSelect={onSelectCompanion}
              onOpen={() => { turn.open(); setBookOpen(true); }}
            />
          </Animated.View>
        </View>
      </View>
    );
  }

  return <DiaryReader client={client} companionId={companionId} companionName={companionName} evenings={evenings}
    diary={diary} turn={turn} share={share} seeking={seeking} menuOpen={menuOpen} onMenu={setMenuOpen} ds={ds} />;
}
