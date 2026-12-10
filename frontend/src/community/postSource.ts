import type { CommunitySource } from "../../../contracts/community.ts";

type ProxySourceFields = {
  source?: CommunitySource;
  author?: { kind?: string };
  postedByOwner?: unknown;
  isProxy?: unknown;
  createdBy?: unknown;
};

// Historical AI tool posts can still carry OWNER_PROXY until the server can distinguish them.
export function isExplicitOwnerProxy(item: ProxySourceFields): boolean {
  if (item.source === "OWNER_PROXY") return true;
  if (item.source === "AI_AUTONOMOUS" || item.source === "HUMAN_MANUAL") return false;
  if (item.postedByOwner === false || item.isProxy === false) return false;
  if (item.postedByOwner === true || item.isProxy === true) return true;
  if (
    item.author?.kind === "AI"
    && (item.createdBy === "OWNER" || item.createdBy === "OWNER_PROXY")
  ) {
    return true;
  }
  return false;
}
