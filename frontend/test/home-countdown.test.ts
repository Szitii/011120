import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { CompanionDays } from "../../contracts/chat.ts";
import { countdown, localCountdown, upcomingDays } from "../src/home/home-countdown.ts";
import { screen } from "./screen-source.ts";

const dates: CompanionDays = {
  today: "2026-12-31", together: "2024-01-01", firsts: [],
  items: [
    { id: "a", kind: "CUSTOM", title: "新年旅行", date: "2028-01-02", endedOn: null, createdAt: "" },
    { id: "b", kind: "MARRIED", title: null, date: "2022-12-31", endedOn: "2024-01-01", createdAt: "" },
    { id: "c", kind: "CUSTOM", title: "相识日", date: "2020-12-31", endedOn: null, createdAt: "" },
  ],
};

test("采用用户日历跨年排序，排除结束的关系，不提前庆祝未来日期", () => {
  assert.deepEqual(upcomingDays(dates),
    [0, 1, 367]);
  assert.equal(dates.items[0].id, "a");
});

test("闰日按平年二月末纪念，非法日期不进入预览", () => {
  const leap = { ...dates, items: [], together: "2024-02-29" };
  assert.equal(upcomingDays({ ...leap, today: "2026-02-28" })[0], 0);
  assert.equal(upcomingDays({ ...leap, today: "2028-02-28" })[0], 1);
  assert.deepEqual(upcomingDays({ ...leap, together: "2025-02-29" }), []);
  assert.deepEqual(upcomingDays({ ...dates, today: "" }), []);
});

test("纪念日副标题简短，未设置或异常时留白", () => {
  assert.equal(countdown(), "");
  assert.equal(countdown(-1), "");
  assert.equal(countdown(0), "就在今天");
  assert.equal(countdown(1), "就在明天");
  assert.equal(countdown(8), "还有 8 天");
  assert.deepEqual(upcomingDays(), []);
});

test("本地纪念日沿用相伴天数，跨闰年和时区不偏移", () => {
  assert.equal(localCountdown("2024-02-29", 365), "就在明天");
  assert.equal(localCountdown("2024-02-29", 366), "就在今天");
  assert.equal(localCountdown("2025-03-01", 1), "就在今天");
  assert.equal(localCountdown("2025-03-01"), "");
  assert.equal(localCountdown("invalid", 3), "");
});

test("小家画布与像素精灵保留静态容器、零过渡和双角色渲染", () => {
  const room = readFileSync(new URL("../src/components/PearlInteractiveRoom.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(room, /Animated\.View/);
  assert.match(room, /transition=\{0\}/);
  assert.match(room, /renderActor\("companion"\)/);
  assert.match(room, /renderActor\("user"\)/);
  const home = readFileSync(new URL("../src/home/PrivateHomeScreen.tsx", import.meta.url), "utf8");
  const screen = home.slice(home.indexOf("export function PrivateHomeScreen"));
  assert.match(screen, /<PearlInteractiveRoom/);
  const beforeRoom = screen.slice(0, screen.indexOf("<PearlInteractiveRoom"));
  assert.equal(beforeRoom.match(/<Animated\.View\b/g)?.length ?? 0,
    beforeRoom.match(/<\/Animated\.View>/g)?.length ?? 0);
  assert.doesNotMatch(screen, /getHours\(|<Halo\b|<HomeJournal\b/);
});


test("小家入口保持纪念日、日记、相册顺序，日记写入只显示一个加载态", () => {
  const cards = readFileSync(new URL("../src/home/HomeRecordCards.tsx", import.meta.url), "utf8");
  assert.match(cards, /label="纪念日"[\s\S]*label="日记"[\s\S]*label="相册"/);
  const diary = screen("src/diary/DiaryScreen.tsx");
  assert.match(diary, /writing && <View[^>]*>\s*<DewdropLoader[^>]*\/>\s*<Text[^>]*>TA 正在写日记/);
  assert.match(diary, /loading && !writing && items.length === 0/);
});
