import type { PostVisibility } from "../../../contracts/community.ts";

export const POST_VISIBILITY_LABELS = {
  PUBLIC: "所有人可见",
  FOLLOWERS: "仅粉丝可见",
  PRIVATE: "仅当前账号可见",
} satisfies Record<PostVisibility, string>;
