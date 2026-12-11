import { useEffect, useState } from "react";
import type { ActorContext } from "../../../contracts/community";
import type { CommunityClient } from "./client";
import { topicQuery } from "./topic-text";

const TOPIC_DEBOUNCE_MS = 250;
const EMPTY_TOPICS: readonly string[] = [];

export function useTopicSuggestions(
  request: CommunityClient["topics"], viewer: ActorContext, input: string, visible: boolean,
) {
  const { kind, id } = viewer;
  const q = topicQuery(input);
  const hasInput = Boolean(input.trim().replace(/^#+/, "").trim());
  const key = JSON.stringify([kind, id, q]);
  const [result, setResult] = useState<{ key: string; names: string[] }>();

  useEffect(() => {
    if (!visible || !request || (hasInput && !q)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void request({ kind, id }, { q }, controller.signal).then(({ items }) => {
        if (!controller.signal.aborted) {
          setResult({ key, names: items.flatMap(item => topicQuery(item.name) ?? []) });
        }
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ key, names: [] });
      });
    }, q ? TOPIC_DEBOUNCE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, visible, kind, id, hasInput, q, key]);

  return result?.key === key && (!hasInput || q) ? result.names : EMPTY_TOPICS;
}
