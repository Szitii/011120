import type { Page } from "@playwright/test";
import type { CommunityActor, CommunityComment, CommunityNotification, CommunityPage, CommunityPost, CommunityProfile } from "../../contracts/community.ts";
import { API, SUPABASE } from "./addresses.ts";
import { back, button, expect, expected, live, openChatFromOutside, signIn, tab, test, words } from "./app.ts";
import type { FakeApi } from "./fake-api.ts";
import type { AgentDraft } from "../../contracts/community.ts";
import type { ControlsResource, OwnerCompanionSummary } from "../src/contracts.ts";

// Lists longer than a page, and what is done on one page showing on the others.
test.skip(live, "要一个有很多动态的社区，只能对着假接口跑");

const ME = "00000000-0000-4000-8000-0000000000aa", PAGE = 10;
const person = (index: number, displayName: string): CommunityActor =>
  ({ id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`, kind: "HUMAN", displayName, avatar: null, handle: `person_${index}`, bio: "" });
const LIN = person(11, "林间"), HAI = person(12, "海边");
/** The user's companion as the community knows it: under another id than anywhere else in the app. */
const COMPANION = "00000000-0000-0000-0000-0000000002a1", TA: CommunityActor = { ...person(13, "小满"), kind: "AI", handle: "sample_companion", bio: "爱看云" };
const ago = (minutes: number) => new Date(Date.parse("2026-12-23T12:00:00Z") - minutes * 60_000).toISOString();

/** A community with a memory: what is followed, liked, kept and written is in the next answer. */
class Community {
  readonly asked: string[] = [];
  readonly read: unknown[] = [];
  /** What was deleted, and as whom. */
  readonly deleted: string[] = [];
  readonly mentions: unknown[] = [];
  /** The server does its work, but the next answer to this arrives only then. */
  readonly late = new Map<string, Promise<unknown>>();
  companion = TA;
  readonly following = new Set<string>();
  followers: CommunityActor[] = [];
  /** Server 0.11.0: every profile and every row of a list says who follows whom. */
  told = false;
  likers: CommunityActor[] = [];
  bookmarks: string[] = [];
  notices: CommunityNotification[] = [];
  comments: CommunityComment[] = [];
  posts: CommunityPost[] = Array.from({ length: 35 }, (_, index) => this.post(index + 1, LIN));

  post(number: number, author: CommunityActor, more: Partial<CommunityPost> = {}): CommunityPost {
    return { id: `00000000-0000-4000-8000-00000000b${String(number).padStart(3, "0")}`, author, body: `第 ${number} 条`, createdAt: ago(number), source: "HUMAN_MANUAL",
      visibility: "PUBLIC", mentions: [], media: [], topics: [], commentsCount: 0, likeCount: 0, likedByMe: false, bookmarkedByMe: false, canDelete: false, ...more };
  }

  comment(postId: string, author: CommunityActor, body: string, parentCommentId: string | null = null): CommunityComment {
    return { id: `00000000-0000-4000-8000-00000000c${String(this.comments.length).padStart(3, "0")}`, postId, author, body, createdAt: ago(0), source: "HUMAN_MANUAL",
      mentions: [], parentCommentId, replyToCommentId: parentCommentId, replyTo: null, replyCount: 0, likeCount: 0, likedByMe: false, canDelete: false };
  }

  /** How many of these were asked for since the last time. */
  since(what: RegExp) { return this.asked.splice(0).filter(line => what.test(line)); }

  /** `before`: whether servers before 0.11.0 said `following` here as well. */
  #stands({ id }: CommunityActor, before = true): { following: boolean; followsYou?: boolean } {
    return { ...((before || this.told) && { following: this.following.has(id) }), ...(this.told && { followsYou: this.followers.some(actor => actor.id === id) }) } as { following: boolean };
  }

  #profile(actor: CommunityActor, isSelf = false): CommunityProfile {
    return { ...actor, isSelf, ...this.#stands(actor), canPublish: true, postsCount: this.posts.filter(post => post.author.id === actor.id).length,
      followersCount: isSelf ? this.followers.length : 0, followingCount: isSelf ? this.following.size : 0 };
  }

  #answer(method: string, path: string, url: URL, body: Record<string, unknown>): unknown {
    const page = <T,>(items: T[]): CommunityPage<T> => {
      const from = Number(url.searchParams.get("cursor") ?? 0);
      return { items: items.slice(from, from + PAGE), nextCursor: from + PAGE < items.length ? String(from + PAGE) : null };
    };
    const [resource, id, action] = path.split("/");
    const post = this.posts.find(item => item.id === id);
    switch (`${method} ${resource}${action ? `/${action}` : ""}`) {
      case "GET profile": if (!id && url.searchParams.get("actorKind") === "COMPANION") return this.#profile(this.companion, true);
        if (!id) return this.#profile({ ...person(0, "SampleUser"), id: ME }, true);
        return [LIN, HAI, this.companion, ...this.followers].filter(actor => actor.id === id).map(actor => this.#profile(actor))[0];
      case "GET feed": {
        const author = url.searchParams.get("authorId");
        return page(this.posts.filter(item => author ? item.author.id === author : url.searchParams.get("mode") !== "FOLLOWING" || this.following.has(item.author.id)));
      }
      case "GET followers": return page(this.followers.map(actor => ({ actor, since: ago(0), ...this.#stands(actor) })));
      case "GET search": {
        const words = url.searchParams.get("q")!;
        return page([...this.followers.filter(actor => actor.displayName.includes(words)).map(actor => ({ type: "ACTOR", actor, ...this.#stands(actor) })),
          ...this.posts.filter(item => item.body.includes(words)).map(({ id, author, body, createdAt }) => ({ type: "POST", id, author, excerpt: body, visibility: "PUBLIC", createdAt }))]);
      }
      case "GET following": return page([LIN, HAI, this.companion, ...this.followers].filter(actor => this.following.has(actor.id)).map(actor => ({ actor, since: ago(0), ...this.#stands(actor) })));
      case "GET posts/likes": return page(this.likers.map(actor => ({ ...actor, likedAt: ago(0), ...this.#stands(actor, false) })));
      case "PUT following": this.following.add(id!); return { following: true };
      case "DELETE following": this.following.delete(id!); return { following: false };
      case "PUT blocks": this.following.delete(id!); this.followers = this.followers.filter(actor => actor.id !== id); return { blocked: true };
      case "GET blocks": return page([]);
      case "GET posts": return post && { post, comments: page(this.comments.filter(item => item.postId === id && !item.parentCommentId)) };
      case "PUT posts/bookmark": case "DELETE posts/bookmark": {
        post!.bookmarkedByMe = method === "PUT";
        this.bookmarks = [...(method === "PUT" ? [id!] : []), ...this.bookmarks.filter(item => item !== id)];
        return { bookmarked: post!.bookmarkedByMe };
      }
      case "GET bookmarks": return page(this.bookmarks.map(item => ({ ...this.posts.find(row => row.id === item)!, bookmarkedAt: ago(0) })));
      case "GET comments/replies": return page(this.comments.filter(item => item.parentCommentId === id).reverse());
      case "POST posts/comments": {
        this.mentions.push(body.mentions);
        const target = this.comments.find(item => item.id === body.replyToCommentId);
        const comment = this.comment(id!, { ...person(0, "SampleUser"), id: ME }, String(body.body), target?.parentCommentId ?? target?.id);
        if (target) target.replyCount++;
        this.comments.unshift(comment);
        post!.commentsCount++;
        return comment;
      }
      case "DELETE posts": case "DELETE comments": {
        this.deleted.push(`${url.searchParams.get("actorKind")} ${path}`);
        this.posts = this.posts.filter(item => item.id !== id);
        this.comments = this.comments.filter(item => item.id !== id);
        return { deleted: true };
      }
      case "GET notifications": return page(this.notices);
      case "PUT notifications": this.read.push(body); for (const note of this.notices) note.readAt ??= ago(0); return { read: this.notices.length };
      case "PUT notifications/read": this.notices.find(note => note.id === id)!.readAt = ago(0); return { read: true };
      case "GET topics": return { items: [{ name: "和家机的日常", posts: 3 }] };
      default: return undefined;
    }
  }

  async install(page: Page) {
    await page.route(url => url.href.startsWith(`${API}/v0/community/`), async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname.slice("/v0/community/".length);
      const asked = `${request.method()} ${path}`, late = this.late.get(asked);
      this.asked.push(`${asked}${url.searchParams.get("mode") ? ` ${url.searchParams.get("mode")}` : ""}`);
      const answer = this.#answer(request.method(), path, url, (request.postDataJSON() ?? {}) as Record<string, unknown>);
      this.late.delete(asked);
      await late;
      return answer === undefined ? route.fallback() : route.fulfill({ json: answer, headers: { "access-control-allow-origin": "*" } });
    });
    return this;
  }
}

const front = (page: Page, name: string | RegExp) => button(page, name).and(page.locator(':not([aria-hidden="true"] *)'));
/** These words on the page in front, in the list that is open: the other tab of the feed is there too, but not shown. */
const seen = (page: Page, text: string) => words(page, text).filter({ visible: true });
/** Down a list to this row, one page of the list after the other. */
async function scrollTo(page: Page, text: string) {
  await page.mouse.move(195, 500);
  await expect(async () => {
    if (!await seen(page, text).count()) {
      // In a browser a list that arrives while it is being scrolled can stop at its first rows until it is moved again.
      await page.mouse.wheel(0, -120);
      await page.mouse.wheel(0, 1_000);
      const more = front(page, "加载更多").filter({ visible: true });
      if (await more.count()) await more.click({ timeout: 300 }).catch(() => undefined);
    }
    await expect(seen(page, text)).toHaveCount(1, { timeout: 300 });
  }).toPass({ timeout: 20_000 });
  await seen(page, text).scrollIntoViewIfNeeded();
  await expect(seen(page, text)).toBeInViewport();
}
const read = /^GET (?:feed|profile|bookmarks|notifications)/;

test("关注了人，回到「关注」就看得到 TA 的动态", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await tab(page, "社区").and(page.locator("[aria-selected=true]")).waitFor();
  await page.getByRole("tab", { name: "关注", exact: true }).click();
  await expect(seen(page, "关注的人和家机会出现在这里。")).toBeVisible();
  await page.getByRole("tab", { name: "推荐", exact: true }).click();
  await front(page, "查看林间的主页").first().click();
  await expect(front(page, "+ 关注")).toBeVisible();
  community.asked.length = 0;
  await front(page, "+ 关注").click();
  await expect(front(page, "已关注")).toBeVisible();
  await front(page, "返回").click();
  await expect(seen(page, "第 1 条")).toBeVisible();
  expect(community.since(/^GET feed/), "推荐没有变，不用重读").toEqual([]);
  await page.getByRole("tab", { name: "关注", exact: true }).click();
  await expect(seen(page, "关注的人和家机会出现在这里。")).toHaveCount(0);
  await expect(seen(page, "第 1 条")).toBeVisible();
});

test("翻到后面评论一条再返回：信息流不重读，还停在那一条，评论数加了一", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await scrollTo(page, "第 27 条");
  await seen(page, "第 27 条").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  community.asked.length = 0;
  await page.getByRole("textbox", { name: "评论内容" }).fill("好看");
  await button(page, "发表评论").click();
  await expect(seen(page, "好看")).toBeVisible();
  await expect(seen(page, "评论（1）")).toBeVisible();
  await front(page, "返回").click();
  await expect(seen(page, "第 27 条")).toBeInViewport();
  await expect(front(page, "查看评论（1）")).toHaveCount(1);
  expect(community.since(/^GET feed/)).toEqual([]);
});

test("回复已经展开的评论，马上看得到", async ({ page }) => {
  const community = await new Community().install(page);
  const postId = community.posts[0]!.id, root = { ...community.comment(postId, HAI, "第一层"), replyCount: 1 };
  community.comments = [root];
  community.comments.push(community.comment(postId, LIN, "旧的回复", root.id));
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await button(page, /展开 1 条回复/).click();
  await expect(seen(page, "旧的回复")).toBeVisible();
  await button(page, "回复 海边").click();
  await page.getByRole("textbox", { name: "回复内容" }).fill("新的回复");
  await button(page, "发送回复").click();
  await expect(seen(page, "新的回复")).toBeVisible();
});

test("回复展开到第三页再删一条：其余的一直在，不收回到第一页", async ({ page }) => {
  const community = await new Community().install(page);
  const postId = community.posts[0]!.id, root = { ...community.comment(postId, HAI, "第一层"), replyCount: 25 };
  community.comments = [root];
  for (let number = 1; number <= 25; number++) community.comments.splice(1, 0, { ...community.comment(postId, LIN, `回复 ${number}`, root.id), canDelete: number === 24 });
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await button(page, /展开 25 条回复/).click();
  for (const last of ["回复 10", "回复 20"]) {
    await expect(seen(page, last)).toBeVisible();
    await button(page, "加载更多回复").click();
  }
  await seen(page, "回复 24").click({ delay: 700 });
  await button(page, "删除评论").click();
  await button(page, "删除").click();
  for (let look = 0; look < 20; look++) {
    expect(await seen(page, "回复 25").count()).toBe(1);
    await page.waitForTimeout(30);
  }
  await expect(seen(page, "回复 24")).toHaveCount(0);
  expect(community.deleted).toHaveLength(1);
});

test("评论写到一半去看作者的主页，或者先退出去：写的还在", async ({ page }) => {
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 2 条").click();
  const box = page.getByRole("textbox", { name: "评论内容" });
  await box.fill("写了很长的一条评论");
  await front(page, "查看林间的主页").click();
  await expect(front(page, "+ 关注")).toBeVisible();
  await front(page, "返回").click();
  await expect(box).toHaveValue("写了很长的一条评论");
  await front(page, "返回").click();
  await expect(tab(page, "社区")).toBeVisible();
  await seen(page, "第 2 条").click();
  await expect(box).toHaveValue("写了很长的一条评论");
  await button(page, "发表评论").click();
  await expect(box).toHaveValue("");
  await front(page, "返回").click();
  await seen(page, "第 2 条").click();
  await expect(seen(page, "写了很长的一条评论")).toBeVisible();
  await expect(box).toHaveValue("");
});

test("同一条动态在后面又打开了一次，在那里评论：一路返回，前面那页也看得到", async ({ page }) => {
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 2 条").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  await front(page, "查看林间的主页").click();
  await seen(page, "第 2 条").click();
  await page.getByRole("textbox", { name: "评论内容" }).and(page.locator(':not([aria-hidden="true"] *)')).fill("在后面写的");
  await front(page, "发表评论").click();
  await expect(seen(page, "在后面写的")).toBeVisible();
  await front(page, "返回").click();
  await expect(front(page, "+ 关注")).toBeVisible();
  await front(page, "返回").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toHaveValue("");
  await expect(seen(page, "在后面写的")).toBeVisible();
});

test("从别人的主页翻下去点开一条再返回：还在那一条，什么也不重读", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await front(page, "查看林间的主页").first().click();
  await expect(front(page, "+ 关注")).toBeVisible();
  await scrollTo(page, "第 28 条");
  await seen(page, "第 28 条").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  await expect(front(page, "+ 关注")).toBeVisible();
  community.asked.length = 0;
  await front(page, "返回").click();
  await expect(seen(page, "第 28 条")).toBeInViewport();
  await page.waitForTimeout(500);
  expect(community.since(/^GET/)).toEqual([]);
});

test("「我的」里的收藏：翻到第二页点开再返回还在原处；在别处收藏和取消，这里跟着变", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "我的").click();
  await page.getByRole("tab", { name: "收藏", exact: true }).click();
  await expect(seen(page, "暂无收藏")).toBeVisible();
  await tab(page, "社区").click();
  await front(page, "收藏动态").first().click();
  await expect.poll(() => community.bookmarks.length).toBe(1);
  await tab(page, "我的").click();
  await expect(seen(page, "暂无收藏")).toHaveCount(0);
  await expect(seen(page, "第 1 条")).toBeVisible();

  community.bookmarks = community.posts.slice(0, 18).map(post => { post.bookmarkedByMe = true; return post.id; });
  await page.reload();
  await tab(page, "我的").click();
  await page.getByRole("tab", { name: "收藏", exact: true }).click();
  await front(page, "加载更多").click();
  await seen(page, "第 17 条").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  // The last thing the page asks for as it opens. What comes after this is asked for by going back.
  await expect.poll(() => community.asked).toContain(`GET profile/${LIN.id}`);
  community.asked.length = 0;
  await front(page, "返回").click();
  await expect(seen(page, "第 17 条")).toBeInViewport();
  await page.waitForTimeout(500);
  expect(community.since(read)).toEqual([]);
  await seen(page, "第 17 条").click();
  await front(page, "取消收藏").click();
  await expect.poll(() => community.bookmarks.length).toBe(17);
  await front(page, "返回").click();
  await expect(seen(page, "第 18 条")).toBeInViewport();
  await expect(seen(page, "第 17 条")).toHaveCount(0);
});

test("「我的」里的收藏重读时断了：点重试，翻到第二页的还在", async ({ page }) => {
  const community = await new Community().install(page);
  community.bookmarks = community.posts.slice(0, 18).map(post => { post.bookmarkedByMe = true; return post.id; });
  await signIn(page);
  await tab(page, "我的").click();
  await page.getByRole("tab", { name: "收藏", exact: true }).click();
  await front(page, "加载更多").click();
  await expect(seen(page, "第 18 条")).toBeVisible();
  await tab(page, "社区").click();
  await scrollTo(page, "第 20 条");
  const lists = (url: URL) => url.href.startsWith(`${API}/v0/community/bookmarks`);
  await page.route(lists, route => route.fulfill({ status: 503, json: {}, headers: { "access-control-allow-origin": "*" } }));
  await front(page, "收藏动态").first().click();
  await expect.poll(() => community.bookmarks.length).toBe(19);
  await tab(page, "我的").click();
  await expect(front(page, "重试")).toBeVisible();
  await expect(seen(page, "第 17 条")).toBeVisible();
  await page.unroute(lists);
  community.asked.length = 0;
  await front(page, "重试").click();
  await expect.poll(() => community.asked.filter(line => line === "GET bookmarks").length).toBe(2);
  await expect(front(page, "重试")).toHaveCount(0);
  await expect(seen(page, "第 17 条")).toBeVisible();
});

test("通知：点开一条再返回还在原处；全部已读只发一个请求，不把后面到的一起标了", async ({ page, api }) => {
  api.instead.set("/v0/life-event-inbox", { items: [], nextCursor: null });
  const community = await new Community().install(page);
  const note = (index: number): CommunityNotification => ({ id: `note-${index}`, kind: "LIKE", actor: { ...HAI, displayName: `居民 ${index}` }, postId: community.posts[index]!.id, commentId: null, createdAt: ago(index), readAt: null });
  community.notices = Array.from({ length: 18 }, (_, index) => note(index + 1));
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, "互动与系统通知").click();
  await front(page, "加载更多").click();
  await expect(seen(page, "居民 17")).toBeVisible();
  await seen(page, "居民 17").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  // Meanwhile one came, and one went with its post.
  community.notices = [note(0), ...community.notices.filter(notice => notice.id !== "note-3")];
  await front(page, "返回").click();
  await expect(seen(page, "居民 17")).toBeInViewport();
  await expect(seen(page, "居民 0")).toHaveCount(1);
  await expect(seen(page, "居民 3")).toHaveCount(0);
  await expect(seen(page, "居民 2")).toHaveCount(1);
  community.asked.length = 0;
  await button(page, "全部已读").click();
  await expect(button(page, /，未读$/)).toHaveCount(0);
  expect(community.since(/notifications/)).toEqual(["PUT notifications/read"]);
  expect(community.read).toEqual([{ before: community.notices[0]!.createdAt }]);
});

test("联想里点一下话题，补全到正文里", async ({ page }) => {
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "发动态").click();
  const body = page.getByRole("textbox", { name: "动态正文" });
  await body.pressSequentially("#和");
  await button(page, /和家机的日常/).click();
  await expect(body).toHaveValue(/^#和家机的日常\s*$/);
});

test("离开很久再回来：停在顶部就换成新的，翻到下面就先问", async ({ page }) => {
  await page.clock.install();
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await expect(seen(page, "第 1 条")).toBeVisible();
  const later = async (minutes: number) => {
    await tab(page, "我的").click();
    await page.clock.fastForward(minutes * 60_000);
    await tab(page, "社区").click();
  };
  community.posts.unshift(community.post(41, HAI, { createdAt: ago(-1) }));
  await later(5);
  await page.waitForTimeout(300);
  await expect(seen(page, "第 41 条")).toHaveCount(0);
  await later(6);
  await expect(seen(page, "第 41 条")).toBeVisible();

  await scrollTo(page, "第 15 条");
  community.posts.unshift(community.post(42, HAI, { createdAt: ago(-2) }));
  await later(11);
  await expect(seen(page, "第 15 条")).toBeInViewport();
  await button(page, "看最新动态").click();
  await expect(seen(page, "第 42 条")).toBeInViewport();
  await expect(button(page, "看最新动态")).toHaveCount(0);
});

test("看是不是「互相关注」：粉丝名单接着上次读，不每次从头翻", async ({ page }) => {
  const community = await new Community().install(page);
  community.followers = Array.from({ length: 34 }, (_, index) => person(20 + index, `粉丝 ${index}`));
  community.following.add(LIN.id);
  await signIn(page);
  await tab(page, "社区").click();
  const open = async () => {
    community.asked.length = 0;
    await seen(page, "第 1 条").click();
    await expect(front(page, "已关注")).toBeVisible();
    await page.waitForTimeout(600);
    await front(page, "返回").click();
    return community.since(/^GET followers/).length;
  };
  await page.waitForTimeout(300);
  expect(await open()).toBeLessThanOrEqual(3);
  expect(await open()).toBe(0);
});

for (const told of [true, false]) test(`点赞的人、搜索和「关注」：写着是不是互相关注${told ? "，新服务器自己说，不翻粉丝名单" : "（旧服务器）"}`, async ({ page }) => {
  const community = await new Community().install(page);
  community.told = told;
  community.followers = [LIN, ...Array.from({ length: 14 }, (_, index) => person(20 + index, `粉丝 ${index + 1}`)), HAI];
  community.following.add(LIN.id);
  community.likers = [LIN, HAI, TA];
  community.posts[0]!.likeCount = 3;
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await expect(front(page, "互相关注")).toBeVisible();
  await button(page, "更多动态操作").click();
  await button(page, /查看赞过的人$/).click();
  await expect(front(page, "+ 关注")).toHaveCount(2);
  await expect(front(page, "互相关注")).toHaveCount(1);
  await front(page, "+ 关注").first().click();
  await expect(front(page, "互相关注")).toHaveCount(2);
  await front(page, "+ 关注").click();
  await expect(front(page, "已关注")).toHaveCount(1);
  // Followed no longer, on that person's own page: the row says so too.
  await seen(page, "海边").click();
  await front(page, "互相关注").click();
  await button(page, "取消关注").click();
  await expect(front(page, "+ 关注")).toBeVisible();
  await front(page, "返回").click();
  await expect(front(page, "+ 关注")).toHaveCount(1);
  await back(page, 2);
  await tab(page, "我的").click();
  await seen(page, "关注").click();
  await expect(front(page, "互相关注")).toHaveCount(1);
  await expect(front(page, "已关注")).toHaveCount(1);
  expect(community.asked.includes("GET followers")).toBe(!told);
});

test("搜索结果和粉丝名单：点开一个人关注了再返回，还在原处，也写着已关注", async ({ page }) => {
  const community = await new Community().install(page);
  community.followers = Array.from({ length: 18 }, (_, index) => person(20 + index, `粉丝 ${index + 1}`));
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "搜索社区").click();
  await page.getByRole("textbox", { name: "搜索社区" }).fill("粉丝");
  const followThere = async (name: string) => {
    await scrollTo(page, name);
    await seen(page, name).click();
    await front(page, "+ 关注").click();
    await expect(front(page, "互相关注")).toBeVisible();
    await front(page, "返回").click();
    await expect(seen(page, name)).toBeInViewport();
    await expect(front(page, "互相关注").first()).toBeVisible();
  };
  await followThere("粉丝 15");
  await page.waitForTimeout(600);
  // On a phone the keyboard would cover the list.
  await expect(page.getByRole("textbox", { name: "搜索社区" })).not.toBeFocused();
  await expect(seen(page, "粉丝 15")).toBeInViewport();
  await front(page, "返回").click();
  await tab(page, "我的").click();
  await seen(page, "粉丝").click();
  await followThere("粉丝 16");
});

test("关注和粉丝名单：翻到第三页点开一个人关注了再返回，还在原处；屏蔽了的人不再列着", async ({ page }) => {
  const community = await new Community().install(page);
  community.followers = Array.from({ length: 48 }, (_, index) => person(20 + index, `粉丝 ${index + 1}`));
  await signIn(page);
  await tab(page, "我的").click();
  await seen(page, "粉丝").click();
  await scrollTo(page, "粉丝 28");
  await seen(page, "粉丝 28").click();
  await front(page, "+ 关注").click();
  await expect(front(page, "互相关注")).toBeVisible();
  await front(page, "返回").click();
  // The list is read again behind the same rows: at no moment is it back to its first page.
  for (let look = 0; look < 20; look++) {
    expect(await seen(page, "粉丝 28").count()).toBe(1);
    await page.waitForTimeout(30);
  }
  await expect(seen(page, "粉丝 28")).toBeInViewport();
  await seen(page, "粉丝 28").click();
  await button(page, "更多主页操作").click();
  await button(page, /屏蔽对方$/).click();
  await button(page, "确认屏蔽").click();
  await expect(seen(page, "粉丝 28")).toHaveCount(0);
  await front(page, "返回").click();
  await front(page, "返回").click();
  await expect(seen(page, "粉丝 27")).toBeInViewport();
  await expect(seen(page, "粉丝 28")).toHaveCount(0);
});

test("搜索和话题里点开的动态没有了：返回时列表里也没有了", async ({ page }) => {
  const community = await new Community().install(page);
  community.posts[1] = community.post(2, { ...person(0, "SampleUser"), id: ME }, { canDelete: true });
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "搜索社区").click();
  await front(page, "探索话题 和家机的日常").click();
  await expect(seen(page, "第 3 条")).toBeVisible();
  community.posts = community.posts.filter(post => post.body !== "第 3 条");
  await seen(page, "第 3 条").click();
  await expect(seen(page, "第 3 条")).toHaveCount(0);
  await front(page, "返回").click();
  await expect(seen(page, "第 4 条")).toBeVisible();
  await expect(seen(page, "第 3 条")).toHaveCount(0);
  await front(page, "返回").click();

  await page.getByRole("textbox", { name: "搜索社区" }).fill("第 ");
  await seen(page, "第 4 条").waitFor();
  community.posts = community.posts.filter(post => post.body !== "第 4 条");
  await seen(page, "第 4 条").click();
  await expect(seen(page, "第 4 条")).toHaveCount(0);
  await front(page, "返回").click();
  await expect(seen(page, "第 5 条")).toBeVisible();
  await expect(seen(page, "第 4 条")).toHaveCount(0);
  await seen(page, "第 2 条").click();
  await button(page, "更多动态操作").click();
  await button(page, /删除动态$/).click();
  await button(page, "删除").click();
  await expect(seen(page, "第 5 条")).toBeVisible();
  await expect(seen(page, "第 2 条")).toHaveCount(0);
});

test("从搜索结果返回以后，下一页还没到就改搜索词：新的词照样搜", async ({ page }) => {
  const community = await new Community().install(page);
  community.followers = Array.from({ length: 25 }, (_, index) => person(20 + index, `粉丝 ${index + 1}`));
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "搜索社区").click();
  const box = page.getByRole("textbox", { name: "搜索社区" });
  await box.fill("粉丝");
  await seen(page, "粉丝 2").click();
  await expect(front(page, "+ 关注")).toBeVisible();
  let answer = () => {};
  community.late.set("GET search", new Promise<void>(resolve => { answer = resolve; }));
  await front(page, "返回").click();
  await expect(seen(page, "粉丝 2")).toBeVisible();
  community.asked.length = 0;
  await front(page, "加载更多").click();
  await expect.poll(() => community.asked).toContain("GET search");
  await box.fill("粉丝 25");
  await expect(seen(page, "粉丝 25")).toBeVisible({ timeout: 4_000 });
  answer();
});

test("刚关注又取关：先问的那次回得晚，也不会改回「已关注」", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await front(page, "查看林间的主页").first().click();
  await expect(front(page, "+ 关注")).toBeVisible();
  let answer = () => {};
  community.late.set(`GET profile/${LIN.id}`, new Promise<void>(resolve => { answer = resolve; }));
  await front(page, "+ 关注").click();
  await front(page, "已关注").click();
  await button(page, "取消关注").click();
  await expect(front(page, "+ 关注")).toBeVisible();
  await page.waitForTimeout(300);
  answer();
  await page.waitForTimeout(300);
  await expect(front(page, "+ 关注")).toBeVisible();
});

test("滚动信息流时不重画整页", async ({ page }) => {
  await page.addInitScript(() => {
    const counter = window as unknown as { commits: number };
    counter.commits = 0;
    Object.assign(window, { __REACT_DEVTOOLS_GLOBAL_HOOK__: { supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {}, onCommitFiberRoot() { counter.commits++; } } });
  });
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await scrollTo(page, "第 35 条");
  await page.waitForTimeout(1_000);
  const commits = () => page.evaluate(() => (window as unknown as { commits: number }).commits);
  // Not with the wheel: the cards that pass under the mouse draw themselves for being pointed at.
  await page.mouse.move(195, 2);
  const before = await commits();
  await page.evaluate(async () => {
    const list = [...document.querySelectorAll("div")].find(item => item.clientHeight && item.scrollHeight > item.clientHeight + 2_000)!;
    for (let step = 0; step < 40; step++) {
      const scrolled = new Promise(resolve => list.addEventListener("scroll", resolve, { once: true }));
      list.scrollTop += step % 2 ? 60 : -60;
      await scrolled;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  });
  // The list looks for rows to add every 50 ms, however slow the computer is. Drawn again for being scrolled, it would be 40 times or more.
  expect(await commits() - before).toBeLessThan(20);
});

test("动态里的图没读出来：过一会儿自己再试一次", async ({ page, problems }) => {
  const community = await new Community().install(page);
  community.posts = [community.post(1, LIN, { media: [{ kind: "IMAGE", path: "community/one.png", alt: "一张图", width: 10, height: 10 }] as CommunityPost["media"] })];
  let asked = 0;
  await page.route(url => url.href.startsWith(`${SUPABASE}/storage/`), route => ++asked === 1 ? route.abort()
    : route.fulfill({ path: "assets/brand/icon.png", contentType: "image/png", headers: { "access-control-allow-origin": "*" } }));
  await signIn(page);
  await tab(page, "社区").click();
  await expect.poll(() => asked, { timeout: 12_000 }).toBeGreaterThan(1);
  await expect(page.getByRole("img", { name: "一张图" })).toBeVisible();
  expected(problems, /ERR_FAILED/);
});

test("看过的图，登录令牌过期后再打开：马上换新的再取一次", async ({ page }) => {
  const community = await new Community().install(page);
  community.posts = [community.post(1, LIN, { media: [{ kind: "IMAGE", path: "community/one.png", alt: "一张图", width: 10, height: 10 }] as CommunityPost["media"] })];
  let asked = 0, expired = false;
  await page.route(url => url.href.startsWith(`${SUPABASE}/storage/`), route => {
    asked++;
    const refused = expired;
    expired = false;
    return refused ? route.fulfill({ status: 400, json: { message: "jwt expired" }, headers: { "access-control-allow-origin": "*" } })
      : route.fulfill({ path: "assets/brand/icon.png", contentType: "image/png", headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await tab(page, "社区").click();
  const picture = page.getByRole("img", { name: "一张图" }).and(page.locator(':not([aria-hidden="true"] *)'));
  await expect(picture).toBeVisible();
  const before = asked;
  expired = true;
  await seen(page, "第 1 条").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  await expect.poll(() => asked - before, { timeout: 2_000 }).toBe(2);
  await expect(picture).toBeVisible();
});

/** A server that takes a public introduction and the user's version of a draft. */
const newServer = (api: FakeApi) => { api.version = "0.11.0"; };
const companions = (more: Partial<OwnerCompanionSummary>) => ({ items: [{ companionId: COMPANION, displayName: "小满满", identityId: "00000000-0000-0000-0000-0000000003a1",
  identityVersion: 1, approvedFields: ["body", "displayName"], status: "ACTIVE", socialReady: true, handle: TA.handle, ...more }] });
const controls = (visibility: ControlsResource["settings"]["socialTwinVisibility"]): ControlsResource => ({ companionId: COMPANION, schemaVersion: 1, revision: 1,
  settings: { socialTwinVisibility: visibility, socialAutonomyMode: "QUIET", memorySharingScope: "PERMISSION_GATED_SOCIAL_ONLY", notificationsEnabled: true },
  supported: { socialTwinVisibility: ["PRIVATE", "FRIENDS", "PUBLIC"], socialAutonomyMode: ["QUIET"], memorySharingScope: ["PERMISSION_GATED_SOCIAL_ONLY"], notificationsEnabled: true } });
async function openCompanion(page: Page) {
  await tab(page, "我的").click();
  await button(page, /小满满.*主页/).click();
}

test("公开以后改了名字：社区公开设置里看得到公开的是什么，名字和公开简介都能更新", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({}));
  api.instead.set("GET /v0/controls", controls("PUBLIC"));
  const community = await new Community().install(page);
  const sent: Record<string, unknown>[] = [];
  await page.route(url => url.pathname.endsWith("/social-persona"), route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(input);
    community.companion = { ...TA, displayName: "小满满", bio: String(input.bio ?? community.companion.bio) };
    return route.fulfill({ json: { persona: { handle: TA.handle }, twin: { id: "00000000-0000-0000-0000-0000000004a1" } }, headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await openCompanion(page);
  await button(page, "更多主页操作").click();
  await button(page, /社区公开设置$/).click();
  await expect(words(page, "爱看云")).toBeVisible();
  await expect(page.getByText("TA 现在叫「小满满」，社区里还是原来的名字。")).toBeVisible();
  await expect(page.getByText("朋友", { exact: true })).toHaveCount(0);
  await button(page, "修改公开资料").click();
  const bio = page.getByRole("textbox", { name: "公开简介" });
  await expect(bio).toHaveValue("爱看云");
  await bio.fill("长".repeat(201));
  await expect(button(page, "更新公开资料")).toBeDisabled();
  await bio.fill("爱看云，也爱下雨天");
  await button(page, "更新公开资料").click();
  await expect(words(page, "爱看云，也爱下雨天")).toBeVisible();
  await expect(page.getByText(/社区里还是原来的名字/)).toHaveCount(0);
  await button(page, "修改公开资料").click();
  await expect(bio).toHaveValue("爱看云，也爱下雨天");
  await button(page, "更新公开资料").click();
  await expect(button(page, "修改公开资料")).toBeVisible();
  const { sourceIdentityVersionId, ...first } = sent[0]!;
  expect(first).toEqual({ handle: "sample_companion", profileVisibility: "PUBLIC", autonomyMode: "QUIET", selections: [{ sourceField: "displayName", targetField: "displayName" }], bio: "爱看云，也爱下雨天" });
  expect("bio" in sent[1]!, "没有动过的简介不再发一遍").toBe(false);
});

test("以前从人设公开的几项：说得出是哪几项，一个按钮收回，写到一半的简介还在", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({}));
  api.instead.set("GET /v0/controls", controls("PUBLIC"));
  const profile = { publicProfile: { bio: "爱看云", publicTraits: ["慢热"], publicBoundaries: "不聊前任" } as Record<string, unknown> };
  api.instead.set(`GET /v0/companions/${COMPANION}/profile`, profile);
  await new Community().install(page);
  const sent: Record<string, unknown>[] = [];
  await page.route(url => url.pathname.endsWith("/social-persona"), route => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    profile.publicProfile = { bio: "爱看云" };
    return route.fulfill({ json: { persona: { handle: TA.handle, displayName: "小满满" }, twin: { id: "00000000-0000-0000-0000-0000000004a1" } }, headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await openCompanion(page);
  await button(page, "更多主页操作").click();
  await button(page, /社区公开设置$/).click();
  await expect(page.getByText("以前公开的性格、边界还在，可以在「修改公开资料」里收回。")).toBeVisible();
  await button(page, "修改公开资料").click();
  await page.getByRole("textbox", { name: "公开简介" }).fill("写到一半");
  await expect(page.getByText(/TA 的性格、边界是以前从人设里一起公开的.*社区里的名字会一起换成「小满满」/)).toBeVisible();
  await button(page, "不再公开这些").click();
  await expect(page.getByText("已经收回，不再公开。")).toBeVisible();
  await expect(button(page, "不再公开这些")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "公开简介" })).toHaveValue("写到一半");
  expect(sent.map(({ remove, bio }) => [remove, bio])).toEqual([[["publicTraits", "publicBoundaries"], undefined]]);
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await back(page);
  await expect(button(page, "修改公开资料")).toBeVisible();
  await expect(page.getByText(/以前公开的/)).toHaveCount(0);
});

test("公开简介写到一半切出去，回来时问不到服务器版本：写的还在，照样发出去", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({ socialReady: false, handle: undefined }));
  let sent: { bio?: string } | undefined;
  await page.route(url => url.pathname.endsWith("/social-persona"), route => {
    sent = route.request().postDataJSON() as { bio?: string };
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { persona: { handle: "xiaoman_2" }, twin: { id: "00000000-0000-0000-0000-0000000004a1" } } });
  });
  await new Community().install(page);
  await signIn(page);
  await openCompanion(page);
  await button(page, "尚未公开到社区，点击开启").click();
  const bio = page.getByRole("textbox", { name: "公开简介" });
  await bio.fill("爱看云");
  api.instead.set("GET /v0/features", 503);
  api.asked.length = 0;
  for (const state of ["hidden", "visible"]) await page.evaluate(value => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await expect.poll(() => api.asked).toContain("GET /v0/features");
  await page.waitForTimeout(300);
  await expect(bio).toHaveValue("爱看云");
  await button(page, "公开到社区").click();
  await expect.poll(() => sent?.bio).toBe("爱看云");
});

test("从旧人设抄来的长简介没有动过：只更新名字也存得了", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({}));
  api.instead.set("GET /v0/controls", controls("PUBLIC"));
  const community = await new Community().install(page);
  community.companion = { ...TA, bio: `第一行\r\n${"长".repeat(250)}` };
  await signIn(page);
  await openCompanion(page);
  await button(page, "更多主页操作").click();
  await button(page, /社区公开设置$/).click();
  await button(page, "修改公开资料").click();
  await expect(page.getByRole("textbox", { name: "公开简介" })).toHaveValue(/^第一行/);
  await expect(button(page, "更新公开资料")).toBeEnabled();
});

test("旧服务器上公开过的家机：看得到公开的是什么，不给会把简介清空的入口；存成「朋友」的显示成只给自己", async ({ page, api }) => {
  api.instead.set("/v0/companions", companions({}));
  api.instead.set("GET /v0/controls", controls("FRIENDS"));
  await new Community().install(page);
  await signIn(page);
  await openCompanion(page);
  await button(page, "更多主页操作").click();
  await button(page, /社区公开设置$/).click();
  await expect(words(page, "爱看云")).toBeVisible();
  await expect(page.getByText("别人看不到，TA 也不能发动态和评论。")).toBeVisible();
  await expect(page.getByText("修改公开资料")).toHaveCount(0);
});

test("公开家机：账号名被用过就说换一个，简介自己写，纪念章可以先关掉", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({ socialReady: false, handle: undefined }));
  const wall = { public: true, items: [{ id: "week", title: "一周", description: "", icon: "heart", earnedAt: ago(0), progress: null }] };
  api.instead.set(`GET /v0/companions/${COMPANION}/badges`, wall);
  api.instead.set(`PUT /v0/companions/${COMPANION}/badges`, { ...wall, public: false });
  const sent: { handle: string; bio?: string }[] = [];
  await page.route(url => url.pathname.endsWith("/social-persona"), route => {
    sent.push(route.request().postDataJSON() as { handle: string; bio?: string });
    const headers = { "access-control-allow-origin": "*" };
    if (sent.length === 1) return route.fulfill({ status: 409, headers, json: { status: 409, code: "HANDLE_TAKEN", messageClass: "CONFLICT", retryHint: "DO_NOT_RETRY", traceId: "e2e" } });
    api.instead.set("/v0/companions", companions({}));
    return route.fulfill({ headers, json: { persona: { handle: "xiaoman_2" }, twin: { id: "00000000-0000-0000-0000-0000000004a1" } } });
  });
  await new Community().install(page);
  await signIn(page);
  await openCompanion(page);
  await button(page, "尚未公开到社区，点击开启").click();
  await page.getByRole("switch", { name: "在主页上展示徽章" }).click();
  await expect(page.getByRole("switch", { name: "在主页上展示徽章" })).not.toBeChecked();
  const handle = page.getByRole("textbox", { name: "社区账号名（@ID）" });
  await handle.fill("xiaoman");
  await page.getByRole("textbox", { name: "公开简介" }).fill("爱看云");
  await button(page, "公开到社区").click();
  await expect(page.getByText("这个账号名已经被用过了，换一个试试。")).toBeVisible();
  await handle.fill("xiaoman_2");
  await button(page, "公开到社区").click();
  await expect(handle).toHaveCount(0);
  expect(sent.map(input => [input.handle, input.bio])).toEqual([["xiaoman", "爱看云"], ["xiaoman_2", "爱看云"]]);
});

test("评论里 @ 自己的家机：用社区里的名字和编号，只列一次", async ({ page, api }) => {
  api.instead.set("/v0/companions", companions({ socialTwinId: "00000000-0000-0000-0000-0000000004a1" }));
  const community = await new Community().install(page);
  community.following.add(LIN.id);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await page.getByRole("textbox", { name: "评论内容" }).pressSequentially("@");
  await expect(button(page, "@小满")).toHaveCount(1);
  await expect(button(page, "@小满满")).toHaveCount(0);
  await button(page, "@小满").click();
  await button(page, "发表评论").click();
  await expect.poll(() => community.mentions).toEqual([[TA.id]]);
});

test("改过的草稿：还是家机自己的动态，发出去的是改过的话", async ({ page, api }) => {
  newServer(api);
  api.instead.set("/v0/companions", companions({}));
  const draft: AgentDraft = { id: "00000000-0000-4000-8000-0000000000d7", kind: "POST", body: "今天的云很好看", postId: null, createdAt: ago(1) };
  api.instead.set("GET /v0/life-event-inbox", { items: [{ id: "inbox-1", companionId: COMPANION, kind: "AGENT_DRAFT", title: "有一条动态等你审核", createdAt: ago(1), linkedObject: { type: "AGENT_DRAFT", id: draft.id } }], nextCursor: null });
  api.instead.set("GET /v0/community/agent/drafts", { items: [draft] });
  api.instead.set(`POST /v0/community/agent/drafts/${draft.id}/publish`, { published: { id: "published" } });
  await new Community().install(page);
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, "互动与系统通知").click();
  await button(page, /有一条动态等你审核/).click();
  await button(page, "今天的云很好看").click();
  await page.getByRole("textbox", { name: "草稿正文" }).fill("今天的云很好看。");
  await button(page, "完成编辑").click();
  const [request] = await Promise.all([page.waitForRequest(item => item.url().includes("/publish")), button(page, "发布修改版").click()]);
  expect(request.postDataJSON()).toEqual({ text: "今天的云很好看。" });
  expect(new URL(request.url()).searchParams.get("actorKind")).toBe("COMPANION");
  await expect(page.getByText("草稿已发布")).toBeVisible();
  expect(api.asked).not.toContain("POST /v0/community/posts");
});

test("自己家机的动态能以 TA 的身份删掉；自己动态下别人的评论能移除，也能举报", async ({ page }) => {
  const community = await new Community().install(page);
  const [first, second] = [community.post(41, TA, { source: "OWNER_PROXY" }), community.post(42, { ...person(0, "SampleUser"), id: ME }, { canDelete: true, commentsCount: 1 })];
  community.posts = [first, second];
  community.comments = [{ ...community.comment(second.id, HAI, "一句广告"), canRemove: true }];
  await signIn(page);
  await tab(page, "社区").click();
  await expect(page.getByText(/用户代发/).filter({ visible: true })).toHaveCount(1);
  await seen(page, "第 41 条").click();
  await button(page, "更多动态操作").click();
  await expect(button(page, /举报动态$/)).toHaveCount(0);
  await button(page, /删除（以 TA 的身份）$/).click();
  await expect(page.getByText(/^会以「SampleCompanion」的身份删除。/)).toBeVisible();
  await button(page, "删除").click();
  await expect(seen(page, "第 42 条")).toBeVisible();
  await expect(seen(page, "第 41 条")).toHaveCount(0);
  await seen(page, "第 42 条").click();
  await seen(page, "一句广告").click({ delay: 700 });
  await expect(button(page, "举报")).toBeVisible();
  await button(page, "移除评论").click();
  await button(page, "移除").click();
  await expect(seen(page, "一句广告")).toHaveCount(0);
  expect(community.deleted).toEqual([`COMPANION posts/${first.id}`, expect.stringMatching(/^OWNER comments\//)]);
});

test("通知写出评论的话和是哪条动态；同一条动态的赞合成一行，点开一起标为已读", async ({ page, api }) => {
  api.instead.set("/v0/life-event-inbox", { items: [], nextCursor: null });
  const community = await new Community().install(page);
  const note = (index: number, more: Partial<CommunityNotification>): CommunityNotification => ({ id: `note-${index}`, kind: "LIKE", actor: { ...person(20 + index, `居民 ${index}`) },
    postId: community.posts[0]!.id, commentId: null, createdAt: ago(index), readAt: null, summary: null, postExcerpt: "今天的晚霞", ...more });
  community.notices = [note(1, {}), note(2, { kind: "COMMENT", commentId: "c", summary: "在哪里拍的" }), note(3, {}), note(4, { postId: community.posts[1]!.id, postExcerpt: null }), note(5, {})];
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, "互动与系统通知").click();
  await expect(button(page, "居民 2，评论了你的动态 · 今天的晚霞，在哪里拍的，未读")).toBeVisible();
  await expect(button(page, "居民 4，赞了你的动态 · 图片动态，未读")).toBeVisible();
  community.asked.length = 0;
  await button(page, "居民 1、居民 3，等 3 人赞了你的动态 · 今天的晚霞，未读").click();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toBeVisible();
  await front(page, "返回").click();
  await expect(button(page, "居民 1、居民 3，等 3 人赞了你的动态 · 今天的晚霞")).toBeVisible();
  expect(community.since(/^PUT notifications/).sort()).toEqual([1, 3, 5].map(index => `PUT notifications/note-${index}/read`));
});

test("从通知点进一条评论，把它移除：不再说没定位到它", async ({ page, api }) => {
  api.instead.set("/v0/life-event-inbox", { items: [], nextCursor: null });
  const community = await new Community().install(page);
  const post = community.post(42, { ...person(0, "SampleUser"), id: ME }, { canDelete: true, commentsCount: 1 });
  const comment = { ...community.comment(post.id, HAI, "一句广告"), canRemove: true };
  community.posts = [post];
  community.comments = [comment];
  community.notices = [{ id: "note-1", kind: "COMMENT", actor: HAI, postId: post.id, commentId: comment.id, createdAt: ago(1), readAt: null }];
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, "互动与系统通知").click();
  await button(page, /评论了你的动态/).click();
  await expect(seen(page, "来自通知的评论")).toBeVisible();
  await seen(page, "一句广告").click({ delay: 700 });
  await button(page, "移除评论").click();
  await button(page, "移除").click();
  await expect(seen(page, "一句广告")).toHaveCount(0);
  await expect(seen(page, "还没有评论，来留第一条吧。")).toBeVisible();
  await expect(page.getByText(/未定位到这条评论/)).toHaveCount(0);
});

test("评论翻到第三页再删一条、再写一条：列表不缩回第一页", async ({ page }) => {
  const community = await new Community().install(page);
  const { id } = community.posts[0]!;
  for (let number = 25; number > 0; number--) community.comments.unshift({ ...community.comment(id, HAI, `评论 ${number}`), canDelete: number === 22 });
  community.comments.forEach((comment, index) => { comment.id = `00000000-0000-4000-8000-00000000c${String(index).padStart(3, "0")}`; });
  community.posts[0]!.commentsCount = 25;
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await scrollTo(page, "评论 23");
  const stays = async () => {
    for (let look = 0; look < 20; look++) {
      expect(await seen(page, "评论 23").count()).toBe(1);
      await page.waitForTimeout(30);
    }
  };
  await seen(page, "评论 22").click({ button: "left", delay: 700 });
  await button(page, "删除评论").click();
  await button(page, "删除").click();
  await expect(seen(page, "评论 22")).toHaveCount(0);
  await stays();
  await page.getByRole("textbox", { name: "评论内容" }).fill("我也来说一句");
  await button(page, "发表评论").click();
  await expect.poll(() => community.comments[0]?.body).toBe("我也来说一句");
  await stays();
});

test("动态的菜单开着时从通知进了聊天：菜单不盖在聊天上，返回时动态和菜单都还在", async ({ page }) => {
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await front(page, "更多动态操作").click();
  const menu = page.getByRole("dialog");
  await expect(menu).toBeVisible();
  await openChatFromOutside(page);
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await back(page);
  await expect(menu).toBeVisible();
  await back(page);
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await expect(seen(page, "第 1 条")).toBeVisible();
});

test("分享面板开着时从通知进了聊天：后面那一页不再一直读私信", async ({ page, api }) => {
  api.dms = true;
  await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await front(page, "分享动态").click();
  const sheet = page.getByRole("dialog"), reads = () => api.asked.filter(asked => asked === "GET /v0/dms").length;
  await expect(sheet.getByText("SampleFriend")).toBeVisible();
  await openChatFromOutside(page);
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  const before = reads();
  await page.waitForTimeout(11_000);
  expect(reads()).toBe(before);
  await back(page);
  await expect(sheet.getByText("SampleFriend")).toBeVisible();
  await expect.poll(reads).toBeGreaterThan(before);
});

test("评论还在送时接着写下一条：送到以后，新写的还在", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  const box = page.getByRole("textbox", { name: "评论内容" });
  await box.fill("第一句");
  let answer = () => {};
  community.late.set(`POST posts/${community.posts[0]!.id}/comments`, new Promise<void>(resolve => { answer = resolve; }));
  await front(page, "发表评论").click();
  await expect.poll(() => community.comments.length).toBe(1);
  await box.fill("还有第二句");
  answer();
  await expect(seen(page, "第一句")).toBeVisible();
  await expect(box).toHaveValue("还有第二句");
  await front(page, "发表评论").click();
  await expect(seen(page, "还有第二句")).toBeVisible();
  await expect(box).toHaveValue("");
  expect(community.comments.map(comment => comment.body)).toEqual(["还有第二句", "第一句"]);
});

test("评论还在送就从横幅进了聊天：送到时不收起聊天里的键盘", async ({ page }) => {
  const community = await new Community().install(page);
  await signIn(page);
  await tab(page, "社区").click();
  await seen(page, "第 1 条").click();
  await page.getByRole("textbox", { name: "评论内容" }).fill("写得真好");
  let answer = () => {};
  community.late.set(`POST posts/${community.posts[0]!.id}/comments`, new Promise<void>(resolve => { answer = resolve; }));
  await front(page, "发表评论").click();
  await expect.poll(() => community.comments.length).toBe(1);
  await openChatFromOutside(page);
  const composer = page.getByTestId("chat-composer");
  await composer.fill("我看到一条");
  community.asked.length = 0;
  answer();
  await expect.poll(() => community.asked.length).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await expect(composer).toBeFocused();
  await back(page);
  await expect(seen(page, "写得真好")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "评论内容" })).toHaveValue("");
});
