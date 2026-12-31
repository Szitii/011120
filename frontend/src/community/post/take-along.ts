import { setStringAsync } from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import type { CommunityPost } from "../../../../contracts/community.ts";
import { exportImageToLibrary } from "../../album/mediaFiles";
import { communityRequestKey } from "../../utils/keys.ts";
import { savedImagesMessage } from "../post-menu";
import type { CommunityPageState } from "../useCommunityPage";

export async function copyText({ active, setNotice }: CommunityPageState, text: string) {
  try {
    const copied = await setStringAsync(text);
    if (active.current) setNotice(copied ? "已复制内容" : "复制未完成，请重试。");
  } catch {
    if (active.current) setNotice("复制未完成，请重试。");
  }
}

export async function savePostImages({ client, active, setNotice }: CommunityPageState, post: CommunityPost) {
  if (!client?.postMediaSource) return;
  const images = (post.media ?? []).filter(item => item.kind === "IMAGE");
  let saved = 0;
  try {
    for (const image of images) {
      const source = await client.postMediaSource(image.path);
      if (!source) continue;
      const suffix = /\.(?:png|jpe?g|webp|heic|gif)$/i.exec(image.path)?.[0] ?? ".jpg";
      const file = new File(Paths.cache, communityRequestKey() + suffix);
      try {
        await File.downloadFileAsync(source.uri, file, { headers: source.headers });
        const result = await exportImageToLibrary(() => file.uri);
        if (result.status === "saved") saved++;
        else if (result.status === "denied") break;
      } finally {
        if (file.exists) file.delete();
      }
    }
  } catch { /* Report the number actually saved below. */ }
  if (active.current) setNotice(savedImagesMessage(saved, images.length));
}
