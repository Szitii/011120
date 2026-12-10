import assert from "node:assert/strict";
import test from "node:test";
import type { CityCandidate } from "../../contracts/chat.ts";
import { createChatClient, ownerCityInput } from "../src/chat/client.ts";

const place: CityCandidate = {
  name: "上海", latitude: 31.23, longitude: 121.47, timeZone: "Asia/Shanghai",
  admin1: "上海市", country: "中国",
};
const saved = { name: "上海", latitude: 31.23, longitude: 121.47, timeZone: "Asia/Shanghai" };

test("city write strips search metadata and sends null when clearing", async () => {
  assert.deepEqual(ownerCityInput(place), { city: saved });
  assert.deepEqual(ownerCityInput(null), { city: null });
  const calls: unknown[][] = [];
  const client = createChatClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return { city: saved, updatedAt: null } as T;
  });
  await client.ownerCity!();
  await client.searchCities!("上海");
  await client.saveOwnerCity!(place);
  await client.saveOwnerCity!(null);
  assert.deepEqual(calls, [
    ["GET", "/v0/owner/city"],
    ["GET", "/v0/cities?q=%E4%B8%8A%E6%B5%B7"],
    ["PUT", "/v0/owner/city", { city: saved }],
    ["PUT", "/v0/owner/city", { city: null }],
  ]);
});

test("weather is enabled only by the explicit features flag", async () => {
  for (const value of [true, false, undefined, "true"]) {
    const client = createChatClient(async <T>() => ({ companionWeather: value }) as T);
    assert.equal((await client.features!()).companionWeather, typeof value === "boolean" ? value : undefined);
  }
});
