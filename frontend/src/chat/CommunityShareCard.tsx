import { memo, useEffect, useState } from "react";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import type { CommunityShare } from "../community/share-message";

type CardImage = { uri: string; headers: Record<string, string> };
export type ResolveSharedImage = (postId: string, path: string) => Promise<CardImage | undefined>;

export const CommunityShareCard = memo(function CommunityShareCard({ share, note, resolveImage }: {
  share: CommunityShare;
  note: string;
  resolveImage?: ResolveSharedImage;
}) {
  const { ui } = useSkin();
  const { postId, imagePath } = share;
  const [image, setImage] = useState<{ postId: string; path: string; source: CardImage }>();
  useEffect(() => {
    if (!imagePath || !resolveImage) return;
    let active = true;
    void resolveImage(postId, imagePath).then(source => {
      if (active && source) setImage({ postId, path: imagePath, source });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [imagePath, postId, resolveImage]);
  const thumbnail = image?.postId === postId && image.path === imagePath ? image.source : undefined;
  return (
    <View style={[styles.card, { borderColor: ui.highlight }]}>
      <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
      <View style={styles.heading}>
        <Text numberOfLines={1} style={[styles.title, { color: ui.ink }]}>
          {share.author}的{share.kind === "comment" ? "评论" : "动态"}
        </Text>
        <Ionicons name="chevron-forward" size={16} color={ui.secondaryIcon} />
      </View>
      {thumbnail && <Image source={thumbnail} style={styles.image} contentFit="cover" transition={0} cachePolicy="none" />}
      <Text numberOfLines={3} style={{ color: ui.ink }}>{share.excerpt || "图片动态"}</Text>
      {note !== "" && <Text style={{ color: ui.muted }}>{note}</Text>}
    </View>
  );
});

const styles = StyleSheet.create({
  card: { minWidth: 156, borderWidth: 0.5, borderRadius: RADIUS.cardInner,
    padding: SPACING.concentricPadding, gap: SPACING.concentricPadding, overflow: "hidden" },
  heading: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  title: { fontWeight: "600", flex: 1 },
  image: { width: "100%", aspectRatio: 2, borderRadius: RADIUS.micro },
});
