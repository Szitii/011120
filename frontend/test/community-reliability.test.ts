import assert from "node:assert/strict";
import { test } from "node:test";
import {
  draftRepository,
  mergeLegacyDraftIntoBox,
  partitionRestorablePhotos,
  type DraftPhoto,
  type SavedPostDraft,
} from "../src/community/draftBox.ts";
import {
  createFeedBucketStore,
  createFeedScrollState,
  recordBucketScrollOffset,
  recordFeedScrollOffset,
  shouldFetchFeedBucket,
  switchFeedTabScroll,
  syncFeedBucketIdentity,
  updateFeedBucket,
} from "../src/community/feed-scroll.ts";
import {
  formatIdentityKey,
  IdentityRequestGuard,
  isRequestTokenValid,
} from "../src/community/request-scope.ts";

test("IdentityRequestGuard rejects late responses after identity switch", () => {
  const owner = { kind: "OWNER", id: "user-1" };
  const companion = { kind: "COMPANION", id: "comp-1" };
  const guard = new IdentityRequestGuard(owner);

  assert.equal(guard.identityKey, formatIdentityKey(owner));

  const feedReq = guard.begin();
  const likeReq = guard.capture();
  const bookmarkReq = guard.capture();

  assert.equal(feedReq(), true);
  assert.equal(likeReq(), true);
  assert.equal(bookmarkReq(), true);

  // Starting a newer single-slot feed request invalidates the older feed request,
  // while concurrent reaction requests under the same identity stay valid.
  const newerFeedReq = guard.begin();
  assert.equal(feedReq(), false);
  assert.equal(newerFeedReq(), true);
  assert.equal(likeReq(), true);
  assert.equal(bookmarkReq(), true);

  // Switching identity invalidates all prior requests from the old identity.
  const changed = guard.syncIdentity(companion);
  assert.equal(changed, true);
  assert.equal(guard.identityKey, formatIdentityKey(companion));
  assert.equal(newerFeedReq(), false);
  assert.equal(likeReq(), false);
  assert.equal(bookmarkReq(), false);

  // New identity requests are valid.
  const companionFeedReq = guard.begin(companion);
  assert.equal(companionFeedReq(), true);
  assert.equal(
    isRequestTokenValid({ epoch: 1, identityKey: "OWNER:user-1" }, { epoch: 2, identityKey: "COMPANION:comp-1" }),
    false,
  );
});

test("feed scroll state preserves independent offsets and caches for RECOMMENDED and FOLLOWING", () => {
  let state = createFeedScrollState<{ items: string[] }>(120);
  assert.equal(state.offsets.RECOMMENDED, 120);
  assert.equal(state.offsets.FOLLOWING, 0);

  state = recordFeedScrollOffset(state, "RECOMMENDED", 640);
  assert.equal(state.offsets.RECOMMENDED, 640);
  assert.equal(state.offsets.FOLLOWING, 0);

  // Switch from RECOMMENDED (640) to FOLLOWING (0)
  const toFollowing = switchFeedTabScroll(state, "RECOMMENDED", "FOLLOWING", 640, { items: ["r1", "r2"] });
  state = toFollowing.state;
  assert.equal(toFollowing.targetOffset, 0);
  assert.equal(toFollowing.cachedData, undefined);

  // Scroll FOLLOWING to 380, then switch back to RECOMMENDED
  state = recordFeedScrollOffset(state, "FOLLOWING", 380);
  const backToRecommended = switchFeedTabScroll(state, "FOLLOWING", "RECOMMENDED", 380, { items: ["f1"] });
  state = backToRecommended.state;
  assert.equal(backToRecommended.targetOffset, 640);
  assert.deepEqual(backToRecommended.cachedData, { items: ["r1", "r2"] });

  // Switch to FOLLOWING again and confirm offset 380 & cached snapshot are preserved
  const backToFollowing = switchFeedTabScroll(state, "RECOMMENDED", "FOLLOWING", 640, { items: ["r1", "r2"] });
  assert.equal(backToFollowing.targetOffset, 380);
  assert.deepEqual(backToFollowing.cachedData, { items: ["f1"] });

  // Negative/NaN offsets clamp to 0
  state = recordFeedScrollOffset(state, "RECOMMENDED", -50);
  assert.equal(state.offsets.RECOMMENDED, 0);
  state = recordFeedScrollOffset(state, "RECOMMENDED", Number.NaN);
  assert.equal(state.offsets.RECOMMENDED, 0);
});

