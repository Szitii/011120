import { memo, useMemo, useState } from "react";
import { View, type ImageStyle } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { PostMedia } from "../../../contracts/community.ts";
import { MediaLightbox } from "../components/MediaLightbox";
import { RADIUS } from "../theme/layoutTokens";
import { type MediaResolver, AuthPostImage } from "./PostImage";
import { useCommunityStyles } from "../components/kit";

const mediaTileImage: ImageStyle = { width: "100%", height: "100%" };
const previewImage: ImageStyle = { width: "100%", height: "100%", backgroundColor: "transparent" };

export const PostMediaGrid = memo(function PostMediaGrid({ media, postId, publicMedia, resolveMedia, cacheScope }: {
  media: PostMedia[];
  postId: string;
  publicMedia: boolean;
  resolveMedia?: MediaResolver;
  cacheScope?: string;
}) {
  const s = useCommunityStyles();
  const [previewIndex, setPreviewIndex] = useState<number>();
  const [zoomableByKey, setZoomableByKey] = useState<Record<string, boolean>>({});
  const images = media.filter(item => item.kind === "IMAGE").slice(0, 9);
  const single = images.length === 1 ? images[0] : undefined;
  const ratio = single?.width && single.height ? Math.max(0.75, Math.min(1.8, single.width / single.height)) : 4 / 3;
  const singleStyle = useMemo<ImageStyle>(() => ({
    width: "100%", aspectRatio: ratio, maxHeight: 420, borderRadius: RADIUS.cardInner, overflow: "hidden",
  }), [ratio]);
  const columns = images.length === 2 || images.length === 4 ? 2 : 3;
  if (!images.length) return null;

  return (
    <>
      {single ? (
        <Pressable accessibilityRole="button" accessibilityLabel={single.alt ?? "查看大图"} onPress={() => setPreviewIndex(0)}>
          <AuthPostImage path={single.path} alt={single.alt} postId={postId} publicMedia={publicMedia}
            resolveMedia={resolveMedia} cacheScope={cacheScope} style={singleStyle} />
        </Pressable>
      ) : (
        <View style={s.mediaGrid}>
          {Array.from({ length: Math.ceil(images.length / columns) }, (_, row) => (
            <View key={row} style={s.mediaRow}>
              {Array.from({ length: columns }, (_, col) => {
                const idx = row * columns + col;
                const item = images[idx];
                if (!item) return <View key={col} style={s.mediaTile} />;
                return (
                  <Pressable
                    key={`${item.path}:${idx}`}
                    accessibilityRole="button"
                    accessibilityLabel={item.alt ?? `查看第 ${idx + 1} 张图片`}
                    onPress={() => setPreviewIndex(idx)}
                    style={s.mediaTile}
                  >
                    <AuthPostImage path={item.path} alt={item.alt} postId={postId} publicMedia={publicMedia}
                      resolveMedia={resolveMedia} cacheScope={cacheScope} style={mediaTileImage} />
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      )}
      {previewIndex !== undefined && (
        <MediaLightbox
          initialIndex={Math.min(previewIndex, images.length - 1)}
          onClose={() => setPreviewIndex(undefined)}
          items={images.map((item, index) => {
            const itemKey = `${item.path}:${index}`;
            return {
              key: itemKey,
              canZoom: zoomableByKey[itemKey] !== false,
              render: () => (
                <AuthPostImage
                  retryable
                  path={item.path}
                  alt={item.alt}
                  postId={postId}
                  publicMedia={publicMedia}
                  resolveMedia={resolveMedia}
                  cacheScope={cacheScope}
                  contentFit="contain"
                  draggable={false}
                  style={previewImage}
                  onLoadStateChange={ready => {
                    setZoomableByKey(prev => (prev[itemKey] === ready ? prev : { ...prev, [itemKey]: ready }));
                  }}
                />
              ),
            };
          })}
        />
      )}
    </>
  );
});
