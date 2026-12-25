import type { ActorContext, CommunityFollow, CommunityPage, CommunityProfile } from "../../../contracts/community.ts";
import type { CommunityClient } from "./client.ts";
import { snapshotFollowing } from "./social-display.ts";

export type FollowTarget = Pick<CommunityProfile, "id" | "displayName" | "isSelf" | "following" | "followsYou">;

type Direction = "following" | "followers";

class Relationships {
  own?: CommunityProfile;
  following = new Map<string, boolean>();
  followers = new Set<string>();
  writes = 0;
  // The cursor up to which each of the viewer's two lists was read: undefined before its start, null after its end.
  private read: Record<Direction, string | null | undefined> = { following: undefined, followers: undefined };
  private ownWrites = 0;
  private revision = 0;

  author(actor?: Pick<CommunityProfile, "id" | "displayName">): FollowTarget | undefined {
    if (!actor) return;
    const following = snapshotFollowing(actor.id, this.following, this.read.following === null || this.own?.followingCount === 0);
    if (following !== undefined) return { ...actor, following, isSelf: actor.id === this.own?.id };
  }

  /** What the server says with a profile or a row of a list. Before 0.11.0 it says less. */
  heard({ id, following, followsYou }: { id: string; following?: boolean; followsYou?: boolean }) {
    if (following !== undefined) this.following.set(id, following);
    if (followsYou !== undefined) this.followers[followsYou ? "add" : "delete"](id);
  }

  /** A row read some time ago, with who is followed now. */
  latest<T extends { id: string; following?: boolean }>(row: T): T {
    const following = this.following.get(row.id);
    return row.following === undefined || following === undefined || following === row.following ? row : { ...row, following };
  }

  /** The viewer's own page as just read. Numbers that moved without a follow from here: the lists are asked for again. */
  setOwn(profile?: CommunityProfile) {
    const known = this.own;
    if (known && profile) {
      if (known.followersCount !== profile.followersCount) this.forget("followers");
      if (known.followingCount !== profile.followingCount && this.writes === this.ownWrites) this.forget("following");
    }
    this.own = profile;
    this.ownWrites = this.writes;
  }

  /** The viewer followed somebody or stopped, and the server said so. */
  wrote(id: string, following: boolean) {
    this.writes++;
    this.following.set(id, following);
  }

  forget(...directions: Direction[]) {
    for (const direction of directions.length ? directions : ["following", "followers"] as const) {
      this[direction].clear();
      this.read[direction] = undefined;
    }
  }

  private keep(direction: Direction, page: CommunityPage<CommunityFollow>) {
    for (const { actor: { id }, followsYou } of page.items) {
      this.heard(direction === "following" ? { id, following: true, followsYou } : { id, followsYou: true });
    }
  }

  /**
   * Which of `ids` the viewer follows, or is followed by. Answered from what was read before; only for somebody not
   * met there the list is read on, from where it was left. Nobody's list is read from its start for every page opened.
   * For a server before 0.11.0: from then on it says so with every profile and row, and this is not asked.
   */
  async among(client: CommunityClient, viewer: ActorContext, direction: Direction, ids: readonly string[], active = () => true): Promise<Set<string>> {
    const seen = new Set<string>();
    while (active() && this.read[direction] !== null && ids.some(id => !this[direction].has(id))) {
      const cursor = this.read[direction] ?? undefined;
      const { writes } = this;
      const page = await client[direction](viewer, cursor);
      // Somebody else read this page meanwhile, or it was asked for before a follow it does not know of.
      if ((this.read[direction] ?? undefined) !== cursor || writes !== this.writes) continue;
      this.keep(direction, page);
      this.read[direction] = page.nextCursor && !seen.has(page.nextCursor) ? page.nextCursor : null;
      if (page.nextCursor) seen.add(page.nextCursor);
    }
    return new Set(ids.filter(id => direction === "following" ? this.following.get(id) === true : this.followers.has(id)));
  }

  // Warm just the first page per direction, never one request per feed author.
  warm(client: CommunityClient, viewer: ActorContext) {
    const revision = ++this.revision;
    const writes = this.writes;
    for (const direction of this.own?.followsYou === undefined ? ["following", "followers"] as const : ["following"] as const) {
      void client[direction](viewer).then(page => {
        if (revision !== this.revision || writes !== this.writes) return;
        // The whole list is on this page: whoever is not is gone.
        if (!page.nextCursor) this[direction].clear();
        this.keep(direction, page);
        if (!page.nextCursor || this.read[direction] === undefined) this.read[direction] = page.nextCursor;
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
