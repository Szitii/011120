export function buildPostShareUrl(postId: string): string | undefined {
  const base = process.env.EXPO_PUBLIC_COMMUNITY_SHARE_BASE_URL?.trim();
  if (!base) return;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return;
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/${encodeURIComponent(postId)}`;
    return url.href;
  } catch {
    return undefined;
  }
}
