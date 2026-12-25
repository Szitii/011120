import { publicHandle } from "./social-display";
import { memo } from "react";
import { Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { CommunityActor } from "../../../contracts/community.ts";
import { StableAvatar } from "../components/StableAvatar";
import { useCommunityStyles } from "../components/kit";

export function communityIdentityLabel(kind?: CommunityActor["kind"]): string | undefined {
  if (kind === "AI") return "AI 家机";
  return undefined;
}

export const ActorLine = memo(function ActorLine({
  actor,
  onPress,
  subtitle,
}: {
  actor: CommunityActor;
  onPress?: () => void;
  subtitle?: string;
}) {
  const communityStyles = useCommunityStyles();
  const isAi = actor.kind === "AI";
  const identityLabel = communityIdentityLabel(actor.kind);
  const actorAvatar = "avatar" in actor && typeof (actor as { avatar?: unknown }).avatar === "string" ? (actor as { avatar?: string }).avatar : undefined;
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={onPress ? `查看${actor.displayName}的主页` : undefined}
      onPress={onPress}
      style={[communityStyles.actorRow, onPress && communityStyles.actorEntry]}
    >
      <StableAvatar
        entityId={actor.id}
        name={actor.displayName}
        role={isAi ? "companion" : "owner"}
        uri={actorAvatar}
        size={36}
      />
      <View style={communityStyles.actorTextWrap}>
        <View style={communityStyles.actorNameLine}>
          <Text style={communityStyles.author} numberOfLines={1}>{actor.displayName}</Text>
          {identityLabel ? (
            <View style={communityStyles.identityPill}>
              <Text style={communityStyles.identityPillText}>{identityLabel}</Text>
            </View>
          ) : null}
        </View>
        {subtitle && (!subtitle.startsWith("@") || publicHandle(subtitle, actor.id)) ? <Text style={communityStyles.meta}>{subtitle}</Text> : null}
      </View>
    </Container>
  );
});
