/**
 * The weather where the Owner lives (所在城市, issue #210), from Open-Meteo: free, no key, fixed
 * addresses (so not the guard in connections/guard.ts, which is for addresses an Owner typed in).
 *
 *   - search: the city picker's candidates (geocoding API), at most 5;
 *   - now: "小雨，8°C" for a city the Owner picked, told to the Companion with a reply.
 *
 * Nothing here ever holds up a reply for long: each call has 2 seconds, and a failure is simply no
 * weather. What came back is kept in memory, per place rounded to about a kilometre, for 45
 * minutes (a failure for 5, so a slow service is not asked again with every message).
 */
import type { CityCandidate, OwnerCity } from "../../../contracts/chat.ts";

const SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const TIMEOUT_MS = 2_000;
const WEATHER_MS = 45 * 60_000;
const FAILED_MS = 5 * 60_000;
const SEARCH_MS = 24 * 3_600_000;
const MAX_KEPT = 1_000;
/** What the picker may search for: a city's name, not a sentence. */
export const MAX_QUERY_CHARS = 40;
export const MAX_CITY_CHARS = 40;

/** WMO weather codes (what Open-Meteo answers) in a few Chinese words. */
const WORDS: Readonly<Record<number, string>> = {
  0: "晴", 1: "晴", 2: "多云", 3: "阴", 45: "雾", 48: "雾",
  51: "毛毛雨", 53: "毛毛雨", 55: "毛毛雨", 56: "冻雨", 57: "冻雨",
  61: "小雨", 63: "中雨", 65: "大雨", 66: "冻雨", 67: "冻雨",
  71: "小雪", 73: "中雪", 75: "大雪", 77: "小雪",
  80: "阵雨", 81: "阵雨", 82: "强阵雨", 85: "阵雪", 86: "阵雪",
  95: "雷阵雨", 96: "雷阵雨伴有冰雹", 99: "雷阵雨伴有冰雹",
};

export const weatherWord = (code: number): string | undefined => WORDS[code];

/** A time zone this server can tell the time in. */
export function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const finite = (value: unknown, limit: number): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
const words = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim().length > 0 ? Array.from(value.replace(/\s+/g, " ").trim()).slice(0, max).join("") : null;

/** Keeps at most MAX_KEPT entries: the oldest one goes first. */
function keep<T>(map: Map<string, { until: number; value: T }>, key: string, value: T, until: number): void {
  map.delete(key);
  if (map.size >= MAX_KEPT) map.delete(map.keys().next().value!);
  map.set(key, { until, value });
}

export class Weather {
  readonly #get: typeof fetch;
  readonly #now: () => number;
  readonly #weather = new Map<string, { until: number; value: Promise<string | null> }>();
  readonly #searches = new Map<string, { until: number; value: CityCandidate[] }>();

  constructor(get: typeof fetch = fetch, now: () => number = Date.now) {
    this.#get = get;
    this.#now = now;
  }

  async #json(url: URL): Promise<unknown> {
    const response = await this.#get(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}.`);
    return response.json();
  }

  /** The well-formed places Open-Meteo lists under exactly this name, with how many people live there (0: not said). */
  async #places(name: string): Promise<(CityCandidate & { population: number })[]> {
    const url = new URL(SEARCH_URL);
    for (const [k, v] of Object.entries({ name, count: "5", language: "zh", format: "json" })) url.searchParams.set(k, v);
    const body = await this.#json(url) as { results?: unknown };
    return (Array.isArray(body.results) ? body.results : []).flatMap((raw: unknown) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const named = words(r.name, MAX_CITY_CHARS);
      if (named === null || !finite(r.latitude, 90) || !finite(r.longitude, 180)
        || typeof r.timezone !== "string" || !knownZone(r.timezone)) return [];
      return [{ name: named, admin1: words(r.admin1, 60), admin2: words(r.admin2, 60), country: words(r.country, 60),
        latitude: r.latitude, longitude: r.longitude, timeZone: r.timezone, population: finite(r.population, 1e11) ? r.population : 0 }];
    });
  }

  /**
   * Up to 5 places by that name, the biggest first. Rejects when the service could not be asked.
   *
   * Open-Meteo matches a short name letter for letter, and lists some Chinese cities with 市 and some
   * without: 绍兴 alone finds only a village in Sichuan (the city is 绍兴市), 上海市 finds no Shanghai. So
   * a Chinese name is asked both ways and the answers are put together.
   */
  async search(query: string): Promise<CityCandidate[]> {
    const name = query.trim();
    const key = name.toLowerCase();
    const kept = this.#searches.get(key);
    if (kept !== undefined && kept.until > this.#now()) return kept.value;
    const other = !/^\p{Script=Han}{2,}$/u.test(name) ? null : name.endsWith("市") ? (name.length > 2 ? name.slice(0, -1) : null) : `${name}市`;
    // The other spelling is a bonus: when only that question fails, the answer to what was typed stands.
    const [typed, more] = await Promise.all([this.#places(name), other === null ? [] : this.#places(other).catch(() => [])]);
    const seen = new Set<string>();
    const items = [...typed, ...more]
      .filter(place => { const at = `${place.latitude.toFixed(3)},${place.longitude.toFixed(3)}`; return !seen.has(at) && seen.add(at); })
      .sort((a, b) => b.population - a.population).slice(0, 5)
      .map(({ population: _population, ...place }) => place);
    keep(this.#searches, key, items, this.#now() + SEARCH_MS);
    return items;
  }

  /** The weather there now, like "小雨，8°C"; null when it could not be had. Never rejects. */
  now(city: Pick<OwnerCity, "latitude" | "longitude">): Promise<string | null> {
    const key = `${city.latitude.toFixed(2)},${city.longitude.toFixed(2)}`;
    const kept = this.#weather.get(key);
    if (kept !== undefined && kept.until > this.#now()) return kept.value;
    const url = new URL(FORECAST_URL);
    for (const [k, v] of Object.entries({ latitude: city.latitude.toFixed(2), longitude: city.longitude.toFixed(2),
      current: "temperature_2m,weather_code", timezone: "auto" })) url.searchParams.set(k, v);
    // Kept while it is on the way too, so turns at the same moment ask once.
    const value = this.#json(url).then(body => {
      const current = (body as { current?: { temperature_2m?: unknown; weather_code?: unknown } }).current;
      const temperature = current?.temperature_2m;
      if (!finite(temperature, 100)) return null;
      const word = typeof current?.weather_code === "number" ? weatherWord(current.weather_code) : undefined;
      const degrees = `${Math.round(temperature) || 0}°C`;
      return word === undefined ? degrees : `${word}，${degrees}`;
    }).catch(() => null).then(said => {
      keep(this.#weather, key, value, this.#now() + (said === null ? FAILED_MS : WEATHER_MS));
      return said;
    });
    keep(this.#weather, key, value, this.#now() + TIMEOUT_MS + 1_000);
    return value;
  }
}
