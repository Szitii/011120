import type { CommunityProfile } from "../../../../contracts/community.ts";
import type { CompanionProfile, OwnerCompanionSummary } from "../../contracts";
import type { CommunityTarget } from "../../state/navigation";
import { publicHandle } from "../social-display.ts";

const EMPTY_STATS = { postsCount: 0, followersCount: 0, followingCount: 0 };

/**
 * What stands at the top of a profile, from the best there is: the profile itself, what was seen of them where it was
 * opened, the user's own companion, or its private profile. Without a name there is nothing to show yet.
 */
export function profileHeading({ target, profile, managed, legacy }: {
  target: Extract<CommunityTarget, { type: "profile" }>;
  profile?: CommunityProfile;
  managed?: OwnerCompanionSummary;
  legacy?: CompanionProfile;
}) {
  const author = profile ?? (target.id && target.snapshot?.id === target.id ? target.snapshot : undefined);
  const legacyBio = legacy?.publicProfile.bio;
  return {
    entityId: author?.id ?? managed?.socialTwinId ?? undefined,
    kind: author?.kind ?? (managed || legacy ? "AI" as const : undefined),
    name: author?.displayName ?? managed?.displayName ?? legacy?.displayName,
    handle: publicHandle(author?.handle ?? managed?.handle ?? legacy?.handle, author?.id),
    avatar: author ? author.avatar : managed?.avatar,
    bio: author?.bio ?? (typeof legacyBio === "string" ? legacyBio : undefined),
    // Not in the community yet: nobody could have followed them. Otherwise unknown until it is read.
    stats: profile ?? (managed && managed.socialReady !== true ? EMPTY_STATS : undefined),
  };
}
