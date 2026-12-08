type ProxySourceFields = {
  author?: { kind?: string };
  postedByOwner?: unknown;
  isProxy?: unknown;
  createdBy?: unknown;
};

/**
 * Only show "用户代发" when the payload explicitly flags manual owner proxy
 * posting (`postedByOwner === true`, `isProxy === true`, or AI post with
 * `createdBy` set to `OWNER` / `OWNER_PROXY`). When explicit proxy fields are
 * omitted (including legacy `source: "OWNER_PROXY"` on autonomous AI posts),
 * default to autonomous companion publishing and hide the badge.
 */
export function isExplicitOwnerProxy(item: ProxySourceFields): boolean {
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
