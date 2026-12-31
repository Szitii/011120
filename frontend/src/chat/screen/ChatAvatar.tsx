import { Pressable } from "../../components/TouchTarget";
import { StableAvatar } from "../../components/StableAvatar";

export function ChatAvatar({ entityId, name, owner, avatar, size, onPress }: {
  entityId?: string;
  name: string;
  owner?: boolean;
  avatar?: string | null;
  size: number;
  onPress?: () => void;
}) {
  const face = <StableAvatar entityId={entityId ?? name} name={name} role={owner ? "owner" : "companion"} uri={avatar} size={size} />;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的主页`}
    hitSlop={6} onPress={onPress}>{face}</Pressable> : face;
}
