import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveMessagesTabBadge } from "../src/state/badges.ts";
import {
  findNearestUpcomingKey,
  formatAnniversaryScale,
  nextDayScale,
  resolveDayAttribution,
} from "../src/home/important-days.ts";
import {
  formatAlbumDateTime,
  formatAlbumDotDate,
  formatAlbumMonthKey,
  groupPhotosByMonth,
  resolveAlbumAttribution,
  shouldListenForScreenshots,
} from "../src/album/album-layout.ts";
import type { AlbumEntry } from "../src/album/store.ts";

test("nextDayScale and formatAnniversaryScale cycle days -> hours -> monthsDays", () => {
  assert.equal(nextDayScale("days"), "hours");
  assert.equal(nextDayScale("hours"), "monthsDays");
  assert.equal(nextDayScale("monthsDays"), "days");

  assert.deepEqual(formatAnniversaryScale(128, "2026-08-07", "days"), { primary: "128", unit: "天" });
  assert.deepEqual(formatAnniversaryScale(128, "2026-08-07", "hours"), { primary: "3072", unit: "小时" });
  assert.deepEqual(formatAnniversaryScale(128, "2026-08-07", "monthsDays"), { primary: "4 个月 5", unit: "天" });
});

test("findNearestUpcomingKey picks only the closest upcoming milestone", () => {
  assert.equal(
    findNearestUpcomingKey([
      { key: "past", diffDays: -12 },
      { key: "far", diffDays: 60 },
      { key: "near", diffDays: 5 },
    ]),
    "near",
  );
  assert.equal(findNearestUpcomingKey([{ key: "past", diffDays: -3 }]), undefined);
});

test("resolveDayAttribution and resolveAlbumAttribution default legacy entries to OWNER", () => {
  assert.deepEqual(resolveDayAttribution({}), { kind: "OWNER", name: "你" });
  assert.deepEqual(
    resolveDayAttribution({ createdBy: { kind: "COMPANION", id: "c1", name: "林屿", avatar: "a.png" } }),
    { kind: "COMPANION", id: "c1", name: "林屿", avatar: "a.png" },
  );

  assert.deepEqual(resolveAlbumAttribution({}), { kind: "OWNER", name: "你" });
  assert.deepEqual(
    resolveAlbumAttribution({ createdBy: { kind: "COMPANION", id: "c2", name: "林屿", avatar: null } }),
    { kind: "COMPANION", id: "c2", name: "林屿", avatar: null },
  );
});

test("groupPhotosByMonth groups photos into 3-column rows and excludes quotes", () => {
  const entries: AlbumEntry[] = [
    { id: "p1", kind: "local_photo", localPath: "a.jpg", createdAt: "2026-12-14T10:00:00Z", remoteId: null, syncStatus: "local_only" },
    { id: "p2", kind: "room_snapshot", localPath: "b.jpg", createdAt: "2026-12-10T10:00:00Z", remoteId: null, syncStatus: "local_only" },
    { id: "p3", kind: "local_photo", localPath: "c.jpg", createdAt: "2026-12-02T10:00:00Z", remoteId: null, syncStatus: "local_only" },
    { id: "p4", kind: "local_photo", localPath: "d.jpg", createdAt: "2026-12-01T10:00:00Z", remoteId: null, syncStatus: "local_only" },
    {
      id: "q1",
      kind: "chat_quote",
      createdAt: "2026-12-14T11:00:00Z",
      remoteId: null,
      syncStatus: "local_only",
      quote: { chatId: "c1", messageId: "m1", speaker: "林屿", text: "早安", sentAt: "2026-12-14T11:00:00Z" },
    },
  ];
  const groups = groupPhotosByMonth(entries, 3);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.monthKey, "2026.12");
  assert.equal(groups[0]!.count, 4);
  assert.equal(groups[0]!.rows.length, 2);
  assert.equal(groups[0]!.rows[0]!.length, 3);
  assert.equal(groups[0]!.rows[1]!.length, 1);
  assert.equal(formatAlbumMonthKey("2026-12-14T10:00:00Z"), "2026.12");
  assert.equal(formatAlbumDotDate("2026-12-14T10:00:00Z"), "2026.12.14");
  assert.match(formatAlbumDateTime("2026-12-14T10:05:00Z"), /^2026\.12\.14 \d{2}:\d{2}$/);
  assert.equal(formatAlbumDateTime("2026-12-14"), "2026.12.14");
});

test("shouldListenForScreenshots enables listener only when signed in and outside album", () => {
  assert.equal(shouldListenForScreenshots("root", true), true);
  assert.equal(shouldListenForScreenshots("chat", true), true);
  assert.equal(shouldListenForScreenshots("album", true), false);
  assert.equal(shouldListenForScreenshots("root", false), false);
  assert.equal(shouldListenForScreenshots(undefined, true), false);
});

test("FloatingGlassTabs isolates glass background overflow and avoids clipping tab badges", () => {
  const dock = readFileSync(new URL("../src/components/FloatingGlassTabs.tsx", import.meta.url), "utf8");
  const seg = readFileSync(new URL("../src/components/LiquidSegmentedControl.tsx", import.meta.url), "utf8");
  assert.match(dock, /<LiquidGlassSurface[\s\S]*style=\{StyleSheet\.absoluteFill\}/);
  assert.match(dock, /dock:\s*\{[^}]*overflow:\s*"visible"/);
  assert.match(dock, /iconBox:\s*\{[^}]*overflow:\s*"visible"/);
  assert.match(seg, /tabContent:\s*\{[^}]*flex:\s*1/);
});

test("resolveMessagesTabBadge distinguishes unread chats from notice-only dots", () => {
  assert.deepEqual(resolveMessagesTabBadge(4, 10), { kind: "count", count: 4 });
  assert.deepEqual(resolveMessagesTabBadge(0, 7), { kind: "dot" });
  assert.deepEqual(resolveMessagesTabBadge(0, 0), { kind: "none" });
  assert.deepEqual(resolveMessagesTabBadge(-2, Number.NaN), { kind: "none" });
});
