import { memo, useEffect, useState } from "react";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { SHARE_UNAVAILABLE, type ShareDisplay } from "../community/share-message";

type CardImage = { uri: string; headers: Record<string, string> };
export type ResolveSharedImage = (postId: string, path: string) => Promise<CardImage | undefined>;

export const CommunityShareCard = memo(function CommunityShareCard({ share, resolveImage }: {
  share: ShareDisplay;
  resolveImage?: ResolveSharedImage;
}) {
  const { ui } = useSkin();
  const card = share.available ? share.share : undefined;
  const comment = card?.kind === "comment";
  const postId = card?.postId;
  const imagePath = card?.imagePath;
  const [image, setImage] = useState<{ postId: string; path: string; source: CardImage }>();
  useEffect(() => {
    if (!postId || !imagePath || !resolveImage) return;
    let active = true;
    void resolveImage(postId, imagePath).then(source => {
      if (active && source) setImage({ postId, path: imagePath, source });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [imagePath, postId, resolveImage]);
  const thumbnail = image && image.postId === postId && image.path === imagePath ? image.source : undefined;
  return (
    <View style={[styles.card, { borderColor: ui.highlight }]}>
      <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} variant="popover" style={StyleSheet.absoluteFill} />
      {share.available ? <>
        <View style={styles.heading}>
          <Text numberOfLines={1} style={[styles.title, { color: ui.ink }]}>
            {share.share.author}的{comment ? "评论" : "动态"}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={ui.secondaryIcon} />
        </View>
        {imagePath && <View style={[styles.image, { backgroundColor: ui.accentWash }]}>
          {thumbnail ? <Image source={thumbnail} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} cachePolicy="memory" />
            : <Ionicons name="image-outline" size={18} color={ui.muted} />}
        </View>}
        {share.share.excerpt ? <Text numberOfLines={3} style={[styles.excerpt, { color: ui.ink }]}>{share.share.excerpt}</Text> : null}
        {share.note !== "" && <Text numberOfLines={2} style={[styles.note, { color: ui.muted }]}>{share.note}</Text>}
        <View style={[styles.source, { borderColor: ui.line }]}>
          <Ionicons name={comment ? "chatbubble-outline" : "document-text-outline"} size={12} color={ui.secondaryIcon} />
          <Text style={[styles.sourceLabel, { color: ui.muted }]}>{comment ? "社区评论" : "社区动态"}</Text>
        </View>
      </> : <Text style={[styles.excerpt, { color: ui.muted }]}>{SHARE_UNAVAILABLE}</Text>}
    </View>
  );
});

const styles = StyleSheet.create({
  card: { minWidth: 156, width: 218, maxWidth: "100%", borderWidth: 0.5, borderRadius: RADIUS.cardInner,
    padding: SPACING.concentricPadding, gap: 5, overflow: "hidden" },
  heading: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  title: { fontWeight: "600", flex: 1 },
  image: { width: "100%", aspectRatio: 16 / 9, borderRadius: RADIUS.micro, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  excerpt: { fontSize: 13, lineHeight: 18 },
  note: { fontSize: 12, lineHeight: 17 },
  source: { flexDirection: "row", alignItems: "center", gap: 5,
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 5 },
  sourceLabel: { fontSize: 11 },
});
