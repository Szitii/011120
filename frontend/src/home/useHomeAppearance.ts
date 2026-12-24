import type { HomeScope } from "./keys";
import type { RoomArtworkDraft } from "./roomLocalArtwork";
import { writesRoomArtwork } from "./roomAppearanceDraft";
import { applyRoomDecor, type RoomDecor } from "./roomLayout";
import { useRoomLayout } from "./useRoomLayout";
import { useRoomLocalArtwork } from "./useRoomLocalArtwork";

export function useHomeAppearance(scope: HomeScope | undefined) {
  const layout = useRoomLayout(scope);
  const artwork = useRoomLocalArtwork(scope);

  async function apply(decor: RoomDecor, draft: RoomArtworkDraft) {
    if (!layout.value || layout.saving || artwork.loading || artwork.busy) return false;
    const next = applyRoomDecor(layout.value, decor);
    if (!writesRoomArtwork(draft, artwork.installed, artwork.readError)) return layout.save(next);
    if (!artwork.supported || artwork.readError) return false;
    return layout.save(next, encoded => artwork.apply(draft, encoded));
  }

  return { layout, artwork, apply };
}

export type HomeAppearance = ReturnType<typeof useHomeAppearance>;