test("feed bucket store isolates RECOMMENDED and FOLLOWING caches, offsets, and identity switches", () => {
  type Page = { items: string[]; nextCursor: string | null };
  let store = createFeedBucketStore<Page>("OWNER:user-1", 150);

  assert.equal(store.identityKey, "OWNER:user-1");
  assert.equal(store.buckets.RECOMMENDED.scrollOffset, 150);
  assert.equal(store.buckets.FOLLOWING.scrollOffset, 0);
  assert.equal(shouldFetchFeedBucket(store, "RECOMMENDED"), true);
  assert.equal(shouldFetchFeedBucket(store, "FOLLOWING"), true);

  // Load RECOMMENDED (2 pages) and scroll to 820
  store = updateFeedBucket(store, "RECOMMENDED", b => ({
    ...b,
    data: { items: ["r1", "r2", "r3"], nextCursor: "c2" },
    loaded: true,
    loading: false,
    pages: 2,
  }));
  store = recordBucketScrollOffset(store, "RECOMMENDED", 820);

  // Switching to FOLLOWING should still need initial fetch for FOLLOWING, without touching RECOMMENDED
  assert.equal(shouldFetchFeedBucket(store, "FOLLOWING"), true);
  assert.equal(shouldFetchFeedBucket(store, "RECOMMENDED"), false);

  // Load FOLLOWING and scroll to 340
  store = updateFeedBucket(store, "FOLLOWING", b => ({
    ...b,
    data: { items: ["f1"], nextCursor: null },
    loaded: true,
    loading: false,
    pages: 1,
  }));
  store = recordBucketScrollOffset(store, "FOLLOWING", 340);

  // Switching back to RECOMMENDED: already loaded -> no re-fetch, no skeleton, exact offset & pages preserved
  assert.equal(shouldFetchFeedBucket(store, "RECOMMENDED"), false);
  assert.deepEqual(store.buckets.RECOMMENDED.data, { items: ["r1", "r2", "r3"], nextCursor: "c2" });
  assert.equal(store.buckets.RECOMMENDED.pages, 2);
  assert.equal(store.buckets.RECOMMENDED.scrollOffset, 820);
  assert.equal(store.buckets.FOLLOWING.scrollOffset, 340);

  // Switching identity resets both buckets to prevent cross-account leakage
  store = syncFeedBucketIdentity(store, "COMPANION:comp-1");
  assert.equal(store.identityKey, "COMPANION:comp-1");
  assert.equal(store.buckets.RECOMMENDED.data, undefined);
  assert.equal(store.buckets.RECOMMENDED.loaded, false);
  assert.equal(store.buckets.RECOMMENDED.scrollOffset, 0);
  assert.equal(store.buckets.FOLLOWING.data, undefined);
  assert.equal(store.buckets.FOLLOWING.loaded, false);
  assert.equal(store.buckets.FOLLOWING.scrollOffset, 0);
  assert.equal(shouldFetchFeedBucket(store, "RECOMMENDED"), true);
});

test("mergeLegacyDraftIntoBox updates existing draft in place without duplication and preserves photos", async () => {
  const photo1: DraftPhoto = { localPath: "post-community-111.jpg", contentType: "image/jpeg", ext: "jpg" };
  const photo2: DraftPhoto = { localPath: "post-community-222.png", contentType: "image/png", ext: "png" };
  const existing: SavedPostDraft = {
    id: "draft-1",
    key: "k1",
    text: "旧草稿文字",
    photos: [photo1],
    visibility: "PUBLIC",
    mentions: [],
    updatedAt: "2026-12-14T10:00:00.000Z",
    accountLabel: "用户",
  };

  const merged = mergeLegacyDraftIntoBox(
    [existing],
    { id: "draft-1", key: "k2", text: "编辑后的文字", photos: [photo1, photo2], visibility: "PUBLIC", mentions: [] },
    (row, id) => ({
      ...row,
      id,
      updatedAt: "2026-12-15T00:00:00.000Z",
      accountLabel: "用户",
    }),
  );

  assert.equal(merged.changed, true);
  assert.equal(merged.rows.length, 1);
  assert.equal(merged.rows[0].id, "draft-1");
  assert.equal(merged.rows[0].text, "编辑后的文字");
  assert.equal(merged.rows[0].photos.length, 2);

  // partitionRestorablePhotos drops only missing files while keeping valid ones
  const partitioned = partitionRestorablePhotos(
    [photo1, photo2],
    new Map([[photo1.localPath, true], [photo2.localPath, false]]),
  );
  assert.equal(partitioned.valid.length, 1);
  assert.equal(partitioned.valid[0].localPath, photo1.localPath);
  assert.equal(partitioned.missingCount, 1);

  // Verify full repository round-trip preserves text & photos
  const store = new Map<string, string>();
  const storage = {
    async getItem(key: string) { return store.get(key) ?? null; },
    async setItem(key: string, value: string) { store.set(key, value); },
    async removeItem(key: string) { store.delete(key); },
  };
  const repo = draftRepository(storage, "owner-1", "box-1", "legacy-1");
  await repo.saveDraftToBox(existing);
  await repo.persist({ id: "draft-1", key: "k2", text: "恢复图文", photos: [photo1, photo2], visibility: "PUBLIC", mentions: [] });
  const loaded = await repo.loadDraftBox({
    readPhotos: v => v as DraftPhoto[],
    readMentions: () => [],
    allowedVisibilities: ["PUBLIC"],
    defaultAccountLabel: "用户",
  });
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, "draft-1");
  assert.equal(loaded[0].text, "恢复图文");
  assert.equal(loaded[0].photos.length, 2);
});
