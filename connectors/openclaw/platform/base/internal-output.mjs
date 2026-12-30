// Copied from backend/src/base/internal-output.ts by connectors/copy-platform.mjs. Change it there.
/** What a model writes that is not for anybody to read (its thinking, tool calls, paths on a computer): found, and taken out. */
// Keep the DSML separator variants aligned with the platform's chat display filter.
const TOOL_NAME = "(?:function_calls?|antml:function_calls|minimax:tool_call|tool_calls?|tool_response|tool_use|tool_result|function_result|invoke|parameter|think|thinking|thought)";
const DSML = "[|｜耳│┃¦∣][|｜耳│┃¦∣\\s]*DSML(?:\\s*[|｜耳│┃¦∣][|｜耳│┃¦∣\\s]*([\\w:-]*)|(?=\\s|$))";
// Of two runs of blanks next to each other only one may be tried at a time: text full of blanks is read in one go.
const MARKER = `[<＜]\\s*(?:([/／])\\s*)?(?:${DSML}|(${TOOL_NAME})(?![\\w:-]))`;
const MARKER_HINT = new RegExp(MARKER, "i");
const TAG = new RegExp(
  `${MARKER}(?:(?:"[^"]*"|'[^']*'|[^<＜>＞"'])*[>＞])?`, "gi",
);
const TRUNCATED_MARKER = /[<＜]\s*(?:[/／]\s*)?(?:[|｜耳│┃¦∣][|｜耳│┃¦∣\s]*(?:(?:D|DS|DSM)\s*)?|(?:antml:?[\w]*|minimax:?[\w]*|(?:function|tool)[_\w]*|invok|paramet?|thinkin)\s*)$/i;
const PATH_HINT = /(?:^|[^a-z0-9/])(?:file:\/{2,}|~\/|\.\.?\/|\/(?:Users|home|private|tmp|var|etc|opt|root|Volumes|mnt|workspace|srv|run|dev|proc|sys|Library|Applications|usr|bin|sbin)\/|[a-z]:[\\/]|\\\\[^\\\s]+\\)/iu;
const TOOL_PAYLOAD = /(?:<\|(?:tool|function|python)_|\[(?:TOOL_CALLS|TOOL_RESULTS)\])|(?:^|\n)[^\S\n]*(?:exec\s*[:(]|(?:ls|cat|pwd|find|sh|bash|zsh)\s+-\w)|["'](?:tool_calls?|function_calls?|tool_use|tool_response|tool_call_id)["']\s*:|["'](?:name|tool)["']\s*:\s*["']exec["']|["'](?:cmd|command)["']\s*:/i;

// Normalize only for detection so visible prose keeps its original characters. Marks above and below
// letters go first: putting a long run of them in order takes the square of its length.
function detectionText(text        )         {
  return text.replace(/\p{M}+/gu, "").normalize("NFKC").replace(/\p{Cf}/gu, "");
}

export function hasInternalModelLeak(text        )          {
  const normalized = detectionText(text);
  return MARKER_HINT.test(normalized) || TRUNCATED_MARKER.test(normalized);
}

export function hasLocalFilePath(text        )          {
  return PATH_HINT.test(detectionText(text).replace(/%2f/gi, "/").replace(/%5c/gi, "\\"));
}

/** No model nests its control blocks deeper; a text made of openers must not be searched for each closer. */
const MAX_OPEN = 100;

/** Remove nested model control blocks while preserving complete surrounding prose. */
export function stripModelInternalMarkup(text        )                                                          {
  const open           = [];
  let offset = 0;
  let cleaned = "";
  let malformed = false;
  for (const match of text.matchAll(TAG)) {
    const [tag, closing, dsmlName, xmlName] = match;
    if (open.length === 0) cleaned += text.slice(offset, match.index);
    offset = match.index + tag.length;
    if (!/[>＞]$/.test(tag) || open.length > MAX_OPEN) {
      return { text: cleaned.trim(), stripped: true, malformed: true };
    }
    const kind = (dsmlName ?? xmlName ?? "").toLowerCase();
    if (closing) {
      const parent = open.lastIndexOf(kind);
      if (parent !== open.length - 1 || parent < 0) malformed = true;
      if (parent >= 0) open.length = parent;
    } else if (!/[/／]\s*[>＞]$/.test(tag)) {
      open.push(kind);
    }
  }
  if (!open.length) cleaned += text.slice(offset);
  const truncated = TRUNCATED_MARKER.exec(cleaned);
  if (truncated) cleaned = cleaned.slice(0, truncated.index);
  return { text: cleaned.trim(), stripped: offset > 0 || !!truncated, malformed: malformed || open.length > 0 || !!truncated };
}

export function hasLocalToolPayload(text        )          {
  return hasInternalModelLeak(text) || TOOL_PAYLOAD.test(detectionText(text));
}
