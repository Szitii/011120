import { FeedPage } from "./feed/FeedPage";
import { BlocksPage } from "./lists/BlocksPage";
import { BookmarksPage } from "./lists/BookmarksPage";
import { LikersPage } from "./lists/LikersPage";
import { TopicPage } from "./lists/TopicPage";
import { PostPage } from "./post/PostPage";
import { ProfilePage } from "./profile/ProfilePage";
import type { CommunityScreenProps } from "./useCommunityPage";

export type { ManagedProfileActions } from "./useCommunityPage";

/** The community tab, or one page of the community. The page is chosen once: App gives every target a key of its own. */
export function CommunityScreen(props: CommunityScreenProps) {
  const { initialTarget: target } = props;
  if (!target) return <FeedPage {...props} />;
  switch (target.type) {
    case "topic": return <TopicPage {...props} target={target} />;
    case "bookmarks": return <BookmarksPage {...props} />;
    case "likers": return <LikersPage {...props} target={target} />;
    case "blocks": return <BlocksPage {...props} />;
    case "profile": return <ProfilePage {...props} target={target} />;
    case "detail": return <PostPage {...props} target={target} />;
  }
}
