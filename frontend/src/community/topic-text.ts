export const SEED_TOPICS = [
  "和家机的日常",
  "今日碎片",
  "深夜对话",
  "小家布置",
  "情绪树洞",
  "灵感记录",
] as const;

const MAX_TOPIC_LENGTH = 32;

// Matches #topic preceded by start-of-string or whitespace/punctuation, stopping before whitespace or #.
const TOPIC_TOKEN_RE = /(?:^|(?<=[\s,，。！？；：、()（）「」『』\[\]]))#([^\s#.,，。！？；：、()（）「」『』\[\]]{1,32})/gu;

export type BodySegment =
  | { kind: "text"; value: string }
  | { kind: "topic"; value: string; raw: string }
  | { kind: "mention"; value: string; raw: string; actorId?: string };

export type BodyMentionActor = {
  id: string;
  displayName: string;
  handle?: string;
};

const GENERIC_MENTION_RE = /(?:^|(?<=[\s,，。！？；：、()（）「」『』\[\]]))@([^\s#@,，。！？；：、()（）「」『』\[\]]{1,40})/gu;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitMentionsInPlainText(
  text: string,
  mentions?: readonly BodyMentionActor[],
): BodySegment[] {
  if (!text) return [];
  const actorByName = new Map<string, string>();
  const knownNames: string[] = [];
  if (mentions?.length) {
    for (const actor of mentions) {
      for (const candidate of [actor.displayName, actor.handle]) {
        const trimmed = candidate?.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (!actorByName.has(lower)) {
          actorByName.set(lower, actor.id);
          knownNames.push(trimmed);
        }
      }
    }
  }
  knownNames.sort((a, b) => b.length - a.length);

  const boundary = `(?:^|(?<=[\\s,，。！？；：、()（）「」『』\\[\\]]))`;
  const knownPart = knownNames.length > 0 ? `${knownNames.map(escapeRegExp).join("|")}|` : "";
  const re = new RegExp(
    `${boundary}@(${knownPart}[^\\s#@,，。！？；：、()（）「」『』\\[\\]]{1,40})`,
    "gu",
  );

  const segments: BodySegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const value = match[1];
    if (start > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    const actorId = actorByName.get(value.toLowerCase());
    segments.push({ kind: "mention", value, raw, ...(actorId ? { actorId } : {}) });
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

export function splitBodySegments(
  text: string,
  mentions?: readonly BodyMentionActor[],
): BodySegment[] {
  if (!text) return [];
  const topicSegments = splitTopicSegments(text);
  const result: BodySegment[] = [];
  for (const seg of topicSegments) {
    if (seg.kind !== "text") {
      result.push(seg);
      continue;
    }
    result.push(...splitMentionsInPlainText(seg.value, mentions));
  }
  return result;
}

export function normalizeTopicName(raw: string): string {
  const cleaned = raw.trim().replace(/^#+/, "").replace(/[\s#]/g, "");
  if (!cleaned) return "";
  return Array.from(cleaned).slice(0, MAX_TOPIC_LENGTH).join("");
}

export function splitTopicSegments(text: string): BodySegment[] {
  if (!text) return [];
  const segments: BodySegment[] = [];
  let lastIndex = 0;
  TOPIC_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOPIC_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const topic = match[1];
    if (start > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    segments.push({ kind: "topic", value: topic, raw });
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

export function extractTopics(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const segment of splitTopicSegments(text)) {
    if (segment.kind !== "topic") continue;
    const key = segment.value.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(segment.value);
    }
  }
  return result;
}

export function typedTopicOffset(previous: string, next: string): number | undefined {
  if (next.length !== previous.length + 1) return;
  let offset = 0;
  while (offset < previous.length && previous[offset] === next[offset]) offset++;
  if (
    next[offset] === "#"
    && (offset === 0 || /[\s,，。！？；：、()（）「」『』\[\]]/u.test(next[offset - 1]))
    && previous.slice(offset) === next.slice(offset + 1)
  ) {
    return offset;
  }
}

export function activeTopicQuery(text: string, trigger?: number): string {
  if (trigger === undefined || text[trigger] !== "#") return "";
  const after = text.slice(trigger + 1);
  const stop = after.search(/[\s#\r\n]/);
  const token = stop === -1 ? after : after.slice(0, stop);
  return normalizeTopicName(token);
}

export function insertTopic(text: string, topicName: string, trigger?: number): string {
  const topic = normalizeTopicName(topicName);
  if (!topic) return text;
  if (trigger !== undefined && text[trigger] === "#") {
    const after = text.slice(trigger + 1);
    const stop = after.search(/[\s#\r\n]/);
    const tail = stop === -1 ? "" : after.slice(stop);
    const needsSpace = tail === "" || !/^\s/u.test(tail);
    return `${text.slice(0, trigger)}#${topic}${needsSpace ? " " : ""}${tail}`;
  }
  const spacer = text && !/\s$/u.test(text) ? " " : "";
  return `${text}${spacer}#${topic} `;
}

export function mergeTopicCandidates(options: {
  recent: readonly string[];
  feedTopics: readonly string[];
  seeds?: readonly string[];
  query?: string;
}): string[] {
  const { recent, feedTopics, seeds = SEED_TOPICS, query = "" } = options;
  const seen = new Set<string>();
  const all: string[] = [];
  for (const raw of [...recent, ...feedTopics, ...seeds]) {
    const name = normalizeTopicName(raw);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(name);
  }
  const q = normalizeTopicName(query).toLowerCase();
  if (!q) return all;
  return all.filter(item => item.toLowerCase().includes(q));
}

/** A complete topic token accepted by the feed filter and topic suggestions endpoints. */
export function topicQuery(raw: string): string | undefined {
  const name = raw.trim().replace(/^#+/, "").trim();
  if (name && Array.from(name).length <= MAX_TOPIC_LENGTH && !/[\s#\p{Cc}.,，。！？；：、()（）「」『』\[\]]/u.test(name)) {
    return name;
  }
}
