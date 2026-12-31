import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityActor, CommunityPost } from "../../contracts/community.ts";
import type { Draft } from "../src/community/compose/draft-content.ts";
import { optimisticPost, sendDraft } from "../src/community/compose/send-draft.ts";

const viewer = { kind: "OWNER", id: "me" } as const;
const picture = (name: string, storagePath?: string) => ({ localPath: name, contentType: "image/jpeg", ext: "jpg", width: 4, height: 3, ...(storagePath ? { storagePath } : {}) }) as Draft["photos"][number];
const draft = (more: Partial<Draft> = {}): Draft => ({ id: "d", key: "k", text: "看云", photos: [], visibility: "PUBLIC", mentions: [], ...more });

/** A phone with these pictures, and a server that answers `reply`. `log`: what happened, in order. */
function world({ onPhone = ["a", "b"], reply = () => ({ id: "post", visibility: "PUBLIC" }) as CommunityPost, upload = () => {} }: {
  onPhone?: string[]; reply?: (options: unknown) => CommunityPost; upload?: (localUri?: string) => void;
} = {}) {
  const log: string[] = [], boxed: Draft[] = [], changes: Draft[] = [];
  let signedIn = true, published: unknown;
  return {
    log, boxed, changes, leave: () => { signedIn = false; }, published: () => published,
    send: (entry: Draft, author: { id?: string } = { id: "ME" }) => sendDraft(entry, {
      viewer, authorId: author.id, current: () => signedIn,
      client: {
        profile: async () => ({ id: "ASKED" }) as never,
        uploadPostMedia: async (path, _bytes, _type, localUri) => { upload(localUri); log.push(`upload ${localUri} to ${path.split("/")[0]}`); },
        publish: async (_viewer, _text, key, options) => { published = options; log.push(`publish ${key}`); return reply(options); },
      },
      repo: {
        checkpoint: async (entry, complete) => { boxed.push(entry as Draft); log.push(complete ? "out of the box" : "written down"); return true; },
        cleanup: async photos => { log.push(`cleanup ${photos.map(photo => photo.storagePath ? "uploaded" : "local")}`); },
      },
      files: {
        find: async path => onPhone.includes(path) ? `file:${path}` : undefined, bytes: async () => new ArrayBuffer(0),
        release: uri => { log.push(`release ${uri}`); }, remove: async () => undefined,
      },
      onUploading: (path, on) => { log.push(`${path} ${on ? "…" : "done"}`); }, onChange: next => { changes.push(next); },
    }),
  };
}

test("图一张一张传，传完一张就记下来，最后才发动态", async () => {
  const { log, boxed, published, send } = world();
  await send(draft({ photos: [picture("a"), picture("b")] }));
  assert.deepEqual(log, ["a …", "upload file:a to me", "release file:a", "written down", "a done",
    "b …", "upload file:b to me", "release file:b", "written down", "b done", "publish k", "out of the box"]);
  assert.deepEqual(boxed[0]?.photos.map(photo => Boolean(photo.storagePath)), [true, false], "断在这里，下次从第二张接着传");
  assert.deepEqual((published() as { media: object[] }).media.map(item => Object.keys(item)), [["path", "width", "height"], ["path", "width", "height"]]);
});

test("传到一半断了再发：传过的不再传；还不知道自己是谁就先问", async () => {
  const { log, send } = world();
  await send(draft({ photos: [picture("a", "me/a.jpg"), picture("b")] }), {});
  assert.deepEqual(log.filter(line => line.startsWith("upload")), ["upload file:b to asked"]);
});

test("没发出去的几种：图不在手机上了、传图失败、中途换了账号，都不发动态，草稿还在", async () => {
  const gone = world({ onPhone: [] });
  await assert.rejects(gone.send(draft({ photos: [picture("a")] })), /草稿照片已失效/);
  const refused = world({ upload: () => { throw new Error("upload"); } });
  await assert.rejects(refused.send(draft({ photos: [picture("a")] })), /upload/);
  assert.ok(refused.log.includes("release file:a"), "临时地址照样还回去");
  const left: ReturnType<typeof world> = world({ upload: () => left.leave() });
  await assert.rejects(left.send(draft({ photos: [picture("a"), picture("b")] })), /账号或身份已切换/);
  for (const { log } of [gone, refused, left]) assert.ok(!log.some(line => /publish|out of the box/.test(line)));
});

test("上次其实发出去了：不再用那几张图，也不当成发好了；只对重发说这句话", async () => {
  const taken = () => { throw Object.assign(new Error("no"), { status: 400, code: "INVALID_REQUEST" }); };
  const again = world({ reply: taken });
  await assert.rejects(again.send(draft({ photos: [picture("a", "me/a.jpg")] })), /上次可能已经发出去了/);
  assert.deepEqual(again.log, ["publish k", "written down", "cleanup uploaded"]);
  assert.equal(again.changes.at(-1)?.photos[0]?.storagePath, undefined);
  await assert.rejects(world({ reply: taken }).send(draft({ photos: [picture("a")] })), /^Error: no$/, "第一次发就被拒，是别的原因");
});

test("服务器给的范围和选的不一样：说出来，草稿不拿走", async () => {
  const { log, send } = world();
  await assert.rejects(send(draft({ visibility: "PRIVATE" })), /可见范围与你选择的不一致/);
  assert.ok(!log.includes("out of the box"));
});

test("还在发的动态：信息流里先用手机上的图，写明是本人发的还是代发", () => {
  const author = { id: "ta", kind: "AI", displayName: "小满" } as CommunityActor;
  const entry = draft({ text: " 看云 ", photos: [picture("a"), picture("b", "me/b.jpg")], mentions: [{ id: "lin", displayName: "林间", handle: "lin" }] });
  const proxied = (post: CommunityPost) => (post as { isProxy?: boolean }).isProxy;
  const post = optimisticPost(entry, author, "COMPANION", new Date(0));
  assert.deepEqual([post.id, post.body, post.createdAt, post.source, proxied(post)], ["optimistic-k", "看云", "1970-01-01T00:00:00.000Z", "OWNER_PROXY", true]);
  assert.deepEqual(post.media?.map(item => item.path), ["a", "me/b.jpg"]);
  assert.deepEqual(post.mentions?.map(item => item.displayName), ["林间"]);
  assert.equal(proxied(optimisticPost(entry, author, "OWNER")), undefined);
});
