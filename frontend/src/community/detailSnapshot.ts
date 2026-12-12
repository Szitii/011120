import type { ActorContext, CommunityProfile } from "../../../contracts/community.ts";
import type { CommunityClient } from "./client.ts";
import { snapshotFollowing } from "./social-display.ts";

export type FollowTarget = Pick<CommunityProfile, "id" | "displayName" | "isSelf" | "following">;

class Relationships {
  own?: CommunityProfile;
  following = new Map<string, boolean>();
  followers = new Set<string>();
  complete = false;
  writes = 0;
  private revision = 0;

  author(actor?: Pick<CommunityProfile, "id" | "displayName">): FollowTarget | undefined {
    if (!actor) return;
    const following = snapshotFollowing(actor.id, this.following, this.complete || this.own?.followingCount === 0);
    if (following !== undefined) return { ...actor, following, isSelf: actor.id === this.own?.id };
  }

  // Warm just the first page per direction, never one request per feed author.
  warm(client: CommunityClient, viewer: ActorContext) {
    const revision = ++this.revision;
    const writes = this.writes;
    for (const direction of ["following", "followers"] as const) {
      void client[direction](viewer).then(page => {
        if (revision !== this.revision || writes !== this.writes) return;
        if (direction === "following") {
          this.complete = !page.nextCursor;
          if (this.complete) this.following.clear();
          for (const row of page.items) this.following.set(row.actor.id, true);
        } else {
          if (!page.nextCursor) this.followers.clear();
          for (const row of page.items) this.followers.add(row.actor.id);
        }
      }).catch(() => undefined);
    }
  }
}

const sessions = new WeakMap<CommunityClient, Map<string, Relationships>>();
export function relationships(client: CommunityClient | undefined, viewer: ActorContext) {
  if (!client) return new Relationships();
  const profiles = sessions.get(client) ?? new Map<string, Relationships>();
  sessions.set(client, profiles);
  const key = viewer.kind + ":" + viewer.id;
  const snapshot = profiles.get(key) ?? new Relationships();
  profiles.set(key, snapshot);
  return snapshot;
}
