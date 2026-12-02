import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import type { ActorContext, PostVisibility } from "../../../contracts/community";

export const POST_VISIBILITIES = ["PUBLIC", "FOLLOWERS", "PRIVATE"] as const;

export type CommunityPrivacy = {
  defaultVisibility: PostVisibility;
  showBookmarks: boolean;
  showLikes: boolean;
};

const defaults: CommunityPrivacy = { defaultVisibility: "PUBLIC", showBookmarks: true, showLikes: true };
const restricted: CommunityPrivacy = { defaultVisibility: "PRIVATE", showBookmarks: false, showLikes: false };

function decode(raw: string | null): CommunityPrivacy {
  if (!raw) return defaults;
  const stored = JSON.parse(raw) as Partial<CommunityPrivacy> | null;
  return {
    defaultVisibility: POST_VISIBILITIES.find(value => value === stored?.defaultVisibility) ?? "PRIVATE",
    showBookmarks: stored?.showBookmarks === true,
    showLikes: stored?.showLikes === true,
  };
}

export function useCommunityPrivacy(ownerId?: string, viewer?: ActorContext) {
  const key = ownerId && viewer && `companion:community-privacy:v1:${JSON.stringify([ownerId, viewer.kind, viewer.id])}`;
  const [loaded, setLoaded] = useState<{ key: string; value: CommunityPrivacy; readError?: boolean }>();
  useEffect(() => {
    if (!key) return;
    let current = true;
    void AsyncStorage.getItem(key).then(decode).then(value => {
      if (current) setLoaded({ key, value });
    }).catch(() => {
      if (current) setLoaded({ key, value: restricted, readError: true });
    });
    return () => { current = false; };
  }, [key]);

  const current = loaded?.key === key ? loaded : undefined;
  return {
    value: current?.value,
    readError: current?.readError ?? false,
    save: key && current ? async (value: CommunityPrivacy) => {
      await AsyncStorage.setItem(key, JSON.stringify(value));
      setLoaded(previous => previous?.key === key ? { key, value } : previous);
    } : undefined,
  };
}
