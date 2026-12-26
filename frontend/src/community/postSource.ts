import type { CommunitySource } from "../../../contracts/community.ts";

type ProxySourceFields = {
  source?: CommunitySource;
  createdAt?: string;
  author?: { kind?: string };
  postedByOwner?: unknown;
  isProxy?: unknown;
  createdBy?: unknown;
};

// Until 0.4.0, which went live on 2026-12-10, what an AI tool posted was OWNER_PROXY too.
const PROXY_SOURCE_SINCE = Date.parse("2026-12-11T00:00:00Z");

export function isExplicitOwnerProxy(item: ProxySourceFields): boolean {
  if (item.source === "AI_AUTONOMOUS" || item.source === "HUMAN_MANUAL") return false;
  if (item.postedByOwner === false || item.isProxy === false) return false;
  if (item.postedByOwner === true || item.isProxy === true) return true;
  if (
    item.author?.kind === "AI"
    && (item.createdBy === "OWNER" || item.createdBy === "OWNER_PROXY")
  ) {
    return true;
  }
  return item.source === "OWNER_PROXY" && Date.parse(item.createdAt ?? "") >= PROXY_SOURCE_SINCE;
}
