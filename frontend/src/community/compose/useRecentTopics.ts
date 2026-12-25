import { useEffect, useRef, useState } from "react";
import { loadRecentTopics, recordRecentTopics } from "../topics";

/** The topics this user wrote last, on this phone. */
export function useRecentTopics(ownerId: string) {
  const [recentTopics, setRecentTopics] = useState<string[]>([]);
  const shown = useRef(ownerId);
  useEffect(() => {
    shown.current = ownerId;
    show(loadRecentTopics(ownerId));
    return () => { shown.current = ""; };
  }, [ownerId]);
  function show(topics: Promise<string[]>) {
    void topics.then(value => { if (shown.current === ownerId) setRecentTopics(value); });
  }
  return { recentTopics, recordTopics: (topics: readonly string[]) => show(recordRecentTopics(ownerId, topics)) };
}
