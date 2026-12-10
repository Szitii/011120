import { useCallback, useEffect, useState } from "react";
import { safeClientMessage } from "../adapters/real-api";

export function useSettingsResource<T>(id: string | undefined, read: ((id: string) => Promise<T>) | undefined) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(previous => previous + 1), []);
  useEffect(() => {
    if (!id || !read) return;
    let current = true;
    setError("");
    void read(id).then(result => { if (current) setData(result); })
      .catch(failure => { if (current) setError(safeClientMessage(failure).title); });
    return () => { current = false; };
  }, [id, read, revision]);
  return { data, setData, error, retry };
}
export type SettingsResource<T> = ReturnType<typeof useSettingsResource<T>>;
